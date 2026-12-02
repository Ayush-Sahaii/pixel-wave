/**
 * PIXEL ME — quantisation & dithering.
 * none: straight nearest colour · bayer: ordered 4×4 · floyd: error diffusion.
 */

import { nearestIndex } from './palette.js';

const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function quantize(pixels, width, height, palette, mode = 'none') {
  const count = width * height;
  const indices = new Uint8Array(count);
  if (!palette.length) return indices;

  if (mode === 'bayer') {
    const spread = 30;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const threshold = (BAYER4[(y & 3) * 4 + (x & 3)] / 16 - 0.5) * spread;
        const p = [
          clamp255(pixels[i * 3] + threshold),
          clamp255(pixels[i * 3 + 1] + threshold),
          clamp255(pixels[i * 3 + 2] + threshold),
        ];
        indices[i] = nearestIndex(p, palette);
      }
    }
    return indices;
  }

  if (mode === 'floyd') {
    const work = new Float32Array(pixels);
    for (let y = 0; y < height; y++) {
      const leftToRight = (y & 1) === 0;
      for (let n = 0; n < width; n++) {
        const x = leftToRight ? n : width - 1 - n;
        const i = y * width + x;
        const old = [work[i * 3], work[i * 3 + 1], work[i * 3 + 2]];
        const idx = nearestIndex(old, palette);
        indices[i] = idx;
        const chosen = palette[idx];
        const er = old[0] - chosen[0];
        const eg = old[1] - chosen[1];
        const eb = old[2] - chosen[2];
        const push = (nx, ny, f) => {
          if (nx < 0 || nx >= width || ny >= height) return;
          const j = (ny * width + nx) * 3;
          work[j] += er * f; work[j + 1] += eg * f; work[j + 2] += eb * f;
        };
        const dir = leftToRight ? 1 : -1;
        push(x + dir, y, 7 / 16);
        push(x - dir, y + 1, 3 / 16);
        push(x, y + 1, 5 / 16);
        push(x + dir, y + 1, 1 / 16);
      }
    }
    return indices;
  }

  for (let i = 0; i < count; i++) {
    indices[i] = nearestIndex([pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]], palette);
  }
  return indices;
}