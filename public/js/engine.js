/**
 * PIXEL ME — image engine v2.
 * Full-resolution sampling → gamma luminance → auto-levels → CLAHE-style
 * local contrast → unsharp mask → Sobel edges → per-cell glyph + tint.
 */

import { smartCrop, makeCanvas } from './crop.js';

export const BG = [10, 10, 18];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const DEFAULT_SETTINGS = {
  cellSize: 6.5,      // CSS px per glyph cell
  contrast: 1.18,
  sharpness: 0.5,
  ripple: 1.0,
  glyphSet: 'classic',
  colorMode: 'true',  // true | duotone | green | amber
  invert: false,
};

/* ── Color modes ─────────────────────────────────────────────────────────── */

const MODES = {
  duotone: { a: [18, 14, 44], b: [240, 180, 255] },
  green:   { a: [2, 18, 6],  b: [105, 255, 150] },
  amber:   { a: [26, 14, 2], b: [255, 196, 90] },
};

/** Apply the colour mode to one RGBA pixel in place. */
export function tintPixel(data, i, mode) {
  if (mode === 'true') return;
  const l = (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722) / 255;
  const m = MODES[mode] || null;
  if (m) {
    data[i] = m.a[0] + (m.b[0] - m.a[0]) * l;
    data[i + 1] = m.a[1] + (m.b[1] - m.a[1]) * l;
    data[i + 2] = m.a[2] + (m.b[2] - m.a[2]) * l;
  }
}

/* ── Sampling ──────────────────────────────────────────────────────────────
 * One high-quality draw from the cropped full-res source into a cells×cells
 * canvas (bilinear/area averaging by the browser), then typed-array work. */

function sampleRegion(source, crop, cols, rows) {
  const canvas = makeCanvas(cols, rows);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, crop.sx, crop.sy, crop.size, crop.size, 0, 0, cols, rows);
  return ctx.getImageData(0, 0, cols, rows);
}

/* ── Tone pipeline (all on float luminance, 0..255) ──────────────────────── */

function toLuminance(data, count) {
  const lum = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    // sRGB-encode the linear mix for perceptual brightness.
    const lr = (data[o] / 255) ** 2.2, lg = (data[o + 1] / 255) ** 2.2, lb = (data[o + 2] / 255) ** 2.2;
    lum[i] = Math.pow(0.2126 * lr + 0.7152 * lg + 0.0722 * lb, 1 / 2.2) * 255;
  }
  return lum;
}

/** Stretch to the 1st–99th percentile so washed-out scans still punch. */
function autoLevels(lum) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) hist[lum[i] | 0]++;
  const loCount = lum.length * 0.01, hiCount = lum.length * 0.99;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++) { acc += hist[lo]; if (acc >= loCount) break; }
  acc = 0;
  for (; hi > 0; hi--) { acc += hist[hi]; if (acc >= lum.length - hiCount) break; }
  const range = Math.max(24, hi - lo);
  for (let i = 0; i < lum.length; i++) lum[i] = clamp(((lum[i] - lo) / range) * 255, 0, 255);
}

function boxBlur(src, cols, rows, radius) {
  const out = new Float32Array(src.length);
  const tmp = new Float32Array(src.length);
  const win = radius * 2 + 1;
  for (let y = 0; y < rows; y++) { // horizontal
    let sum = 0;
    const row = y * cols;
    for (let x = -radius; x <= radius; x++) sum += src[row + clamp(x, 0, cols - 1)];
    for (let x = 0; x < cols; x++) {
      tmp[row + x] = sum / win;
      sum += src[row + clamp(x + radius + 1, 0, cols - 1)] - src[row + clamp(x - radius, 0, cols - 1)];
    }
  }
  for (let x = 0; x < cols; x++) { // vertical
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += tmp[clamp(y, 0, rows - 1) * cols + x];
    for (let y = 0; y < rows; y++) {
      out[y * cols + x] = sum / win;
      sum += tmp[clamp(y + radius + 1, 0, rows - 1) * cols + x] - tmp[clamp(y - radius, 0, rows - 1) * cols + x];
    }
  }
  return out;
}

/** CLAHE-like local contrast: pull each pixel away from its neighbourhood
 *  mean, strength fading where the region is already loud. */
function localContrast(lum, cols, rows, strength) {
  if (strength <= 0.01) return lum;
  const radius = Math.max(3, Math.round(cols / 24));
  const mean = boxBlur(lum, cols, rows, radius);
  const out = new Float32Array(lum.length);
  for (let i = 0; i < lum.length; i++) {
    const d = lum[i] - mean[i];
    out[i] = clamp(lum[i] + d * strength, 0, 255);
  }
  return out;
}

/** Unsharp mask so eyes, edges and small text stay crisp after averaging. */
function unsharp(lum, cols, rows, amount) {
  if (amount <= 0.01) return lum;
  const blurred = boxBlur(lum, cols, rows, 1);
  const out = new Float32Array(lum.length);
  for (let i = 0; i < lum.length; i++) {
    out[i] = clamp(lum[i] + (lum[i] - blurred[i]) * amount * 1.6, 0, 255);
  }
  return out;
}

/** Sobel gradient: magnitude (0..1) and dominant direction per cell. */
function sobel(lum, cols, rows) {
  const mag = new Float32Array(cols * rows);
  const dir = new Uint8Array(cols * rows); // 0 v, 1 h, 2 \, 3 /
  let maxG = 1;
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      const gx = -lum[i - cols - 1] - 2 * lum[i - 1] - lum[i + cols - 1] + lum[i - cols + 1] + 2 * lum[i + 1] + lum[i + cols + 1];
      const gy = -lum[i - cols - 1] - 2 * lum[i - cols] - lum[i - cols + 1] + lum[i + cols - 1] + 2 * lum[i + cols] + lum[i + cols + 1];
      const g = Math.sqrt(gx * gx + gy * gy);
      mag[i] = g;
      if (g > maxG) maxG = g;
      if (g > 40) {
        const angle = Math.atan2(gy, gx) * 180 / Math.PI; // gradient dir; edge is perpendicular
        const edge = (angle + 270) % 180; // edge tangent 0..180
        dir[i] = edge < 22.5 || edge >= 157.5 ? 1 : edge < 67.5 ? 2 : edge < 112.5 ? 0 : 3;
      }
    }
  }
  const inv = 1 / maxG;
  for (let i = 0; i < mag.length; i++) mag[i] *= inv;
  return { mag, dir };
}

/* ── Analysis ────────────────────────────────────────────────────────────── */

const DIR_NAMES = ['v', 'h', 'd', 's'];

/**
 * Turn a decoded image into a cell field.
 * @returns {object} { cols, rows, color:Uint8Array(3n), slot:Uint8Array(n),
 *                     edgeDir:Int8Array(n), edgeMag:Float32Array(n) }
 */
export function analyze(decoded, crop, cols, rows, settings) {
  const img = sampleRegion(decoded.source, crop, cols, rows);
  const data = img.data;
  const count = cols * rows;

  // Mild 5-bit reduction on colour so near-duplicates collapse a touch.
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (data[i] & 0xf8) | 4;
    data[i + 1] = (data[i + 1] & 0xf8) | 4;
    data[i + 2] = (data[i + 2] & 0xf8) | 4;
  }

  let lum = toLuminance(data, count);
  autoLevels(lum);
  lum = localContrast(lum, cols, rows, settings.contrast - 1 + 0.35);
  lum = unsharp(lum, cols, rows, settings.sharpness);

  const { mag, dir } = sobel(lum, cols, rows);

  const color = new Uint8Array(count * 3);
  const slot = new Uint8Array(count);
  const edgeDir = new Int8Array(count);
  const edgeMag = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const t = i * 3;
    tintPixel(data, o, settings.colorMode);
    // Composite onto the page ink for transparent sources.
    const a = data[o + 3] / 255;
    color[t] = Math.round(data[o] * a + BG[0] * (1 - a));
    color[t + 1] = Math.round(data[o + 1] * a + BG[1] * (1 - a));
    color[t + 2] = Math.round(data[o + 2] * a + BG[2] * (1 - a));
    let l = lum[i] / 255;
    if (settings.invert) l = 1 - Math.pow(1 - l, 1.6); // darker ink, glyphs glow
    slot[i] = clamp(Math.round(l * 31), 0, 31);
    edgeDir[i] = mag[i] > 0.18 ? dir[i] : -1;
    edgeMag[i] = mag[i];
  }

  return { cols, rows, color, slot, edgeDir, edgeMag, dirNames: DIR_NAMES, settings: { ...settings } };
}

/* ── Grid sizing ─────────────────────────────────────────────────────────── */

/** Choose cols×rows from the viewport so cells sit near the requested CSS px. */
export function gridFor(cssWidth, cssHeight, cellCss) {
  const cols = clamp(Math.round(cssWidth / cellCss), 40, 380);
  const rows = clamp(Math.round(cssHeight / cellCss), 40, 380);
  return { cols, rows, cell: Math.min(cssWidth / cols, cssHeight / rows) };
}

/**
 * A luminance-focused field for the dot-matrix renderer: grayscale/duotone
 * tone pipeline, then a per-mode tint. Dot brightness is driven purely by
 * luminance so the halftone reads like an LED panel regardless of colour.
 * Reuses the same sample/tone stages as `analyze`.
 */
export function analyzeLuma(decoded, crop, cols, rows, settings, dotTone) {
  const img = sampleRegion(decoded.source, crop, cols, rows);
  const data = img.data;
  const count = cols * rows;

  let lum = toLuminance(data, count);
  autoLevels(lum);
  lum = localContrast(lum, cols, rows, settings.contrast - 1 + 0.45);
  lum = unsharp(lum, cols, rows, settings.sharpness);

  const { mag, dir } = sobel(lum, cols, rows);

  const tone = dotTone || DOT_TONE_DEFAULT;
  const color = new Uint8Array(count * 3);
  const slot = new Uint8Array(count);
  const edgeDir = new Int8Array(count);
  const edgeMag = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const a = data[i * 4 + 3] / 255;
    let l = (lum[i] / 255) * a; // transparent = dark
    slot[i] = clamp(Math.round(l * 31), 0, 31);
    const t = i * 3;
    color[t] = Math.round(tone.a[0] + (tone.b[0] - tone.a[0]) * l);
    color[t + 1] = Math.round(tone.a[1] + (tone.b[1] - tone.a[1]) * l);
    color[t + 2] = Math.round(tone.a[2] + (tone.b[2] - tone.a[2]) * l);
    edgeDir[i] = mag[i] > 0.18 ? dir[i] : -1;
    edgeMag[i] = mag[i];
  }

  return { cols, rows, color, slot, edgeDir, edgeMag, dirNames: DIR_NAMES, settings: { ...settings } };
}

/* Dot-matrix default tone (duotone near-white on ink). */
const DOT_TONE_DEFAULT = { a: [10, 8, 24], b: [238, 232, 255] };

/* ── Demo portrait ─────────────────────────────────────────────────────────
 * A procedural face-ish bust so the hero/demo has something alive before any
 * upload: head, shoulders, eyes, mouth, rim light — pure math, no assets. */

export function makeDemoPortrait() {
  const W = 420, H = 420;
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;

  let seed = 11;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const noise = new Float32Array(W * H);
  for (let i = 0; i < noise.length; i++) noise[i] = rand();

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = x / W, v = y / H;
      // Background: violet night with vignette.
      let r = 16 + 14 * (1 - v), g = 12 + 10 * (1 - v), b = 34 + 26 * (1 - v);
      const vg = Math.hypot(u - 0.5, v - 0.42) * 1.5;
      r *= 1 - vg * 0.5; g *= 1 - vg * 0.5; b *= 1 - vg * 0.35;

      // Shoulders.
      const sh = 0.78 + 0.1 * Math.cos((u - 0.5) * 3.4);
      if (v > sh && Math.abs(u - 0.5) < 0.34 + (v - sh) * 0.35) {
        const t = (v - sh) * 3;
        r = 26 + 12 * t; g = 22 + 10 * t; b = 52 + 22 * t;
      }

      // Neck.
      if (v > 0.62 && v < 0.86 && Math.abs(u - 0.5) < 0.09) { r = 168; g = 118; b = 96; }

      // Head (ellipse) with cheek shading.
      const hx = (u - 0.5) / 0.185, hy = (v - 0.42) / 0.26;
      const head = hx * hx + hy * hy;
      if (head < 1) {
        const light = clamp(1 - (hx * 0.55 + hy * 0.28), 0.25, 1.15);
        r = 196 * light; g = 138 * light; b = 112 * light;
        // Hairline on top.
        if (hy < -0.28 + hx * hx * 0.35) { r = 34; g = 22; b = 40; }
        // Brows.
        const browL = Math.hypot((u - 0.44) / 0.035, (v - 0.415) / 0.011);
        const browR = Math.hypot((u - 0.56) / 0.035, (v - 0.415) / 0.011);
        if (browL < 1 || browR < 1) { r = 30; g = 20; b = 30; }
        // Eyes: white + iris + glint.
        const eyeL = Math.hypot((u - 0.44) / 0.030, (v - 0.445) / 0.016);
        const eyeR = Math.hypot((u - 0.56) / 0.030, (v - 0.445) / 0.016);
        if (eyeL < 1 || eyeR < 1) {
          r = 226; g = 222; b = 230;
          const ex = eyeL < 1 ? (u - 0.44) / 0.013 : (u - 0.56) / 0.013;
          const ey = eyeL < 1 ? (v - 0.445) / 0.013 : (v - 0.445) / 0.013;
          if (ex * ex + ey * ey < 1) { r = 44; g = 64; b = 96; if (ex * ex + ey * ey < 0.28) { r = 8; g = 10; b = 16; } }
          if (Math.hypot(ex - 0.3, ey + 0.35) < 0.2) { r = 255; g = 255; b = 255; }
        }
        // Nose shadow.
        if (Math.hypot((u - 0.502) / 0.012, (v - 0.52) / 0.05) < 1) { r *= 0.82; g *= 0.8; b *= 0.8; }
        // Mouth.
        const mo = Math.hypot((u - 0.5) / 0.042, (v - 0.585) / 0.011);
        if (mo < 1) { r = 96 + mo * 60; g = 44; b = 66; }
        // Rim light on the right cheek.
        if (hx > 0.5 && head > 0.62) { r = Math.min(255, r + 90); g = Math.min(255, g + 46); b = Math.min(255, b + 60); }
      }

      // Gentle grain so flat zones hold glyph texture.
      const n = (noise[y * W + x] - 0.5) * 7;
      const o = (y * W + x) * 4;
      d[o] = clamp(r + n, 0, 255);
      d[o + 1] = clamp(g + n, 0, 255);
      d[o + 2] = clamp(b + n, 0, 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { source: canvas, width: W, height: H, close: () => {} };
}
