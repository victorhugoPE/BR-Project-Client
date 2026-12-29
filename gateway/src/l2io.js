// Little-endian packet reader/writer for the L2 wire format.
// writeS/readS are UTF-16LE, terminated by a 0x0000.
// NOTE: server's writeF is a DOUBLE (8 bytes), not a 4-byte float
// (commons/mmocore/SendablePacket.java: putDouble). This deviates from
// retail server packs — readF/writeF here match the server source.
'use strict';

class PacketWriter {
  // Capacidade inicial do buffer pré-alocado (caminho feliz, sem alocação).
  // Ao exceder, o buffer dobra de tamanho (crescimento único, sem modo parts).
  static MAX_DIRECT = 4096;

  constructor() {
    this.buf = Buffer.alloc(PacketWriter.MAX_DIRECT);
    this.pos = 0;
  }

  // Garante `n` bytes livres a partir de pos, crescendo o buffer se preciso.
  _ensure(n) {
    const need = this.pos + n;
    if (need <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < need) cap *= 2;
    const grown = Buffer.alloc(cap);
    this.buf.copy(grown, 0, 0, this.pos);
    this.buf = grown;
  }

  writeC(v) { this._ensure(1); this.buf.writeUInt8(v & 0xff, this.pos); this.pos += 1; return this; }
  writeH(v) { this._ensure(2); this.buf.writeUInt16LE(v & 0xffff, this.pos); this.pos += 2; return this; }
  writeD(v) { this._ensure(4); this.buf.writeInt32LE(v | 0, this.pos); this.pos += 4; return this; }
  writeQ(v) { this._ensure(8); this.buf.writeBigInt64LE(BigInt(v), this.pos); this.pos += 8; return this; }
  writeF(v) { this._ensure(8); this.buf.writeDoubleLE(v, this.pos); this.pos += 8; return this; }
  writeB(buf) {
    const b = Buffer.from(buf);
    this._ensure(b.length);
    b.copy(this.buf, this.pos);
    this.pos += b.length;
    return this;
  }
  writeS(str) {
    const b = Buffer.from(str, 'utf16le');
    this._ensure(b.length + 2);
    b.copy(this.buf, this.pos);
    this.pos += b.length;
    this.buf.writeUInt16LE(0, this.pos);
    this.pos += 2;
    return this;
  }
  writeLoc(x, y, z) { return this.writeD(x).writeD(y).writeD(z); }

  build() {
    return this.buf.subarray(0, this.pos);
  }

  /** Retorna o writer ao pool (reseta estado, mantém o buffer). */
  reset() {
    this.pos = 0;
  }
}

class PacketReader {
  constructor(buf) { this.buf = buf; this.pos = 0; }
  remaining() { return this.buf.length - this.pos; }
  readC() { const v = this.buf.readUInt8(this.pos); this.pos += 1; return v; }
  readH() { const v = this.buf.readUInt16LE(this.pos); this.pos += 2; return v; }
  readD() { const v = this.buf.readInt32LE(this.pos); this.pos += 4; return v; }
  readQ() { const v = this.buf.readBigInt64LE(this.pos); this.pos += 8; return v; }
  readF() { const v = this.buf.readDoubleLE(this.pos); this.pos += 8; return v; }
  readB(n) { const v = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return v; }
  readS() {
    let end = this.pos;
    while (end + 1 < this.buf.length && this.buf.readUInt16LE(end) !== 0) end += 2;
    const s = this.buf.toString('utf16le', this.pos, end);
    this.pos = end + 2;
    return s;
  }
}

/** Object pool de PacketWriter instances para reutilização sob carga. */
class PacketWriterPool {
  constructor(maxSize = 128) {
    this.maxSize = maxSize;
    this.available = [];
  }

  acquire() {
    const w = this.available.pop();
    return w || new PacketWriter();
  }

  release(w) {
    if (this.available.length < this.maxSize) {
      w.reset();
      this.available.push(w);
    }
  }
}

// Instância global do pool (usada por Bridge/gameclient quando necessário).
const packetWriterPool = new PacketWriterPool();

/**
 * Splits a TCP stream into L2 packets: 2-byte LE length header, inclusive of
 * the header itself (mmocore SelectorThread, HEADER_SIZE = 2).
 *
 * Optimized version: uses a pre-allocated Uint8Array ring buffer with
 * read/write pointers instead of Buffer.concat() on every push(). This
 * avoids copying the entire remaining buffer on each TCP fragment.
 */
class PacketFramer {
  constructor(onPacket, onError = error => { throw error; }, capacity,
    // A stalled event loop makes one TCP read land on top of a partial packet,
    // so the default ring may grow. 1 MiB is ~16 reads of 64 KB; an explicit
    // capacity stays fixed unless a ceiling is given too.
    maxCapacity = capacity ?? 1024 * 1024) {
    capacity = capacity ?? 64 * 1024;
    this.rb = new Uint8Array(capacity); // pre-allocated ring buffer
    this.capacity = capacity;
    this.maxCapacity = maxCapacity;
    this.readPos = 0;
    this.writePos = 0;
    this.bufferedLength = 0; // total bytes stored in the ring buffer
    this.onPacket = onPacket;
    this.onError = onError;
    this.failed = false;
  }

  /**
   * Appends a TCP chunk to the ring buffer, then tries to delimit complete
   * L2 packets from the front. Each complete packet body is delivered via
   * onPacket(body). Partial trailing data stays in the ring buffer.
   */
  push(data) {
    if (this.failed) return;
    if (!Buffer.isBuffer(data)) data = Buffer.from(data);

    const needed = this.bufferedLength + data.length;
    if (needed > this.maxCapacity) {
      this.failed = true;
      this.onError(new RangeError(`ring buffer full: buffered=${this.bufferedLength} chunk=${data.length} max=${this.maxCapacity}`));
      return;
    }
    if (needed > this.capacity) this._grow(needed);

    // If there isn't enough contiguous space at the end, compact the buffer
    // by moving the remaining data to the front.
    const freeAtEnd = this.capacity - this.writePos;
    if (data.length > freeAtEnd) {
      this._compact();
    }

    // Write the chunk (possibly split across the ring boundary).
    const firstPart = Math.min(data.length, this.capacity - this.writePos);
    this.rb.set(data.subarray(0, firstPart), this.writePos);
    if (firstPart < data.length) {
      this.rb.set(data.subarray(firstPart), 0);
    }
    this.writePos = (this.writePos + data.length) % this.capacity;
    this.bufferedLength += data.length;

    this._delimit();
  }

  _grow(needed) {
    let capacity = this.capacity;
    while (capacity < needed) capacity *= 2;
    capacity = Math.min(capacity, this.maxCapacity);
    const rb = new Uint8Array(capacity);
    const head = Math.min(this.bufferedLength, this.capacity - this.readPos);
    rb.set(this.rb.subarray(this.readPos, this.readPos + head), 0);
    rb.set(this.rb.subarray(0, this.bufferedLength - head), head);
    this.rb = rb;
    this.capacity = capacity;
    this.readPos = 0;
    this.writePos = this.bufferedLength % capacity;
  }

  _compact() {
    if (this.readPos <= this.writePos) return; // already contiguous
    // Move data from [readPos, capacity) to [0, ...), then [0, writePos) follows.
    const tailLen = this.capacity - this.readPos;
    this.rb.copyWithin(0, this.readPos, this.capacity);
    if (this.writePos > 0) {
      this.rb.set(this.rb.subarray(tailLen, tailLen + this.writePos), tailLen);
    }
    this.writePos = tailLen + this.writePos;
    this.readPos = 0;
  }

  /**
   * Reads `n` bytes from the front of the ring buffer without removing them,
   * returning a Buffer. Returns null if not enough data.
   */
  _peek(n) {
    if (this.bufferedLength < n) return null;
    const chunks = [];
    let remaining = n;
    let pos = this.readPos;
    while (remaining > 0) {
      const take = Math.min(this.capacity - pos, remaining);
      chunks.push(this.rb.subarray(pos, pos + take));
      pos = (pos + take) % this.capacity;
      remaining -= take;
    }
    return Buffer.concat(chunks, n);
  }

  /**
   * Removes `n` bytes from the front of the ring buffer.
   */
  _consume(n) {
    this.readPos = (this.readPos + n) % this.capacity;
    this.bufferedLength -= n;
  }

  // Lê o byte `i` (relativo a readPos) sem alocar.
  _byteAt(i) {
    return this.rb[(this.readPos + i) % this.capacity];
  }

  _delimit() {
    for (;;) {
      if (this.bufferedLength < 2) return;

      // Cabeçalho de 2 bytes LE lido sem alocação (pode cruzar a borda do anel).
      const total = this._byteAt(0) | (this._byteAt(1) << 8);

      if (total < 3) {
        this.failed = true;
        this.readPos = 0;
        this.writePos = 0;
        this.bufferedLength = 0;
        this.onError(new RangeError(`invalid L2 packet length ${total}`));
        return;
      }

      if (this.bufferedLength < total) return; // pacote incompleto, aguarda mais dados

      // Copia apenas o corpo do pacote (uma cópia, na entrega).
      const body = Buffer.allocUnsafe(total - 2);
      for (let i = 0; i < total - 2; i++) body[i] = this._byteAt(2 + i);
      this.onPacket(body);
      this._consume(total);
    }
  }

  /** Returns the total number of bytes currently buffered. */
  get buffered() { return this.bufferedLength; }

  /** Bytes pendentes (cópia) — compatível com o contrato `framer.buf.length`. */
  get buf() { return this._peek(this.bufferedLength) || Buffer.alloc(0); }

  /** Clears all buffered data. */
  clear() {
    this.readPos = 0;
    this.writePos = 0;
    this.bufferedLength = 0;
  }
}

// Wraps a payload (already encrypted if needed) with the 2-byte length header.
function frame(payload) {
  const out = Buffer.alloc(2 + payload.length);
  out.writeUInt16LE(2 + payload.length, 0);
  payload.copy(out, 2);
  return out;
}

module.exports = { PacketWriter, PacketReader, PacketFramer, frame, packetWriterPool };
