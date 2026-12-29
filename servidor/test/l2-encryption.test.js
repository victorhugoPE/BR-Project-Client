import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Buffer } from 'node:buffer';
import { PACKAGE_TAG } from '../src/common/l2lib.js';
import {
  decodeL2PackageBytes,
  detectL2Protocol,
  UnsupportedEncryptionProtocolError,
} from '../src/world/l2-encryption.js';

function header(protocol) {
  return Buffer.from(`Lineage2Ver${protocol}`, 'utf16le');
}

function withXorTrailer(payload, key) {
  const file = Buffer.concat([header(111), Buffer.from(payload.map((byte) => byte ^ key))]);
  const trailer = Buffer.alloc(20);
  const crc = 0;
  trailer.writeUInt32LE(crc, 12);
  return Buffer.concat([file, trailer]);
}

test('detects and decodes Lineage2Ver111 fixed XOR payloads', () => {
  const plain = Buffer.from([0xc1, 0x83, 0x2a, 0x9e, 0x11, 0x22, 0x33]);
  const encrypted = Buffer.concat([header(111), Buffer.from(plain.map((byte) => byte ^ 0xac))]);
  assert.equal(detectL2Protocol(encrypted), 111);
  assert.deepEqual(decodeL2PackageBytes(encrypted), { bytes: plain, protocol: 111 });
});

test('decodes Lineage2Ver121 using the known package tag key', () => {
  const plain = Buffer.from([PACKAGE_TAG & 0xff, 0x83, 0x2a, 0x9e, 0x11]);
  const key = 0x42;
  const encrypted = Buffer.concat([
    header(121),
    Buffer.from(plain.map((byte) => byte ^ key)),
    Buffer.alloc(20),
  ]);
  assert.deepEqual(decodeL2PackageBytes(encrypted), { bytes: plain, protocol: 121 });
});

test('reports unsupported protocols without exposing local paths', () => {
  const encrypted = Buffer.concat([header(211), Buffer.alloc(32)]);
  assert.throws(
    () => decodeL2PackageBytes(encrypted),
    (error) => error instanceof UnsupportedEncryptionProtocolError && error.protocol === 211,
  );
});
