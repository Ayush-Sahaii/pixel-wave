/**
 * PIXEL ME — a small, dependency-free GIF89a encoder.
 * LZW compression, one global colour table, Netscape loop extension,
 * returns a single Uint8Array. No external code, no CDN, no nonsense.
 */

class ByteWriter {
  constructor(size = 4096) {
    this.buf = new Uint8Array(size);
    this.len = 0;
  }
  ensure(extra) {
    const need = this.len + extra;
    if (need <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  byte(v) { this.ensure(1); this.buf[this.len++] = v & 255; }
  bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
  ascii(s) { this.ensure(s.length); for (let i = 0; i < s.length; i++) this.buf[this.len++] = s.charCodeAt(i) & 255; }
  u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
  subBlocks(data) {
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.subarray(i, Math.min(i + 255, data.length));
      this.byte(chunk.length);
      this.bytes(chunk);
    }
    this.byte(0);
  }
  finish() { return this.buf.slice(0, this.len); }
}

function lzwCompress(indices, minCodeSize) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoi + 1;
  let dict = new Map();

  const out = [];
  let cur = 0;
  let curBits = 0;

  const emit = (code) => {
    cur |= code << curBits;
    curBits += codeSize;
    while (curBits >= 8) {
      out.push(cur & 255);
      cur >>>= 8;
      curBits -= 8;
    }
  };

  emit(clear);

  if (indices.length) {
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = prefix * 256 + k;
      const found = dict.get(key);
      if (found !== undefined) {
        prefix = found;
        continue;
      }
      emit(prefix);
      if (nextCode < 4096) {
        dict.set(key, nextCode++);
        // Grow the code width only once the *decoder's* table is full too:
        // the decoder lags one entry behind us, so the threshold is strict.
        if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clear);
        dict = new Map();
        codeSize = minCodeSize + 1;
        nextCode = eoi + 1;
      }
      prefix = k;
    }
    emit(prefix);
  }
  emit(eoi);
  if (curBits > 0) out.push(cur & 255);
  return Uint8Array.from(out);
}

export class GifEncoder {
  /**
   * @param {number} width
   * @param {number} height
   * @param {object} opts { palette: [[r,g,b],...], loop?: number|null }
   */
  constructor(width, height, opts = {}) {
    this.width = width;
    this.height = height;
    this.loop = opts.loop === undefined ? 0 : opts.loop;

    const source = (opts.palette && opts.palette.length ? opts.palette : [[0, 0, 0], [255, 255, 255]]).slice(0, 256);
    let bits = 1;
    while ((1 << bits) < source.length) bits++;
    bits = Math.max(2, bits);
    const tableSize = 1 << bits;
    while (source.length < tableSize) source.push([0, 0, 0]);

    this.palette = source;
    this.tableBits = bits;
    this.frames = [];
  }

  /** @param {Uint8Array} indices palette indices, row-major, width*height long */
  addFrame(indices, delayMs = 66) {
    this.frames.push({ indices, delay: Math.max(2, Math.round(delayMs / 10)) });
  }

  encode(onProgress) {
    const w = new ByteWriter(Math.max(4096, this.width * this.height));
    const bits = this.tableBits;

    w.ascii('GIF89a');
    w.u16(this.width);
    w.u16(this.height);
    w.byte(0x80 | 0x70 | ((bits - 1) & 7)); // GCT flag, 8-bit colour resolution, table size
    w.byte(0); // background colour index
    w.byte(0); // pixel aspect ratio
    for (let i = 0; i < this.palette.length; i++) {
      w.byte(this.palette[i][0]);
      w.byte(this.palette[i][1]);
      w.byte(this.palette[i][2]);
    }

    if (this.loop !== null) {
      w.byte(0x21); w.byte(0xff); w.byte(0x0b);
      w.ascii('NETSCAPE2.0');
      w.byte(0x03); w.byte(0x01);
      w.u16(this.loop < 0 ? 0 : this.loop);
      w.byte(0x00);
    }

    const minCodeSize = bits;
    for (let f = 0; f < this.frames.length; f++) {
      const frame = this.frames[f];

      // Graphic control: dispose = do not dispose, delay in hundredths.
      w.byte(0x21); w.byte(0xf9); w.byte(0x04);
      w.byte(0x04);
      w.u16(frame.delay);
      w.byte(0x00);
      w.byte(0x00);

      w.byte(0x2c);
      w.u16(0); w.u16(0);
      w.u16(this.width); w.u16(this.height);
      w.byte(0x00);

      w.byte(minCodeSize);
      const compressed = lzwCompress(frame.indices, minCodeSize);
      w.subBlocks(compressed);

      if (onProgress) onProgress((f + 1) / this.frames.length);
    }

    w.byte(0x3b);
    return w.finish();
  }
}

export default GifEncoder;