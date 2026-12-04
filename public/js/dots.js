/**
 * PIXEL ME — dot-matrix / halftone renderer (Living Portrait mode).
 *
 * The photo is rebuilt as a grid of round dots whose radius tracks local
 * luminance — the classic LED / screen-door look. Each dot is tinted with
 * the (mode-adjusted) source colour. A damped height-field displaces,
 * enlarges and brightens dots as ripples pass, so the surface stays alive.
 *
 * Rendering is Canvas 2D with a pre-baked radial sprite per brightness
 * bucket; dots are stamped via drawImage so a full field stays cheap.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const DOT_MOODS = {
  calm:    { damping: 0.986, speed: 0.20, inject: 0.5, radius: 3.4, displace: 0.55, spec: 0.55, auto: 5600, breath: 0.05, breathRate: 0.0011 },
  classic: { damping: 0.976, speed: 0.27, inject: 0.85, radius: 2.7, displace: 0.8, spec: 0.75, auto: 4300, breath: 0.07, breathRate: 0.0014 },
  wild:    { damping: 0.962, speed: 0.33, inject: 1.2, radius: 2.2, displace: 1.1, spec: 1.0, auto: 3100, breath: 0.1, breathRate: 0.0018 },
};

/* Pre-bake a soft-edged white dot sprite once; tint per draw via fillStyle
 * is not possible with drawImage, so we bake a small palette of luminance
 * steps and tint by drawing through an offscreen per colour — too slow.
 * Instead we draw arcs directly but batch by nothing; dot counts (<= ~25k)
 * with simple arc fills are fine at 60fps on a mid phone. */
export class DotRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.n = 0;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
  }

  setCells(field) {
    this.cols = field.cols;
    this.rows = field.rows;
    this.n = field.cols * field.rows;
    this.color = field.color;   // Uint8Array(3n) 0-255
    this.lum = field.slot;      // Uint8Array(n) 0-31  (reused as luminance bucket)
    this.edgeMag = field.edgeMag;
  }

  resize(cssWidth, cssHeight, dpr) {
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.dpr = dpr;
    this.width = Math.max(1, Math.round(cssWidth * dpr));
    this.height = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== this.width) this.canvas.width = this.width;
    if (this.canvas.height !== this.height) this.canvas.height = this.height;
    if (this.n) {
      this.cell = Math.min(cssWidth / this.cols, cssHeight / this.rows) * dpr;
      this.offsetX = (this.width - this.cell * this.cols) / 2;
      this.offsetY = (this.height - this.cell * this.rows) / 2;
    }
    this.ctx.imageSmoothingEnabled = true;
  }

  /**
   * Draw one frame. `dyn` is a Float32Array(n*4): brightness, dx, dy, energy.
   * `squash` is an optional blink region in CELL coords {cx,cy,w,h,amount}.
   */
  draw(dyn, opts = {}) {
    const ctx = this.ctx;
    const { cols, rows, cell } = this;
    const ox = this.offsetX, oy = this.offsetY;
    const squash = opts.squash || null;
    ctx.fillStyle = '#07070d';
    ctx.fillRect(0, 0, this.width, this.height);

    const maxR = cell * 0.62;
    for (let y = 0; y < rows; y++) {
      const rowBase = oy + y * cell + cell / 2;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const di = i * 4;
        const b = dyn ? dyn[di] : this.lum[i] / 31;
        if (b < 0.035) continue;
        let r = maxR * Math.sqrt(b) * (0.5 + 0.5 * b);
        if (r < 0.4) continue;
        let cx = ox + x * cell + cell / 2 + (dyn ? dyn[di + 1] : 0);
        let cy = rowBase + (dyn ? dyn[di + 2] : 0);
        let ry = r;
        let rx = r;
        if (squash && Math.abs(x - squash.cx) <= squash.w && Math.abs(y - squash.cy) <= squash.h) {
          ry = Math.max(0.4, r * (1 - squash.amount));
        }
        const c = i * 3;
        const boost = dyn ? clamp(dyn[di + 3], 0, 1) * 0.6 : 0;
        const rr = clamp(this.color[c] * (1 + boost), 0, 255);
        const gg = clamp(this.color[c + 1] * (1 + boost), 0, 255);
        const bb = clamp(this.color[c + 2] * (1 + boost), 0, 255);
        ctx.fillStyle = `rgb(${rr | 0},${gg | 0},${bb | 0})`;
        ctx.globalAlpha = 0.35 + 0.65 * b;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, 6.2832);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
}
