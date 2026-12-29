import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { decode_dxt3, decode_dxt5, write_png } from '../src/common/l2lib.js';

function colorBlock() {
  const block = Buffer.alloc(8);
  block.writeUInt16LE(0xf800, 0);
  block.writeUInt16LE(0x07e0, 2);
  block.writeUInt32LE(0, 4);
  return block;
}

test('DXT3 decodes alpha nibbles for pixels 8 through 15 without 32-bit shift wrap', () => {
  const alpha = Buffer.from([0x10, 0x32, 0x54, 0x76, 0x98, 0xba, 0xdc, 0xfe]);
  const rgba = decode_dxt3(Buffer.concat([alpha, colorBlock()]), 4, 4);
  const alphas = Array.from({ length: 16 }, (_, index) => rgba[index * 4 + 3]);
  assert.deepEqual(alphas, Array.from({ length: 16 }, (_, index) => index * 17));
});

test('DXT5 decodes 3-bit alpha indices for pixels 8 through 15 without 32-bit shift wrap', () => {
  let bits = 0n;
  for (let index = 0; index < 16; index++) {
    bits |= BigInt(index % 8) << BigInt(3 * index);
  }
  const alphaIndices = Buffer.alloc(6);
  for (let byte = 0; byte < 6; byte++) {
    alphaIndices[byte] = Number((bits >> BigInt(8 * byte)) & 0xffn);
  }
  const alphaBlock = Buffer.concat([Buffer.from([240, 0]), alphaIndices]);
  const rgba = decode_dxt5(Buffer.concat([alphaBlock, colorBlock()]), 4, 4);
  const alphas = Array.from({ length: 16 }, (_, index) => rgba[index * 4 + 3]);
  const palette = [240, 0, 205, 171, 137, 102, 68, 34];
  assert.deepEqual(alphas, Array.from({ length: 16 }, (_, index) => palette[index % 8]));
});

test('write_png stores IDAT as a zlib stream that inflates back to the scanlines', () => {
  // 2x1 RGBA: opaque blue, then half-transparent white.
  const rgba = new Uint8Array([0, 80, 230, 255, 255, 255, 255, 128]);
  const png = Buffer.from(write_png(2, 1, rgba));
  let at = 8, idat = null;
  while (at < png.length) {
    const len = png.readUInt32BE(at), type = png.toString('ascii', at + 4, at + 8);
    if (type === 'IDAT') idat = png.subarray(at + 8, at + 8 + len);
    at += 12 + len;
  }
  assert.ok(idat, 'IDAT chunk present');
  const raw = inflateSync(idat);   // throws if IDAT is not zlib
  assert.deepEqual([...raw], [0, ...rgba]);   // filter byte 0 + one scanline
});
