// Brasões do Interlude: DDS DXT1 nos tamanhos exatos do servidor (CrestType.java).
// `view` é a parte visível; a textura precisa de lados múltiplos de 4.
export const CRESTS = {
  clan: { size: 256, tex: [16, 16], view: [16, 12] },
  ally: { size: 192, tex: [8, 16], view: [8, 12] },
  large: { size: 2176, tex: [64, 64], view: [64, 64] },
};

const HEADER = 128;
const DXT1 = 0x31545844;

const rgb565 = c => [((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31].map(Math.round);
const to565 = (r, g, b) => (Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(b * 31 / 255);
const mix = (a, b, wa, wb) => a.map((v, i) => Math.round((v * wa + b[i] * wb) / (wa + wb)));

/** DDS bytes -> {width, height, rgba} or null when it is not a small DXT1 texture. */
export function decodeCrest(bytes) {
  if (!bytes || bytes.length < HEADER) return null;
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = d.getUint32(12, true), width = d.getUint32(16, true);
  if (d.getUint32(0, true) !== 0x20534444 || d.getUint32(84, true) !== DXT1) return null;
  if (!width || !height || width > 64 || height > 64) return null;
  const bw = Math.ceil(width / 4), bh = Math.ceil(height / 4);
  if (bytes.length < HEADER + bw * bh * 8) return null;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const at = HEADER + (by * bw + bx) * 8;
      const c0 = d.getUint16(at, true), c1 = d.getUint16(at + 2, true);
      const a = rgb565(c0), b = rgb565(c1);
      const palette = c0 > c1
        ? [a, b, mix(a, b, 2, 1), mix(a, b, 1, 2)]
        : [a, b, mix(a, b, 1, 1), null];       // 3 colors + transparent
      const bits = d.getUint32(at + 4, true);
      for (let i = 0; i < 16; i++) {
        const x = bx * 4 + (i % 4), y = by * 4 + (i >> 2);
        if (x >= width || y >= height) continue;
        const color = palette[(bits >>> (i * 2)) & 3];
        if (color) rgba.set([...color, 255], (y * width + x) * 4);
      }
    }
  }
  return { width, height, rgba };
}

/** RGBA of the visible area (`view`) -> DDS bytes of the exact size the server takes. */
export function encodeCrest(rgba, kind) {
  const { size, tex: [width, height], view: [vw, vh] } = CRESTS[kind];
  const out = new Uint8Array(size);
  const d = new DataView(out.buffer);
  [[0, 0x20534444], [4, 124], [8, 0x81007], [12, height], [16, width], [20, size - HEADER],
    [76, 32], [80, 4], [84, DXT1], [108, 0x1000]].forEach(([at, v]) => d.setUint32(at, v, true));
  const pixel = (x, y) => {
    const i = (Math.min(y, vh - 1) * vw + Math.min(x, vw - 1)) * 4;
    return [rgba[i], rgba[i + 1], rgba[i + 2]];
  };
  const luma = p => p[0] * 3 + p[1] * 6 + p[2];
  for (let by = 0; by < height / 4; by++) {
    for (let bx = 0; bx < width / 4; bx++) {
      const block = Array.from({ length: 16 }, (_, i) => pixel(bx * 4 + (i % 4), by * 4 + (i >> 2)));
      const sorted = [...block].sort((a, b) => luma(a) - luma(b));
      let c0 = to565(...sorted[15]), c1 = to565(...sorted[0]);
      if (c0 < c1) [c0, c1] = [c1, c0];
      const a = rgb565(c0), b = rgb565(c1);
      const palette = [a, b, mix(a, b, 2, 1), mix(a, b, 1, 2)];
      let bits = 0;
      if (c0 !== c1) {
        block.forEach((p, i) => {
          const dist = palette.map(q => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2);
          bits |= dist.indexOf(Math.min(...dist)) << (i * 2);
        });
      }
      const at = HEADER + (by * (width / 4) + bx) * 8;
      d.setUint16(at, c0, true);
      d.setUint16(at + 2, c1, true);
      d.setUint32(at + 4, bits >>> 0, true);
    }
  }
  return out;
}

export const fromBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export const toBase64 = bytes => btoa(String.fromCharCode(...bytes));

/** PNG data URL of the visible area of a crest, or null. Browser only. */
export function crestUrl(bytes, kind) {
  const image = decodeCrest(bytes);
  if (!image) return null;
  const canvas = document.createElement('canvas');
  const [vw, vh] = CRESTS[kind].view;
  canvas.width = Math.min(vw, image.width);
  canvas.height = Math.min(vh, image.height);
  canvas.getContext('2d').putImageData(new ImageData(image.rgba, image.width, image.height), 0, 0);
  return canvas.toDataURL('image/png');
}

/** Picture chosen by the player -> DDS bytes (stretched to the crest size, on black). Browser only. */
export async function crestFromFile(file, kind) {
  const bitmap = await createImageBitmap(file);
  const [vw, vh] = CRESTS[kind].view;
  const canvas = document.createElement('canvas');
  canvas.width = vw;
  canvas.height = vh;
  const g = canvas.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, vw, vh);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, vw, vh);
  bitmap.close();
  return encodeCrest(g.getImageData(0, 0, vw, vh).data, kind);
}
