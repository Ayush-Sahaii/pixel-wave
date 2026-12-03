/**
 * PIXEL ME — the wave field.
 * A damped 2D height-field simulation. Pointer input injects Gaussian drops;
 * the mosaic composer reads height + gradient to displace, brighten and
 * swap glyphs.
 */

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
