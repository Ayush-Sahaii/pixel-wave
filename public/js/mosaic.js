/**
 * PIXEL ME — mosaic composer.
 * Owns the frame loop state: coarse height-field waves, intro particle
 * assembly, idle shimmer, blink + iris life, and per-frame dynamic buffers.
 */

import { WaveSim } from './wave.js';
import { ATLAS_TILE } from './glyphs.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const WAVE_MOODS = {
  calm:    { damping: 0.986, speed: 0.20, inject: 0.5, radius: 3.4, displace: 0.62, spec: 0.5, auto: 5600, breath: 0.022, breathRate: 0.0011 },
  classic: { damping: 0.976, speed: 0.27, inject: 0.85, radius: 2.7, displace: 0.9, spec: 0.7, auto: 4300, breath: 0.032, breathRate: 0.0014 },
  wild:    { damping: 0.962, speed: 0.33, inject: 1.2, radius: 2.2, displace: 1.25, spec: 0.95, auto: 3100, breath: 0.045, breathRate: 0.0018 },
};

/** Compute the drawn glyph for one cell from slot/edge/swap state. */
export function computeGlyph(r, i) {
  const swap = r.dyn[i * 4 + 3];
  if (swap > 0.03) {
    const base = r.tables.rampIndices[clamp(r.slot[i] + Math.round(swap * 5), 0, 31)];
    return r.edgeDir[i] >= 0 && r.edgeMag[i] > 0.5 ? r.tables.dirIndices[r.dirNames[r.edgeDir[i]]] : base;
  }
  const base = r.tables.rampIndices[r.slot[i]];
  return r.edgeDir[i] >= 0 && r.edgeMag[i] > 0.55 ? r.tables.dirIndices[r.dirNames[r.edgeDir[i]]] : base;
}

export class MosaicComposer {
  /** @param {import('./render.js').GlyphRenderer} renderer */
  constructor(renderer) {
    this.r = renderer;
    this.sim = null;
    this.mood = WAVE_MOODS.classic;
    this.strength = 1;
    this.introStart = 0;
    this.introDur = 1100;
    this.scatter = null;
    this.eyes = null; // [{x,y},{x,y}] in cell coords
    this.chin = null;
    this.blinkAt = 0;
    this.blinkPhase = -1;
    this.look = { x: 0, y: 0, tx: 0, ty: 0 };
    this.time = 0;
    this.reduced = false;
    this._dirty = true;
  }

  attach(field) {
    this.sim = new WaveSim(field.cols, field.rows);
    const n = field.cols * field.rows;
    this.scatter = new Float32Array(n * 3);
    let seed = 5;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    for (let i = 0; i < n; i++) {
      this.scatter[i * 3] = (rand() - 0.5) * 2;
      this.scatter[i * 3 + 1] = (rand() - 0.5) * 2;
      this.scatter[i * 3 + 2] = rand(); // stagger phase
    }
    this.introStart = this.time;
    this._dirty = true;
  }

  setEyes(eyes, chin) {
    this.eyes = eyes;
    this.chin = chin;
    this.blinkAt = this.time + 2400;
    this.blinkPhase = -1;
  }

  clearEyes() {
    this.eyes = null;
    this.chin = null;
    this.blinkPhase = -1;
  }

  drop(x, y, strength, radius) {
    if (this.sim) this.sim.addDrop(x, y, strength * this.strength, radius);
  }

  /** Advance the sim and refill the renderer's dynamic buffers. */
  step(dt, now) {
    this.time = now;
    const r = this.r;
    if (!r.n || !this.sim) return false;

    const steps = Math.max(1, Math.round(dt / (1000 / 60)));
    for (let s = 0; s < Math.min(3, steps); s++) this.sim.step(this.mood);

    // Blink lifecycle.
    if (this.eyes && this.blinkPhase < 0 && now > this.blinkAt) {
      this.blinkPhase = 0;
      this.blinkAt = now + 3000 + Math.random() * 3000;
    }
    if (this.blinkPhase >= 0) {
      this.blinkPhase += dt / 240; // full blink ≈ 240ms
      if (this.blinkPhase >= 1) this.blinkPhase = -1;
    }
    // Iris easing toward the pointer.
    this.look.x += (this.look.tx - this.look.x) * 0.08;
    this.look.y += (this.look.ty - this.look.y) * 0.08;

    const n = r.n;
    const u = this.sim.u;
    const cols = r.cols;
    const cell = r.cell;
    const introT = clamp((now - this.introStart) / this.introDur, 0, 1);
    const inIntro = introT < 1 && !this.reduced;
    const shimmer = this.reduced ? 0 : Math.sin(now * this.mood.breathRate) * this.mood.breath * 3.2;
    const dispScale = this.mood.displace * cell * 1.1;
    let any = inIntro || this.sim.energy() > 0.002 || shimmer !== 0 || this.blinkPhase >= 0 || this.eyes;

    for (let i = 0; i < n; i++) {
      const di = i * 4;
      const h = u[i];
      const x = i % cols;
      const y = (i / cols) | 0;
      const xm = x > 0 ? i - 1 : i;
      const xp = x < cols - 1 ? i + 1 : i;
      const ym = y > 0 ? i - cols : i;
      const yp = y < r.rows - 1 ? i + cols : i;
      const gx = u[xm] - u[xp];
      const gy = u[ym] - u[yp];

      let dx = gx * dispScale;
      let dy = gy * dispScale;
      let bright = clamp(r.slot[i] / 31 + h * this.mood.spec * 0.5 + (gx - gy) * 0.16 + shimmer, 0, 1);
      let swap = clamp(Math.abs(h) * 1.4, 0, 1);
      let scale = clamp(1 + h * 0.05, 0.72, 1.28);

      if (inIntro) {
        const phase = this.scatter[i * 3 + 2];
        const t = clamp((introT - phase * 0.45) / 0.55, 0, 1);
        const e = 1 - Math.pow(1 - t, 3);
        dx += this.scatter[i * 3] * (1 - e) * r.width * 0.16;
        dy += this.scatter[i * 3 + 1] * (1 - e) * r.height * 0.16;
        bright *= 0.15 + e * 0.85;
        scale *= 0.3 + e * 0.7;
      }

      // Blink: vertical squash of a small box over each eye.
      if (this.eyes && this.blinkPhase >= 0) {
        const blink = Math.sin(this.blinkPhase * Math.PI);
        for (const eye of this.eyes) {
          const ex = x - eye.x, ey = y - eye.y;
          if (ex * ex + ey * ey < 30) scale *= 1 - blink * 0.85;
        }
      }
      // Iris drift: cells near the pupil shift toward the pointer.
      if (this.eyes) {
        for (const eye of this.eyes) {
          const ex = x - eye.x, ey = y - eye.y;
          const d2 = ex * ex + ey * ey;
          if (d2 < 8 && r.slot[i] < 8) {
            dx += this.look.x * cell * 0.32;
            dy += this.look.y * cell * 0.32;
            bright = Math.min(1, bright + 0.25);
          }
        }
      }

      r.dyn[di] = bright;
      r.dyn[di + 1] = dx;
      r.dyn[di + 2] = dy;
      r.dyn[di + 3] = swap;
      r.scale[i] = scale;
      r.uvBase[i * 2] = computeGlyph(r, i);
      r.uvBase[i * 2 + 1] = r.uvBase[i * 2];
    }

    return any;
  }
}

/* ── 2D painter for exports (PNG / GIF) ─────────────────────────────────── */

/** Draw one still of the field onto a 2D context at an exact pixel size. */
export function paintStill(r, ctx, size) {
  const cell = size / Math.max(r.cols, r.rows);
  const ox = (size - cell * r.cols) / 2;
  const oy = (size - cell * r.rows) / 2;
  const atlas = r.atlas;
  const tile = ATLAS_TILE;
  ctx.fillStyle = '#08080f';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < r.rows; y++) {
    for (let x = 0; x < r.cols; x++) {
      const i = y * r.cols + x;
      const di = i * 4;
      const b = r.dyn[di];
      if (b < 0.03) continue;
      const glyph = computeGlyph(r, i);
      const c = i * 3;
      ctx.globalAlpha = 0.25 + 0.75 * b;
      ctx.fillStyle = `rgb(${r.color[c]},${r.color[c + 1]},${r.color[c + 2]})`;
      const sx = (glyph % atlas.cols) * tile;
      const sy = Math.floor(glyph / atlas.cols) * tile;
      const s = cell * r.scale[i] * (0.72 + 0.28 * b);
      const px = ox + x * cell + r.dyn[di + 1] + cell / 2 - s / 2;
      const py = oy + y * cell + r.dyn[di + 2] + cell / 2 - s / 2;
      ctx.drawImage(atlas.canvas, sx, sy, tile, tile, px, py, s, s);
    }
  }
  ctx.globalAlpha = 1;
}
