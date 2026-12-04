/**
 * PIXEL ME — PixelFaceAnimator.
 *
 * An additive "Living Portrait" layer: dot-matrix rendering plus calibrated
 * eye-tracking and blinking. It owns its own renderer + state machine and
 * never touches the core upload pipeline — main.js feeds it the already
 * decoded image and current settings.
 *
 * ── Calibration state machine ────────────────────────────────────────────
 *   off ──(enable + C)──▶ eyeL ──click──▶ eyeR ──click──▶ chin ──click──▶ live
 *   any state ──(C again)──▶ resets points, back to eyeL
 *   live ──(toggle off)──▶ off (points kept so re-enable restores instantly)
 * Points are stored in NORMALISED cell coordinates (0..1 across the field)
 * so the calibration survives viewport resizes and re-processing unchanged.
 *
 * ── Animation loop ───────────────────────────────────────────────────────
 * Each frame: step the wave sim, refill per-dot dynamics, apply iris drift
 * toward the pointer (clamped to a radius derived from the chin→eye face
 * scale), and during a blink squash the dots inside each eye box vertically.
 * Blinking is skipped while the gaze is actively moving so it never glitches.
 */

import { WaveSim } from './wave.js';
import { DotRenderer, DOT_MOODS } from './dots.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const DOT_TONES = {
  duo:   { a: [10, 8, 24],  b: [238, 232, 255] }, // near-white on ink
  green: { a: [2, 16, 6],   b: [110, 255, 150] },
  amber: { a: [26, 14, 2],  b: [255, 200, 96] },
};

export class PixelFaceAnimator {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.renderer = new DotRenderer(canvas);
    this.sim = null;
    this.mood = DOT_MOODS.classic;
    this.strength = 1;
    this.reduced = false;
    this.active = false;      // Living Portrait mode on/off
    this.calibrateStep = 0;   // 0 off, 1 eyeL, 2 eyeR, 3 chin
    this.points = null;       // { eyeL:{x,y}, eyeR:{x,y}, chin:{x,y} } normalised
    this.markers = [];        // in-progress clicks, normalised
    this.look = { x: 0, y: 0, tx: 0, ty: 0, moving: 0 };
    this.blinkAt = 0;
    this.blinkPhase = -1;
    this.time = 0;
    this.dyn = null;
    this._dirty = true;
    this.onStep = null;       // UI hook: (step) => void for instructions
  }

  /** Feed a freshly analyzed field. Reuses the glyph pipeline's output. */
  attach(field) {
    this.renderer.setCells(field);
    this.sim = new WaveSim(field.cols, field.rows);
    this.dyn = new Float32Array(field.cols * field.rows * 4);
    this._dirty = true;
  }

  resize(cssW, cssH, dpr) {
    this.renderer.resize(cssW, cssH, dpr);
  }

  /** Toggle Living Portrait mode. Points persist across toggles. */
  setActive(on) {
    this.active = on;
    if (!on) { this.calibrateStep = 0; this.markers = []; }
    this._dirty = true;
  }

  /** C key: enter / restart calibration. */
  startCalibration() {
    if (!this.active) return;
    this.calibrateStep = 1;
    this.markers = [];
    this._emitStep();
  }

  cancelCalibration() {
    this.calibrateStep = 0;
    this.markers = [];
    this._emitStep();
  }

  _emitStep() {
    if (this.onStep) this.onStep(this.calibrateStep);
  }

  /**
   * A tap while calibrating. `p` is in cell coords. Returns true if this tap
   * completed calibration (so the caller can toast).
   */
  tap(p) {
    if (!this.active || this.calibrateStep === 0) return false;
    const nx = clamp(p.x / this.renderer.cols, 0, 1);
    const ny = clamp(p.y / this.renderer.rows, 0, 1);
    this.markers.push({ x: nx, y: ny });
    if (this.calibrateStep === 1) { this.calibrateStep = 2; }
    else if (this.calibrateStep === 2) { this.calibrateStep = 3; }
    else if (this.calibrateStep === 3) {
      const [eyeL, eyeR, chin] = this.markers;
      this.points = { eyeL, eyeR, chin };
      this.calibrateStep = 0;
      this.blinkAt = this.time + 2200;
      this.blinkPhase = -1;
      this._emitStep();
      return true;
    }
    this._emitStep();
    return false;
  }

  /** Pointer gaze target, cell coords → normalised -1..1. */
  setGaze(nx, ny) {
    const dx = nx - this.look.tx, dy = ny - this.look.ty;
    this.look.tx = clamp(nx, -1, 1);
    this.look.ty = clamp(ny, -1, 1);
    if (Math.abs(dx) + Math.abs(dy) > 0.004) this.look.moving = this.time;
  }

  drop(x, y, strength, radius) {
    if (this.sim) this.sim.addDrop(x, y, strength * this.strength, radius);
  }

  /** Advance and repaint. Returns true when something changed. */
  step(dt, now) {
    this.time = now;
    const r = this.renderer;
    if (!this.active || !r.n || !this.sim) return false;

    const steps = Math.max(1, Math.round(dt / (1000 / 60)));
    for (let s = 0; s < Math.min(3, steps); s++) this.sim.step(this.mood);

    // ── Blink lifecycle ──────────────────────────────────────────────────
    // A blink is a 260ms vertical squash. We never start one while the gaze
    // moved in the last ~600ms, so pupils don't jump mid-blink.
    const gazeBusy = now - this.look.moving < 600;
    if (this.points && this.blinkPhase < 0 && now > this.blinkAt && !gazeBusy) {
      this.blinkPhase = 0;
    }
    if (this.blinkPhase >= 0) {
      this.blinkPhase += dt / 260;
      if (this.blinkPhase >= 1) {
        this.blinkPhase = -1;
        this.blinkAt = now + 3000 + Math.random() * 4000; // 3–7s
      }
    }

    // ── Iris easing ──────────────────────────────────────────────────────
    this.look.x += (this.look.tx - this.look.x) * 0.12;
    this.look.y += (this.look.ty - this.look.y) * 0.12;

    // ── Fill per-dot dynamics ────────────────────────────────────────────
    const { cols, rows, cell } = r;
    const n = r.n;
    const u = this.sim.u;
    const shimmer = this.reduced ? 0 : Math.sin(now * this.mood.breathRate) * this.mood.breath;
    const dispScale = this.mood.displace * cell;
    const blink = this.blinkPhase >= 0 ? Math.sin(this.blinkPhase * Math.PI) : 0;

    // Face scale: eye↔chin distance sets the eye-box and gaze radius so the
    // effect scales with the face, whatever the crop or zoom.
    let eyeBoxes = null;
    let gazeR = 0;
    let squash = null;
    if (this.points) {
      const eyeCx = (this.points.eyeL.x + this.points.eyeR.x) / 2;
      const eyeCy = (this.points.eyeL.y + this.points.eyeR.y) / 2;
      const eyeGap = Math.hypot(this.points.eyeR.x - this.points.eyeL.x, this.points.eyeR.y - this.points.eyeL.y);
      const faceH = Math.hypot(this.points.chin.x - eyeCx, this.points.chin.y - eyeCy) || eyeGap;
      const boxW = clamp(eyeGap * 0.34, 0.02, 1) * cols;      // half-width in cells
      const boxH = clamp(faceH * 0.10, 0.015, 1) * rows;      // half-height in cells
      gazeR = clamp(eyeGap * 0.16, 0.01, 0.25) * cols;         // iris travel radius (cells)
      eyeBoxes = [
        { cx: this.points.eyeL.x * cols, cy: this.points.eyeL.y * rows, w: boxW, h: boxH },
        { cx: this.points.eyeR.x * cols, cy: this.points.eyeR.y * rows, w: boxW, h: boxH },
      ];
      if (blink > 0) {
        // Union of both eye boxes; one squash region covers both eyes.
        const minCx = Math.min(eyeBoxes[0].cx, eyeBoxes[1].cx);
        const maxCx = Math.max(eyeBoxes[0].cx, eyeBoxes[1].cx);
        squash = {
          cx: (minCx + maxCx) / 2,
          cy: (eyeBoxes[0].cy + eyeBoxes[1].cy) / 2,
          w: (maxCx - minCx) / 2 + boxW,
          h: boxH * 1.2,
          amount: blink * 0.92,
        };
      }
    }

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const di = i * 4;
        const h = u[i];
        const xm = x > 0 ? i - 1 : i;
        const xp = x < cols - 1 ? i + 1 : i;
        const ym = y > 0 ? i - cols : i;
        const yp = y < rows - 1 ? i + cols : i;
        const gx = u[xm] - u[xp];
        const gy = u[ym] - u[yp];

        let bright = clamp(r.lum[i] / 31 + h * this.mood.spec * 0.5 + shimmer, 0, 1);
        let dx = gx * dispScale;
        let dy = gy * dispScale;
        const energy = clamp(Math.abs(h) * 1.6, 0, 1);

        // Iris drift: the pupil-centre dots of each eye slide toward the gaze.
        if (eyeBoxes) {
          for (const box of eyeBoxes) {
            const ex = x - box.cx, ey = y - box.cy;
            const d2 = ex * ex + ey * ey;
            const irisR2 = box.w * box.w * 0.4;
            if (d2 < irisR2) {
              const fall = 1 - d2 / irisR2;
              dx += this.look.x * gazeR * fall;
              dy += this.look.y * gazeR * fall;
              bright = Math.min(1, bright + 0.32 * fall);
            }
          }
        }

        this.dyn[di] = bright;
        this.dyn[di + 1] = dx;
        this.dyn[di + 2] = dy;
        this.dyn[di + 3] = energy;
      }
    }

    this.renderer.draw(this.dyn, { squash });

    const active = this.sim.energy() > 0.002 || shimmer !== 0 || this.blinkPhase >= 0 || this.points;
    return active;
  }
}
