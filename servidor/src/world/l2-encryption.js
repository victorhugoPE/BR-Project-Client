import { Buffer } from 'node:buffer';
import { inflateSync } from 'node:zlib';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { L2Error, PACKAGE_TAG } from '../common/l2lib.js';

const HEADER_BYTES = 28;
const TRAILER_BYTES = 20;
const MAGIC_PREFIX = Buffer.from('Lineage2Ver', 'utf16le');
const BLOCK_BYTES = 128;
const DEFAULT_DECODER = resolve(dirname(new URL('.', import.meta.url).pathname), '..', '..', '..', 'tools', 'bin', 'l2encdec');
const KNOWN_413_KEYS = [
  {
    modulus: '97df398472ddf737ef0a0cd17e8d172f0fef1661a38a8ae1d6e829bc1c6e4c3cfc19292dda9ef90175e46e7394a18850b6417d03be6eea274d3ed1dde5b5d7bde72cc0a0b71d03608655633881793a02c9a67d9ef2b45eb7c08d4be329083ce450e68f7867b6749314d40511d09bc5744551baa86a89dc38123dc1668fd72d83',
    exponent: 0x35n,
  },
  {
    modulus: '75b4d6de5c016544068a1acf125869f43d2e09fc55b8b1e289556daf9b8757635593446288b3653da1ce91c87bb1a5c18f16323495c55d7d72c0890a83f69bfd1fd9434eb1c02f3e4679edfa43309319070129c267c85604d87bb65bae205de3707af1d2108881abb567c3b3d069ae67c3a4c6a3aa93d26413d4c66094ae2039',
    exponent: 0x1dn,
  },
];

export class UnsupportedEncryptionProtocolError extends L2Error {
  constructor(protocol) {
    super(`unsupported Lineage2Ver encryption protocol ${protocol}`);
    this.name = 'UnsupportedEncryptionProtocolError';
    this.protocol = protocol;
  }
}

export function detectL2Protocol(data) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (!bytes.subarray(0, MAGIC_PREFIX.length).equals(MAGIC_PREFIX)) return null;
  const header = bytes.subarray(0, HEADER_BYTES).toString('utf16le');
  const match = /^Lineage2Ver(\d+)/.exec(header);
  return match ? Number(match[1]) : null;
}

export function decodeXorPayload(data, key) {
  if (data.length < HEADER_BYTES + 4) throw new L2Error('encrypted package is truncated');
  const end = data.length >= HEADER_BYTES + TRAILER_BYTES + 4 ? data.length - TRAILER_BYTES : data.length;
  const payload = data.subarray(HEADER_BYTES, end);
  const plaintext = Buffer.allocUnsafe(payload.length);
  for (let index = 0; index < payload.length; index++) plaintext[index] = payload[index] ^ key;
  return plaintext;
}

function modPow(base, exponent, modulus) {
  let result = 1n;
  let current = base % modulus;
  let remaining = exponent;
  while (remaining > 0n) {
    if (remaining & 1n) result = (result * current) % modulus;
    current = (current * current) % modulus;
    remaining >>= 1n;
  }
  return result;
}

function bytesToBigInt(bytes) {
  return BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
}

function bigIntToBlock(value) {
  const out = Buffer.alloc(BLOCK_BYTES);
  let hex = value.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = Buffer.from(hex, 'hex');
  if (bytes.length > BLOCK_BYTES) return null;
  bytes.copy(out, BLOCK_BYTES - bytes.length);
  return out;
}

function openRsaBlock(block, modulus, exponent) {
  const plain = bigIntToBlock(modPow(bytesToBigInt(block), exponent, modulus));
  if (!plain || plain[0] !== 0 || plain[1] !== 0 || plain[2] !== 0) return null;
  const size = plain[3];
  if (size <= 0 || size > 124) return null;
  const start = BLOCK_BYTES - size - ((124 - size) % 4);
  return plain.subarray(start, start + size);
}

function decode413(data) {
  const body = data.subarray(HEADER_BYTES);
  const payload = body.length % BLOCK_BYTES === TRAILER_BYTES ? body.subarray(0, -TRAILER_BYTES) : body;
  if (payload.length === 0 || payload.length % BLOCK_BYTES !== 0) throw new L2Error('Lineage2Ver413 payload is misaligned');
  let selected = null;
  for (const key of KNOWN_413_KEYS) {
    const modulus = BigInt(`0x${key.modulus}`);
    if (openRsaBlock(payload.subarray(0, BLOCK_BYTES), modulus, key.exponent)) {
      selected = { modulus, exponent: key.exponent };
      break;
    }
  }
  if (!selected) throw new L2Error('Lineage2Ver413 RSA key not recognized');
  const chunks = [];
  for (let index = 0; index < payload.length / BLOCK_BYTES; index++) {
    const decoded = openRsaBlock(payload.subarray(index * BLOCK_BYTES, (index + 1) * BLOCK_BYTES), selected.modulus, selected.exponent);
    if (!decoded) throw new L2Error(`Lineage2Ver413 RSA block ${index} is invalid`);
    chunks.push(decoded);
  }
  const compressed = Buffer.concat(chunks);
  if (compressed.length < 4) throw new L2Error('Lineage2Ver413 stream is truncated');
  const declared = compressed.readUInt32LE(0);
  const plain = inflateSync(compressed.subarray(4));
  if (plain.length !== declared) throw new L2Error('Lineage2Ver413 decompressed size mismatch');
  return plain;
}

export function decodeL2PackageBytes(data) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const protocol = detectL2Protocol(bytes);
  if (protocol === null) return { bytes, protocol: null };
  if (protocol === 111) return { bytes: decodeXorPayload(bytes, 0xac), protocol };
  if (protocol === 413) return { bytes: decode413(bytes), protocol };
  if (protocol !== 121) throw new UnsupportedEncryptionProtocolError(protocol);
  if (bytes.length < HEADER_BYTES + TRAILER_BYTES + 4) throw new L2Error('file too small for a Lineage2Ver121 package');
  const payload = bytes.subarray(HEADER_BYTES, bytes.length - TRAILER_BYTES);
  const key = payload[0] ^ (PACKAGE_TAG & 0xff);
  const plaintext = Buffer.allocUnsafe(payload.length);
  for (let index = 0; index < payload.length; index++) plaintext[index] = payload[index] ^ key;
  return { bytes: plaintext, protocol };
}

function runDecoder(decoderPath, protocol, sourcePath, maxBytes) {
  return new Promise((resolveOutput, rejectOutput) => {
    const tempPromise = mkdtemp(join(tmpdir(), 'brpc-l2decode-'));
    tempPromise.then(async (directory) => {
      const outputPath = join(directory, 'decoded.bin');
      const child = spawn(decoderPath, ['-c', 'decode', '-p', String(protocol), '-o', outputPath, sourcePath], { stdio: ['ignore', 'ignore', 'pipe'] });
      let errorText = '';
      child.stderr.on('data', (chunk) => { errorText += chunk.toString(); });
      child.on('error', async (error) => { await rm(directory, { recursive: true, force: true }); rejectOutput(error); });
      child.on('close', async (code) => {
        try {
          if (code !== 0) throw new L2Error(`native decoder failed for protocol ${protocol}`);
          const outputStat = await stat(outputPath);
          if (outputStat.size > maxBytes) throw new L2Error('decoded package exceeds the configured size limit');
          resolveOutput(await readFile(outputPath));
        } catch (error) {
          rejectOutput(errorText ? new L2Error(`native decoder failed for protocol ${protocol}`) : error);
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      });
    }).catch(rejectOutput);
  });
}

export async function decodeL2PackageFile(filePath, { decoderPath = process.env.ASSET_L2ENCDEC || DEFAULT_DECODER, maxBytes = 128 * 1024 * 1024 } = {}) {
  const encrypted = await readFile(filePath);
  if (encrypted.byteLength > maxBytes) throw new L2Error('texture package exceeds the configured size limit');
  const protocol = detectL2Protocol(encrypted);
  if (protocol === null || protocol === 111 || protocol === 121 || protocol === 413) return decodeL2PackageBytes(encrypted);
  const bytes = await runDecoder(decoderPath, protocol, filePath, maxBytes);
  return { bytes, protocol };
}
