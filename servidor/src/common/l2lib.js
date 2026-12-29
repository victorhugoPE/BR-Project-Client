// server/src/common/l2lib.ts
import { deflateSync } from 'node:zlib';
var PACKAGE_TAG = 2653586369;
var RF_HAS_STACK = 33554432;
var TEXF_P8 = 0;
var TEXF_RGBA7 = 1;
var TEXF_RGB16 = 2;
var TEXF_DXT1 = 3;
var TEXF_RGB8 = 4;
var TEXF_RGBA8 = 5;
var TEXF_NODATA = 6;
var TEXF_DXT3 = 7;
var TEXF_DXT5 = 8;
var TEXF_L8 = 9;
var TEXF_G16 = 10;
var FORMAT_NAMES = {
  [TEXF_P8]: "P8",
  [TEXF_RGBA7]: "RGBA7",
  [TEXF_RGB16]: "RGB16",
  [TEXF_DXT1]: "DXT1",
  [TEXF_RGB8]: "RGB8",
  [TEXF_RGBA8]: "RGBA8",
  [TEXF_NODATA]: "NODATA",
  [TEXF_DXT3]: "DXT3",
  [TEXF_DXT5]: "DXT5",
  [TEXF_L8]: "L8",
  [TEXF_G16]: "G16"
};
var PROP_BYTE = 1;
var PROP_INT = 2;
var PROP_BOOL = 3;
var PROP_FLOAT = 4;
var PROP_OBJECT = 5;
var PROP_NAME = 6;
var PROP_STRING = 7;
var PROP_CLASS = 8;
var PROP_ARRAY = 9;
var PROP_STRUCT = 10;
var PROP_VECTOR = 11;
var PROP_ROTATOR = 12;
var PROP_STR = 13;
var PROP_MAP = 14;
var PROP_FIXED_ARRAY = 15;

class L2Error extends Error {
  constructor(message) {
    super(message);
    this.name = "L2Error";
  }
}

class Reader {
  data;
  pos;
  path;
  constructor(data, pos = 0, path = "<bytes>") {
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.pos = pos;
    this.path = path;
  }
  _take(n) {
    if (this.pos + n > this.data.length) {
      throw new L2Error(`${this.path}: need ${n} bytes at 0x${this.pos.toString(16)}, only ${this.data.length - this.pos} left`);
    }
    const chunk = this.data.subarray(this.pos, this.pos + n);
    this.pos += n;
    return chunk;
  }
  u8() {
    return this._take(1)[0];
  }
  u16() {
    const v = new DataView(this.data.buffer, this.data.byteOffset + this.pos, 2).getUint16(0, true);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = new DataView(this.data.buffer, this.data.byteOffset + this.pos, 4).getUint32(0, true);
    this.pos += 4;
    return v;
  }
  i32() {
    const v = new DataView(this.data.buffer, this.data.byteOffset + this.pos, 4).getInt32(0, true);
    this.pos += 4;
    return v;
  }
  f32() {
    const v = new DataView(this.data.buffer, this.data.byteOffset + this.pos, 4).getFloat32(0, true);
    this.pos += 4;
    return v;
  }
  bytes(n) {
    return this._take(n);
  }
  compact() {
    const b0 = this.u8();
    const negative = (b0 & 128) !== 0;
    let value = b0 & 63;
    if (b0 & 64) {
      let shift = 6;
      while (true) {
        const b = this.u8();
        value |= (b & 127) << shift;
        shift += 7;
        if (!(b & 128))
          break;
      }
    }
    return negative ? -value : value;
  }
}

class Export {
  index = 0;
  class_index = 0;
  super_index = 0;
  package_index = 0;
  name_index = 0;
  object_flags = 0;
  serial_size = 0;
  serial_offset = 0;
  toString() {
    return `<Export #${this.index} name_index=${this.name_index} size=${this.serial_size} offset=0x${this.serial_offset.toString(16)}>`;
  }
}

class Import {
  class_package = 0;
  class_name = 0;
  package_index = 0;
  object_name = 0;
}

class Package {
  data;
  path;
  file_version = 0;
  licensee_version = 0;
  package_flags = 0;
  names = [];
  imports = [];
  exports = [];
  generations = [];
  constructor(data, path = "<bytes>") {
    this.data = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.path = path;
    const r = new Reader(this.data, 0, path);
    const tag = r.u32();
    if (tag !== PACKAGE_TAG) {
      throw new L2Error(`${path}: not an Unreal package (bad tag 0x${tag.toString(16)})`);
    }
    this.file_version = r.u16();
    this.licensee_version = r.u16();
    if (this.file_version < 100 || this.file_version > 130) {
      throw new L2Error(`${path}: unsupported package version ${this.file_version} (expected UE2-era 100..130)`);
    }
    this.package_flags = r.u32();
    const name_count = r.u32();
    const name_offset = r.u32();
    const export_count = r.u32();
    const export_offset = r.u32();
    const import_count = r.u32();
    const import_offset = r.u32();
    r.bytes(16);
    const gen_count = r.u32();
    this.generations = [];
    for (let i = 0;i < gen_count; i++) {
      this.generations.push([r.u32(), r.u32()]);
    }
    r.pos = name_offset;
    this.names = [];
    for (let i = 0;i < name_count; i++) {
      const length = r.compact();
      if (length === 0) {
        this.names.push("");
        continue;
      }
      if (length < 0) {
        const raw = r.bytes(-length * 2);
        this.names.push(Buffer.from(raw).toString("utf16le").replace(/\u0000$/, ""));
      } else {
        const raw = r.bytes(length);
        this.names.push(Buffer.from(raw).toString("latin1").replace(/\u0000$/, ""));
      }
      r.u32();
    }
    r.pos = import_offset;
    this.imports = [];
    for (let i = 0;i < import_count; i++) {
      const imp = new Import;
      imp.class_package = r.compact();
      imp.class_name = r.compact();
      imp.package_index = r.i32();
      imp.object_name = r.compact();
      this.imports.push(imp);
    }
    r.pos = export_offset;
    this.exports = [];
    for (let i = 0;i < export_count; i++) {
      const e = new Export;
      e.index = i;
      e.class_index = r.compact();
      e.super_index = r.compact();
      e.package_index = r.i32();
      e.name_index = r.compact();
      e.object_flags = r.u32();
      e.serial_size = r.compact();
      e.serial_offset = e.serial_size ? r.compact() : 0;
      this.exports.push(e);
    }
  }
  name(index) {
    if (index >= 0 && index < this.names.length)
      return this.names[index];
    throw new L2Error(`${this.path}: bad name index ${index}`);
  }
  export_name(exportObj) {
    return this.name(exportObj.name_index);
  }
  class_name_of(exportObj) {
    const ci = exportObj.class_index;
    if (ci < 0) {
      return this.name(this.imports[-ci - 1].object_name);
    }
    if (ci > 0) {
      return this.name(this.exports[ci - 1].name_index);
    }
    return "Class";
  }
  import_name(imp) {
    return this.name(imp.object_name);
  }
  find_export(name, cls) {
    const want = name.toLowerCase();
    for (const e of this.exports) {
      if (this.export_name(e).toLowerCase() === want) {
        if (cls === undefined || this.class_name_of(e) === cls) {
          return e;
        }
      }
    }
    return;
  }
  exports_by_class(cls) {
    return this.exports.filter((e) => e.serial_size > 0 && this.class_name_of(e) === cls);
  }
  resolve_ref(ci) {
    if (ci > 0) {
      if (ci - 1 >= this.exports.length) {
        throw new L2Error(`${this.path}: export ref ${ci} out of range`);
      }
      return this.exports[ci - 1];
    }
    if (ci < 0) {
      if (-ci - 1 >= this.imports.length) {
        throw new L2Error(`${this.path}: import ref ${ci} out of range`);
      }
      return this.imports[-ci - 1];
    }
    return null;
  }
  body_reader(exportObj) {
    return new Reader(this.data, exportObj.serial_offset, this.path);
  }
}
var _PACKED_SIZES = { 0: 1, 1: 2, 2: 4, 3: 12, 4: 16 };
function _read_props_packed(pkg, r) {
  const props = {};
  while (true) {
    const name = pkg.name(r.compact());
    if (name === "None")
      return props;
    const info = r.u8();
    const ptype = info & 15;
    const is_array = (info & 128) !== 0;
    const size_sel = info >> 4 & 7;
    if (ptype === 0) {
      throw new L2Error(`${pkg.path}: invalid packed property type 0 at 0x${r.pos.toString(16)}`);
    }
    if (ptype === PROP_STRUCT) {
      r.compact();
    }
    let data_size;
    if (size_sel in _PACKED_SIZES) {
      data_size = _PACKED_SIZES[String(size_sel)];
    } else if (size_sel === 5) {
      data_size = r.u8();
    } else if (size_sel === 6) {
      data_size = r.u16();
    } else {
      data_size = r.u32();
    }
    if (ptype !== PROP_BOOL && is_array) {
      const b = r.u8();
      if (b < 128) {} else if (b & 64) {
        r.bytes(3);
      } else {
        r.bytes(1);
      }
    }
    if (ptype === PROP_BOOL) {
      props[name] = is_array;
    } else {
      props[name] = r.bytes(data_size);
    }
  }
}
function _read_props_tagged(pkg, r) {
  const props = {};
  while (true) {
    const name = pkg.name(r.compact());
    if (name === "None")
      return props;
    const ptype = pkg.name(r.compact());
    const size = r.i32();
    r.i32();
    if (!ptype.endsWith("Property") || !(0 <= size && size < 16777216)) {
      throw new L2Error(`${pkg.path}: implausible tagged property '${ptype}' size ${size} at 0x${r.pos.toString(16)}`);
    }
    if (ptype === "BoolProperty") {
      props[name] = Boolean(r.u8());
    } else {
      if (ptype === "StructProperty") {
        r.compact();
      }
      props[name] = r.bytes(size);
    }
  }
}
function read_properties(pkg, r, fmt = "auto") {
  if (fmt === "packed")
    return _read_props_packed(pkg, r);
  if (fmt === "tagged")
    return _read_props_tagged(pkg, r);
  const order = pkg.file_version < 120 ? [_read_props_packed, _read_props_tagged] : [_read_props_tagged, _read_props_packed];
  let last_exc = null;
  for (const fn of order) {
    const mark = r.pos;
    try {
      return fn(pkg, r);
    } catch (exc) {
      last_exc = exc;
      r.pos = mark;
    }
  }
  throw new L2Error(`${pkg.path}: property stream unreadable at 0x${r.pos.toString(16)}`);
}

class Mip {
  u = 0;
  v = 0;
  data_offset = 0;
  data_size = 0;
}

class TextureInfo {
  export;
  format = TEXF_P8;
  props = {};
  mips = [];
  body_end = 0;
  l2_material = null;
  get format_name() {
    return FORMAT_NAMES[this.format] ?? `fmt${this.format}`;
  }
}
function read_fstring(r) {
  const length = r.compact();
  if (length === 0)
    return "";
  if (length < 0) {
    const raw = r.bytes(-length * 2);
    return Buffer.from(raw).toString("utf16le").replace(/\u0000$/, "");
  }
  return Buffer.from(r.bytes(length)).toString("latin1").replace(/\u0000$/, "");
}

class StateFrame {
  node = 0;
  state_node = 0;
  probe_mask = 0n;
  latent_action = 0;
  offset = null;
  size = 0;
}
function read_state_frame(pkg, r) {
  const f = new StateFrame;
  f.node = r.compact();
  f.state_node = r.compact();
  f.probe_mask = BigInt(r.i32()) << 32n | BigInt(r.u32() >>> 0);
  f.latent_action = r.i32();
  f.offset = f.node ? r.compact() : null;
  f.size = r.pos;
  return f;
}
function parse_texture(pkg, exportObj) {
  if (pkg.class_name_of(exportObj) !== "Texture") {
    throw new L2Error(`${pkg.path}: export '${pkg.export_name(exportObj)}' is a ${pkg.class_name_of(exportObj)}, not a Texture`);
  }
  const r = pkg.body_reader(exportObj);
  const end = exportObj.serial_offset + exportObj.serial_size;
  const props = read_properties(pkg, r, "packed");
  const tex = new TextureInfo;
  tex.export = exportObj;
  tex.props = props;
  tex.l2_material = null;
  if (pkg.file_version >= 123) {
    tex.l2_material = read_lineage_material_block(pkg, r);
  }
  const fmtProp = props["Format"];
  let fmt;
  if (fmtProp === undefined) {
    tex.format = TEXF_P8;
    fmt = TEXF_P8;
  } else if (fmtProp instanceof Uint8Array && fmtProp.length === 1) {
    tex.format = fmtProp[0];
    fmt = fmtProp[0];
  } else {
    throw new L2Error(`${pkg.path}: texture '${pkg.export_name(exportObj)}' has a malformed 'Format' property`);
  }
  const mip_count = r.compact();
  tex.mips = [];
  for (let i = 0;i < mip_count; i++) {
    r.u32();
    const data_size = r.compact();
    const m = new Mip;
    m.data_size = data_size;
    m.data_offset = r.pos;
    r.pos += data_size;
    m.u = r.i32();
    m.v = r.i32();
    r.u8();
    r.u8();
    tex.mips.push(m);
  }
  tex.body_end = r.pos;
  if (r.pos > end) {
    throw new L2Error(`${pkg.path}: texture '${pkg.export_name(exportObj)}' mip data overruns export body`);
  }
  return tex;
}
function mip_bytes(pkg, mip) {
  return pkg.data.subarray(mip.data_offset, mip.data_offset + mip.data_size);
}
function parse_palette(pkg, exportObj) {
  if (pkg.class_name_of(exportObj) !== "Palette") {
    throw new L2Error(`${pkg.path}: export '${pkg.export_name(exportObj)}' is a ${pkg.class_name_of(exportObj)}, not a Palette`);
  }
  const r = pkg.body_reader(exportObj);
  read_properties(pkg, r);
  const count = r.compact();
  if (count <= 0 || count > 65536) {
    throw new L2Error(`${pkg.path}: palette '${pkg.export_name(exportObj)}' has bad color count ${count}`);
  }
  return r.bytes(count * 4);
}
function read_lineage_material_block(pkg, r) {
  const lic = pkg.licensee_version;
  if (!(16 <= lic && lic < 37))
    return null;
  const out = { unk1: r.i32() };
  if (lic < 30)
    return out;
  if (33 <= lic && lic < 36)
    out["material_info"] = r.u8();
  out["texture_transform"] = r.u8();
  out["max_sampler_num"] = r.u8();
  out["max_texmat_num"] = r.u8();
  out["max_pass_num"] = r.u8();
  out["two_pass_render_state"] = r.u8();
  out["alpha_ref"] = r.u8();
  out["src_blend"] = r.i32();
  out["dest_blend"] = r.i32();
  out["overridden_fog_color"] = r.i32();
  for (let i = 0;i < 8; i++) {
    r.u8();
    if (lic < 36)
      r.u8();
    r.bytes(126);
  }
  out["fc_color"] = r.bytes(8);
  out["fc_fade_period"] = r.i32();
  out["fc_fade_phase"] = r.i32();
  out["fc_color_fade_type"] = r.i32();
  out["str_tex"] = Array.from({ length: 16 }, () => read_fstring(r));
  out["shader_code"] = read_fstring(r);
  return out;
}
function _expand565(c) {
  const r = c >> 11 & 31;
  const g = c >> 5 & 63;
  const b = c & 31;
  return [(r << 3 | r >> 2) & 255, (g << 2 | g >> 4) & 255, (b << 3 | b >> 2) & 255];
}
function decode_dxt1(data, w, h) {
  const out = new Uint8Array(w * h * 4);
  const bw = Math.max(1, Math.ceil(w / 4));
  const bh = Math.max(1, Math.ceil(h / 4));
  if (data.length < bw * bh * 8) {
    throw new L2Error(`DXT1 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  let pos = 0;
  for (let by = 0;by < bh; by++) {
    for (let bx = 0;bx < bw; bx++) {
      const c0 = data[pos] | data[pos + 1] << 8;
      const c1 = data[pos + 2] | data[pos + 3] << 8;
      const bits = data[pos] | data[pos + 1] << 8 | data[pos + 2] << 16 | data[pos + 3] << 24;
      const dv = new DataView(data.buffer, data.byteOffset + pos, 8);
      const cc0 = dv.getUint16(0, true);
      const cc1 = dv.getUint16(2, true);
      const bbits = dv.getUint32(4, true);
      pos += 8;
      const [r0, g0, b0] = _expand565(cc0);
      const [r1, g1, b1] = _expand565(cc1);
      let palette;
      if (cc0 > cc1) {
        palette = [
          [r0, g0, b0, 255],
          [r1, g1, b1, 255],
          [(2 * r0 + r1) / 3 | 0, (2 * g0 + g1) / 3 | 0, (2 * b0 + b1) / 3 | 0, 255],
          [(r0 + 2 * r1) / 3 | 0, (g0 + 2 * g1) / 3 | 0, (b0 + 2 * b1) / 3 | 0, 255]
        ];
      } else {
        palette = [
          [r0, g0, b0, 255],
          [r1, g1, b1, 255],
          [(r0 + r1) / 2 | 0, (g0 + g1) / 2 | 0, (b0 + b1) / 2 | 0, 255],
          [0, 0, 0, 0]
        ];
      }
      for (let i = 0;i < 16; i++) {
        const idx = bbits >> 2 * i & 3;
        const px = bx * 4 + (i & 3);
        const py = by * 4 + (i >> 2);
        if (px < w && py < h) {
          const o = (py * w + px) * 4;
          const p = palette[idx];
          out[o] = p[0];
          out[o + 1] = p[1];
          out[o + 2] = p[2];
          out[o + 3] = p[3];
        }
      }
    }
  }
  return out;
}
function _decode_dxt_color_block(data, pos) {
  const dv = new DataView(data.buffer, data.byteOffset + pos, 8);
  const c0 = dv.getUint16(0, true);
  const c1 = dv.getUint16(2, true);
  const bits = dv.getUint32(4, true);
  const [r0, g0, b0] = _expand565(c0);
  const [r1, g1, b1] = _expand565(c1);
  const palette = [
    [r0, g0, b0],
    [r1, g1, b1],
    [(2 * r0 + r1) / 3 | 0, (2 * g0 + g1) / 3 | 0, (2 * b0 + b1) / 3 | 0],
    [(r0 + 2 * r1) / 3 | 0, (g0 + 2 * g1) / 3 | 0, (b0 + 2 * b1) / 3 | 0]
  ];
  return [palette, bits];
}
function decode_dxt3(data, w, h) {
  const out = new Uint8Array(w * h * 4);
  const bw = Math.max(1, Math.ceil(w / 4));
  const bh = Math.max(1, Math.ceil(h / 4));
  if (data.length < bw * bh * 16) {
    throw new L2Error(`DXT3 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  let pos = 0;
  for (let by = 0;by < bh; by++) {
    for (let bx = 0;bx < bw; bx++) {
      const dv = new DataView(data.buffer, data.byteOffset + pos, 16);
      const abits = dv.getBigUint64(0, true);
      pos += 8;
      const [palette, cbits] = _decode_dxt_color_block(data, pos);
      pos += 8;
      for (let i = 0;i < 16; i++) {
        const px = bx * 4 + (i & 3);
        const py = by * 4 + (i >> 2);
        if (px < w && py < h) {
          const [r, g, b] = palette[cbits >> 2 * i & 3];
          const a = Number(abits >> BigInt(4 * i) & 0xfn) * 255 / 15 | 0;
          const o = (py * w + px) * 4;
          out[o] = r;
          out[o + 1] = g;
          out[o + 2] = b;
          out[o + 3] = a;
        }
      }
    }
  }
  return out;
}
function decode_dxt5(data, w, h) {
  const out = new Uint8Array(w * h * 4);
  const bw = Math.max(1, Math.ceil(w / 4));
  const bh = Math.max(1, Math.ceil(h / 4));
  if (data.length < bw * bh * 16) {
    throw new L2Error(`DXT5 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  let pos = 0;
  for (let by = 0;by < bh; by++) {
    for (let bx = 0;bx < bw; bx++) {
      const dv = new DataView(data.buffer, data.byteOffset + pos, 16);
      const a0 = dv.getUint8(0);
      const a1 = dv.getUint8(1);
      const abits = dv.getBigUint64(2, true);
      pos += 8;
      let apal;
      if (a0 > a1) {
        apal = [a0, a1];
        for (let k = 1;k <= 6; k++) {
          apal.push(((7 - k) * a0 + k * a1) / 7 | 0);
        }
      } else {
        apal = [a0, a1];
        for (let k = 1;k <= 4; k++) {
          apal.push(((5 - k) * a0 + k * a1) / 5 | 0);
        }
        apal.push(0, 255);
      }
      const [palette, cbits] = _decode_dxt_color_block(data, pos);
      pos += 8;
      for (let i = 0;i < 16; i++) {
        const px = bx * 4 + (i & 3);
        const py = by * 4 + (i >> 2);
        if (px < w && py < h) {
          const [r, g, b] = palette[cbits >> 2 * i & 3];
          const a = apal[Number(abits >> BigInt(3 * i) & 0x7n)];
          const o = (py * w + px) * 4;
          out[o] = r;
          out[o + 1] = g;
          out[o + 2] = b;
          out[o + 3] = a;
        }
      }
    }
  }
  return out;
}
function decode_rgba8(data, w, h) {
  const n = w * h;
  if (data.length < n * 4) {
    throw new L2Error(`RGBA8 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0;i < n; i++) {
    out[i * 4] = data[i * 4 + 2];
    out[i * 4 + 1] = data[i * 4 + 1];
    out[i * 4 + 2] = data[i * 4];
    out[i * 4 + 3] = data[i * 4 + 3];
  }
  return out;
}
function decode_rgb8(data, w, h) {
  const n = w * h;
  if (data.length < n * 3) {
    throw new L2Error(`RGB8 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0;i < n; i++) {
    out[i * 4] = data[i * 3 + 2];
    out[i * 4 + 1] = data[i * 3 + 1];
    out[i * 4 + 2] = data[i * 3];
    out[i * 4 + 3] = 255;
  }
  return out;
}
function decode_l8(data, w, h) {
  const n = w * h;
  if (data.length < n) {
    throw new L2Error(`L8 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0;i < n; i++) {
    const g = data[i];
    out[i * 4] = g;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = g;
    out[i * 4 + 3] = 255;
  }
  return out;
}
function decode_p8(data, w, h, palette) {
  const n = w * h;
  if (data.length < n) {
    throw new L2Error(`P8 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  if (palette.length < 1024) {
    throw new L2Error(`P8 palette too short: ${palette.length} bytes`);
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0;i < n; i++) {
    const p = data[i] * 4;
    const o = i * 4;
    out[o] = palette[p + 2];
    out[o + 1] = palette[p + 1];
    out[o + 2] = palette[p];
    out[o + 3] = palette[p + 3];
  }
  return out;
}
function decode_g16(data, w, h) {
  const n = w * h;
  if (data.length < n * 2) {
    throw new L2Error(`G16 data too short: ${data.length} bytes for ${w}x${h}`);
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0;i < n; i++) {
    const hi = data[i * 2 + 1];
    out[i * 4] = hi;
    out[i * 4 + 1] = hi;
    out[i * 4 + 2] = hi;
    out[i * 4 + 3] = 255;
  }
  return out;
}
var DECODERS = {
  [TEXF_DXT1]: decode_dxt1,
  [TEXF_DXT3]: decode_dxt3,
  [TEXF_DXT5]: decode_dxt5,
  [TEXF_RGBA8]: decode_rgba8,
  [TEXF_RGB8]: decode_rgb8,
  [TEXF_L8]: decode_l8,
  [TEXF_G16]: decode_g16
};
function decode_pixels(fmt, data, w, h, palette) {
  if (fmt === TEXF_P8) {
    if (!palette) {
      throw new L2Error("P8 decode requires a palette");
    }
    return decode_p8(data, w, h, palette);
  }
  const fn = DECODERS[fmt];
  if (!fn) {
    throw new L2Error(`no decoder for texture format ${FORMAT_NAMES[fmt] ?? fmt}`);
  }
  return fn(data, w, h);
}
function extract_texture_rgba(pkg, exportObj, level = 0) {
  const tex = parse_texture(pkg, exportObj);
  if (level >= tex.mips.length) {
    throw new L2Error(`texture has ${tex.mips.length} mips, level ${level} requested`);
  }
  let palette;
  if (tex.format === TEXF_P8) {
    const ref = tex.props["Palette"];
    if (ref === undefined) {
      throw new L2Error(`P8 texture '${pkg.export_name(exportObj)}' has no Palette property`);
    }
    const refBytes = ref;
    const ci = new Reader(refBytes).compact();
    const pal_obj = pkg.resolve_ref(ci);
    if (pal_obj === null || !(pal_obj instanceof Export)) {
      throw new L2Error(`P8 texture '${pkg.export_name(exportObj)}': palette lives outside the package`);
    }
    palette = parse_palette(pkg, pal_obj);
  }
  const mip = tex.mips[level];
  const rgba = decode_pixels(tex.format, mip_bytes(pkg, mip), mip.u, mip.v, palette);
  return { w: mip.u, h: mip.v, rgba, tex };
}
function _crc32(buf) {
  let crc = 4294967295;
  for (let i = 0;i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0;j < 8; j++) {
      crc = crc >>> 1 ^ 3988292384 & -(crc & 1);
    }
  }
  return (crc ^ 4294967295) >>> 0;
}
function _png_chunk(ctype, body) {
  const len = new Uint8Array(4);
  const dv = new DataView(len.buffer);
  dv.setUint32(0, body.length, false);
  const ctypeBuf = Buffer.from(ctype, "ascii");
  const crcInput = new Uint8Array(ctypeBuf.length + body.length);
  crcInput.set(ctypeBuf);
  crcInput.set(body, ctypeBuf.length);
  const crc = _crc32(crcInput);
  const crcBuf = new Uint8Array(4);
  new DataView(crcBuf.buffer).setUint32(0, crc, false);
  const out = new Uint8Array(4 + ctypeBuf.length + body.length + 4);
  out.set(len);
  out.set(ctypeBuf, 4);
  out.set(body, 4 + ctypeBuf.length);
  out.set(crcBuf, 4 + ctypeBuf.length + body.length);
  return out;
}
function write_png(w, h, rgba) {
  if (rgba.length !== w * h * 4) {
    throw new L2Error(`write_png: expected ${w * h * 4} bytes, got ${rgba.length}`);
  }
  const raw = new Uint8Array(h * (1 + w * 4));
  const stride = w * 4;
  for (let y = 0;y < h; y++) {
    raw[y * (1 + stride)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  }
  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, w, false);
  idv.setUint32(4, h, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  // PNG requires the scanlines as a zlib stream; raw bytes decode as blank.
  const idat = _png_chunk("IDAT", deflateSync(raw));
  const iend = _png_chunk("IEND", new Uint8Array(0));
  const ihdr_chunk = _png_chunk("IHDR", ihdr);
  const out = new Uint8Array(sig.length + ihdr_chunk.length + idat.length + iend.length);
  out.set(sig);
  out.set(ihdr_chunk, sig.length);
  out.set(idat, sig.length + ihdr_chunk.length);
  out.set(iend, sig.length + ihdr_chunk.length + idat.length);
  return out;
}
export {
  write_png,
  read_state_frame,
  read_properties,
  read_fstring,
  parse_texture,
  parse_palette,
  mip_bytes,
  extract_texture_rgba,
  decode_rgba8,
  decode_rgb8,
  decode_pixels,
  decode_p8,
  decode_l8,
  decode_g16,
  decode_dxt5,
  decode_dxt3,
  decode_dxt1,
  TextureInfo,
  TEXF_RGBA8,
  TEXF_RGBA7,
  TEXF_RGB8,
  TEXF_RGB16,
  TEXF_P8,
  TEXF_NODATA,
  TEXF_L8,
  TEXF_G16,
  TEXF_DXT5,
  TEXF_DXT3,
  TEXF_DXT1,
  StateFrame,
  Reader,
  RF_HAS_STACK,
  Package,
  PROP_VECTOR,
  PROP_STRUCT,
  PROP_STRING,
  PROP_STR,
  PROP_ROTATOR,
  PROP_OBJECT,
  PROP_NAME,
  PROP_MAP,
  PROP_INT,
  PROP_FLOAT,
  PROP_FIXED_ARRAY,
  PROP_CLASS,
  PROP_BYTE,
  PROP_BOOL,
  PROP_ARRAY,
  PACKAGE_TAG,
  Mip,
  L2Error,
  Import,
  FORMAT_NAMES,
  Export,
  DECODERS
};
