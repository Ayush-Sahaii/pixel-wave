/**
 * PIXEL ME — image engine.
 * Decode → smart crop → area-average downscale → palette → dither → grid.
 */

import { smartCrop, makeCanvas } from './crop.js';
import { PRESETS, extractPalette, colorDistance } from './palette.js';
import { quantize } from './dither.js';

export const BG = [10, 10, 18];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function friendlyError(file) {
  const name = (file && file.name) || '';
  const type = (file && file.type) || '';
  if (/hei[cf]/i.test(type) || /\.hei[cf]$/i.test(name)) {
    return 'That looks like an iPhone HEIC photo. Most browsers can’t decode those — export it as JPEG or PNG and drop it in again.';
  }
  return 'We couldn’t read that image. It may be corrupt or in a format this browser doesn’t support. Try a JPEG, PNG or WebP.';
}

export async function decodeImage(file) {
  if (!file) throw new Error('No file chosen.');
  const type = (file.type || '').toLowerCase();
  if (type && !type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(file.name || '')) {
    throw new Error(friendlyError(file));
  }

  // createImageBitmap applies EXIF orientation with imageOrientation: from-image.
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close && bitmap.close() };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close && bitmap.close() };
      } catch { /* fall through to <img> */ }
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(friendlyError(file));
  }
}

/** Proper box-filter area average from the (already cropped) source. */
function areaAverage(source, crop, target) {
  const factor = clamp(Math.floor(1024 / target), 2, 8);
  const iw = target * factor;
  const ih = target * factor;
  const canvas = makeCanvas(iw, ih);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = `rgb(${BG[0]},${BG[1]},${BG[2]})`;
  ctx.fillRect(0, 0, iw, ih);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, crop.sx, crop.sy, crop.size, crop.size, 0, 0, iw, ih);

  const { data } = ctx.getImageData(0, 0, iw, ih);
  const out = new Float32Array(target * target * 3);
  const block = factor * factor;
  for (let y = 0; y < target; y++) {
    for (let x = 0; x < target; x++) {
      let r = 0, g = 0, b = 0;
      for (let by = 0; by < factor; by++) {
        let row = ((y * factor + by) * iw + x * factor) * 4;
        for (let bx = 0; bx < factor; bx++) {
          r += data[row]; g += data[row + 1]; b += data[row + 2];
          row += 4;
        }
      }
      const o = (y * target + x) * 3;
      out[o] = r / block; out[o + 1] = g / block; out[o + 2] = b / block;
    }
  }
  return out;
}

function applyPunch(pixels, amount = 1) {
  const contrast = 1.07 * amount + (1 - amount);
  const saturation = 1.16 * amount + (1 - amount);
  for (let i = 0; i < pixels.length; i += 3) {
    let r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    r = (r - 128) * contrast + 128;
    g = (g - 128) * contrast + 128;
    b = (b - 128) * contrast + 128;
    const l = r * 0.299 + g * 0.587 + b * 0.114;
    pixels[i] = clamp(l + (r - l) * saturation, 0, 255);
    pixels[i + 1] = clamp(l + (g - l) * saturation, 0, 255);
    pixels[i + 2] = clamp(l + (b - l) * saturation, 0, 255);
  }
  return pixels;
}

function computeEdges(indices, palette, cols, rows) {
  const mask = new Uint8Array(cols * rows);
  const threshold = 60 * 60;
  const dist = (a, b) => colorDistance(palette[a], palette[b]);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) { mask[i] = 1; continue; }
      const c = indices[i];
      if (
        dist(c, indices[i - 1]) > threshold || dist(c, indices[i + 1]) > threshold ||
        dist(c, indices[i - cols]) > threshold || dist(c, indices[i + cols]) > threshold
      ) mask[i] = 1;
    }
  }
  return mask;
}

export const DEFAULT_SETTINGS = {
  grid: 64,
  colors: 16,
  palette: 'original',
  dither: 'none',
  outline: false,
  boost: true,
  wave: 'classic',
};

/**
 * Turn a decoded source into a pixel grid.
 * @param {object} decoded {source,width,height}
 * @param {object} crop    {sx,sy,size} — cached per image by the caller
 * @param {object} settings
 */
export async function processImage(decoded, crop, settings) {
  const target = clamp(Math.round(settings.grid), 16, 192);
  let pixels = areaAverage(decoded.source, crop, target);
  if (settings.boost) pixels = applyPunch(pixels, 1);

  let palette;
  if (settings.palette === 'original' || !PRESETS[settings.palette]) {
    palette = extractPalette(pixels, clamp(settings.colors, 2, 32));
  } else {
    palette = PRESETS[settings.palette].colors.map((c) => c.slice());
  }
  if (palette.length < 2) palette = [BG.slice(), [240, 238, 247]];

  const indices = quantize(pixels, target, target, palette, settings.dither);
  const edgeMask = settings.outline ? computeEdges(indices, palette, target, target) : null;

  return {
    cols: target,
    rows: target,
    palette,
    indices,
    edgeMask,
    settings: { ...settings },
  };
}

/* ── Procedural demo scene ──────────────────────────────────────────────
 * A violet-hour coastline: dithered sky, a scanlined sun, two mountain
 * ridges and a shimmering reflection. Generated at 96×96, then pushed
 * through the same quantiser so it feels like a real upload.
 */
export function makeDemoScene() {
  const S = 96;
  const px = new Float32Array(S * S * 3);
  const lerp = (a, b, t) => a + (b - a) * t;
  const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  const horizon = 0.70;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      let col;

      if (v < horizon) {
        // Sky: deep indigo → violet → hot pink at the horizon.
        const t = v / horizon;
        col = t < 0.55
          ? mix([9, 7, 28], [62, 24, 96], t / 0.55)
          : mix([62, 24, 96], [244, 92, 132], (t - 0.55) / 0.45);

        // Stars, only high in the sky.
        if (v < 0.42 && rand() > 0.992) col = [214, 238, 255];

        // The sun, with horizontal cut-outs near its lower half.
        const dx = (u - 0.68) * S;
        const dy = (v - 0.37) * S;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 13.5) {
          const cut = v > 0.37 && (Math.floor(v * S) % 4 === 0);
          col = cut ? col : mix([255, 214, 138], [255, 104, 138], clamp((v - 0.2) / 0.35, 0, 1));
        }

        // Far ridge.
        const ridge = 0.56 + 0.05 * Math.sin(u * 9.4) + 0.035 * Math.sin(u * 21.7 + 1.3);
        if (v > ridge) col = mix([36, 18, 66], [22, 12, 48], clamp((v - ridge) / 0.18, 0, 1));

        // Near ridge.
        const ridge2 = 0.63 + 0.045 * Math.sin(u * 6.1 + 2.2) + 0.03 * Math.sin(u * 15.3);
        if (v > ridge2) col = [12, 10, 30];
      } else {
        // Water: dark glass with a broken column of reflected sun.
        const t = (v - horizon) / (1 - horizon);
        col = mix([30, 16, 54], [6, 10, 24], t);
        const colWidth = 0.038 + t * 0.085;
        if (Math.abs(u - 0.68) < colWidth && rand() > 0.58 - t * 0.22) {
          col = mix([255, 116, 138], [72, 42, 100], t * 0.9);
        }
        if (rand() > 0.986) col = mix(col, [34, 211, 238], 0.45);
      }

      // Gentle ordered texture so flat areas still feel like pixels.
      const bayer = ((x & 3) + (y & 3) * 4) / 16 - 0.5;
      const o = (y * S + x) * 3;
      px[o] = clamp(col[0] + bayer * 5, 0, 255);
      px[o + 1] = clamp(col[1] + bayer * 5, 0, 255);
      px[o + 2] = clamp(col[2] + bayer * 5, 0, 255);
    }
  }

  const palette = extractPalette(px, 26);
  const indices = quantize(px, S, S, palette, 'none');
  return { cols: S, rows: S, palette, indices, edgeMask: null, settings: null, demo: true };
}

/** Turn a result back into a drawable source (demo re-processing, gallery). */
export function resultToSource(result, scale = 4) {
  const low = makeCanvas(result.cols, result.rows);
  const lctx = low.getContext('2d');
  const img = lctx.createImageData(result.cols, result.rows);
  for (let i = 0; i < result.indices.length; i++) {
    const c = result.palette[result.indices[i]];
    img.data[i * 4] = c[0];
    img.data[i * 4 + 1] = c[1];
    img.data[i * 4 + 2] = c[2];
    img.data[i * 4 + 3] = 255;
  }
  lctx.putImageData(img, 0, 0);

  const out = makeCanvas(result.cols * scale, result.rows * scale);
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(low, 0, 0, out.width, out.height);
  return { source: out, width: out.width, height: out.height, close: () => {} };
}

/** Crisp still image: nearest-neighbour upscale of the index grid. */
export async function renderPNG(result, size) {
  const low = makeCanvas(result.cols, result.rows);
  const lctx = low.getContext('2d');
  const img = lctx.createImageData(result.cols, result.rows);
  for (let i = 0; i < result.indices.length; i++) {
    const c = result.palette[result.indices[i]];
    img.data[i * 4] = c[0];
    img.data[i * 4 + 1] = c[1];
    img.data[i * 4 + 2] = c[2];
    img.data[i * 4 + 3] = 255;
  }
  lctx.putImageData(img, 0, 0);

  const out = makeCanvas(size, size);
  const octx = out.getContext('2d');
  octx.imageSmoothingEnabled = false;
  octx.drawImage(low, 0, 0, size, size);

  if (out.convertToBlob) return out.convertToBlob({ type: 'image/png' });
  return new Promise((resolve) => out.toBlob(resolve, 'image/png'));
}