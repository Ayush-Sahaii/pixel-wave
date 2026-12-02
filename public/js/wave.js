/**
 * PIXEL ME — the wave field and its pixel renderer.
 *
 * A height-field simulation (2D wave equation + damping) drives every cell.
 * Pointer input injects Gaussian drops; the height gradient bends each
 * pixel's position (refraction) and its brightness (a soft specular tint).
 */

import { buildShadePalette } from './palette.js';

export const WAVE_MOODS = {
  calm:    { damping: 0.986, speed: 0.20, inject: 0.5, radius: 3.4, displace: 0.62, spec: 0.5, auto: 5600, breath: 0.022, breathRate: 0.0011 },
  classic: { damping: 0.976, speed: 0.27, inject: 0.85, radius: 2.7, displace: 0.9, spec: 0.7, auto: 4300, breath: 0.032, breathRate: 0.0014 },
  wild:    { damping: 0.962, speed: 0.33, inject: 1.2, radius: 2.2, displace: 1.25, spec: 0.95, auto: 3100, breath: 0.045, breathRate: 0.0018 },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class WaveSim {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.u = new Float32Array(cols * rows);
    this.prev = new Float32Array(cols * rows);
    this.next = new Float32Array(cols * rows);
  }

  reset() {
    this.u.fill(0); this.prev.fill(0); this.next.fill(0);
  }

  step(mood) {
    const { cols, rows } = this;
    const u = this.u, prev = this.prev, next = this.next;
    const c2 = mood.speed;
    const damping = mood.damping;
    for (let y = 0; y < rows; y++) {
      const ym = y > 0 ? y - 1 : 0;
      const yp = y < rows - 1 ? y + 1 : rows - 1;
      for (let x = 0; x < cols; x++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < cols - 1 ? x + 1 : cols - 1;
        const i = y * cols + x;
        const lap = u[y * cols + xm] + u[y * cols + xp] + u[ym * cols + x] + u[yp * cols + x] - 4 * u[i];
        next[i] = (2 * u[i] - prev[i] + c2 * lap) * damping;
      }
    }
    this.prev = u;
    this.u = next;
    this.next = prev;
  }

  /** Gaussian splash. Coordinates and radius are in cells. */
  addDrop(gx, gy, strength, radius) {
    const r = Math.max(0.8, radius);
    const reach = Math.ceil(r * 2.4);
    const x0 = Math.max(0, Math.floor(gx - reach));
    const x1 = Math.min(this.cols - 1, Math.ceil(gx + reach));
    const y0 = Math.max(0, Math.floor(gy - reach));
    const y1 = Math.min(this.rows - 1, Math.ceil(gy + reach));
    const inv = 1 / (r * r);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - gx;
        const dy = y - gy;
        const fall = Math.exp(-(dx * dx + dy * dy) * inv);
        if (fall > 0.002) this.u[y * this.cols + x] -= strength * fall;
      }
    }
  }

  energy() {
    let e = 0;
    for (let i = 0; i < this.u.length; i++) e += Math.abs(this.u[i]);
    return e / this.u.length;
  }
}

export class PixelRenderer {
  constructor() {
    this.result = null;
    this.shade = null;
    this.canvas = null;
    this.ctx = null;
    this.width = 0;
    this.height = 0;
    this._buckets = new Map();
  }

  setResult(result) {
    this.result = result;
    this.shade = buildShadePalette(result.palette);
  }

  attach(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
  }

  resize(width, height) {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    if (this.canvas) {
      if (this.canvas.width !== this.width) this.canvas.width = this.width;
      if (this.canvas.height !== this.height) this.canvas.height = this.height;
    }
  }

  /** Shared per-cell physics. Writes into the provided record to avoid GC. */
  _project(sim, mood, x, y, cellW, cellH, breathe, out) {
    const { cols } = this.result;
    const i = y * cols + x;
    const u = sim.u;
    const h = u[i];
    const xm = x > 0 ? x - 1 : 0;
    const xp = x < cols - 1 ? x + 1 : cols - 1;
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < this.result.rows - 1 ? y + 1 : this.result.rows - 1;
    const gx = u[y * cols + xm] - u[y * cols + xp];
    const gy = u[ym * cols + x] - u[yp * cols + x];

    const dx = gx * mood.displace * cellW * 1.2;
    const dy = gy * mood.displace * cellH * 1.2;
    const light = h * mood.spec * 0.9 + (gx - gy) * 0.22 + breathe;
    out.dx = dx; out.dy = dy; out.h = h; out.light = light; out.i = i;
    return out;
  }

  _level(light) {
    const { levels } = this.shade;
    const mid = (levels - 1) / 2;
    return clamp(Math.round(mid + light * mid), 0, levels - 1);
  }

  /** Draw the live field into the attached 2D canvas. */
  render(sim, mood, opts = {}) {
    const ctx = this.ctx;
    if (!ctx || !this.result || !this.shade) return;
    const { width, height } = this;
    const { cols, rows, indices, edgeMask } = this.result;
    const { levels, bgIndex, colors } = this.shade;
    const breathe = opts.breathe || 0;
    const blockSize = Math.max(1, opts.blockSize || 1);
    const cellW = width / cols;
    const cellH = height / rows;

    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgb(${colors[bgIndex][0]},${colors[bgIndex][1]},${colors[bgIndex][2]})`;
    ctx.fillRect(0, 0, width, height);

    const buckets = this._buckets;
    buckets.clear();
    const rec = { dx: 0, dy: 0, h: 0, light: 0, i: 0 };

    if (blockSize > 1) {
      // Pixelate-in reveal: sample the field in big blocks, then resolve.
      for (let by = 0; by < rows; by += blockSize) {
        for (let bx = 0; bx < cols; bx += blockSize) {
          const sx = Math.min(cols - 1, bx + (blockSize >> 1));
          const sy = Math.min(rows - 1, by + (blockSize >> 1));
          this._project(sim, mood, sx, sy, cellW, cellH, breathe, rec);
          const idx = indices[sy * cols + sx];
          const level = this._level(rec.light);
          const key = idx * levels + level;
          let path = buckets.get(key);
          if (!path) { path = new Path2D(); buckets.set(key, path); }
          const bw = Math.min(blockSize, cols - bx) * cellW;
          const bh = Math.min(blockSize, rows - by) * cellH;
          path.rect(bx * cellW + rec.dx, by * cellH + rec.dy, bw + 0.5, bh + 0.5);
        }
      }
    } else {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          this._project(sim, mood, x, y, cellW, cellH, breathe, rec);
          const i = rec.i;
          let level = this._level(rec.light);
          if (edgeMask && edgeMask[i]) level = Math.max(0, Math.floor(level * 0.42));
          const key = indices[i] * levels + level;
          let path = buckets.get(key);
          if (!path) { path = new Path2D(); buckets.set(key, path); }
          const scale = clamp(1 + rec.h * 0.055, 0.72, 1.28);
          const w = Math.max(0.6, cellW * scale);
          const h = Math.max(0.6, cellH * scale);
          const px = (x + 0.5) * cellW - w / 2 + rec.dx;
          const py = (y + 0.5) * cellH - h / 2 + rec.dy;
          path.rect(px, py, w + 0.4, h + 0.4);
        }
      }
    }

    for (const [key, path] of buckets) {
      const c = colors[key];
      ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
      ctx.fill(path);
    }
  }

  /**
   * Render one frame straight to palette indices at an exact square size.
   * Used by the GIF exporter — no canvas, no colour lookup, no smoothing.
   */
  renderIndexed(sim, mood, size, opts = {}) {
    const { cols, rows, indices, edgeMask } = this.result;
    const { levels, bgIndex } = this.shade;
    const out = new Uint8Array(size * size);
    out.fill(bgIndex);
    const cell = size / cols;
    const breathe = opts.breathe || 0;
    const rec = { dx: 0, dy: 0, h: 0, light: 0, i: 0 };

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        this._project(sim, mood, x, y, cell, cell, breathe, rec);
        let level = this._level(rec.light);
        const i = rec.i;
        if (edgeMask && edgeMask[i]) level = Math.max(0, Math.floor(level * 0.42));
        const index = indices[i] * levels + level;
        const scale = clamp(1 + rec.h * 0.055, 0.72, 1.28);
        const w = Math.max(1, cell * scale);
        const h = Math.max(1, cell * scale);
        const cx = (x + 0.5) * cell + rec.dx;
        const cy = (y + 0.5) * cell + rec.dy;
        const x0 = Math.max(0, Math.round(cx - w / 2));
        const x1 = Math.min(size - 1, Math.round(cx + w / 2));
        const y0 = Math.max(0, Math.round(cy - h / 2));
        const y1 = Math.min(size - 1, Math.round(cy + h / 2));
        for (let py = y0; py <= y1; py++) {
          const row = py * size;
          for (let px = x0; px <= x1; px++) out[row + px] = index;
        }
      }
    }
    return out;
  }

  /** Static flat render (gallery thumbnails, reduced-motion fallback). */
  renderFlat(ctx, width, height) {
    const { cols, rows, indices } = this.result;
    const { colors, levels, bgIndex } = this.shade;
    const mid = (levels - 1) >> 1;
    const img = new ImageData(cols, rows);
    for (let i = 0; i < indices.length; i++) {
      const c = colors[indices[i] * levels + mid];
      img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = 255;
    }
    const tmp = new OffscreenCanvas(cols, rows);
    tmp.getContext('2d').putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = `rgb(${colors[bgIndex].join(',')})`;
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(tmp, 0, 0, width, height);
  }
}