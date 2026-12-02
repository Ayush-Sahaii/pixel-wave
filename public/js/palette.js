/**
 * PIXEL ME — colour science.
 * Median-cut extraction, a k-means polish, fixed preset palettes and
 * fast nearest-colour mapping. Everything works on flat Float32 RGB.
 */

export const PRESETS = {
  gameboy: {
    label: 'Gameboy',
    colors: [[15, 56, 15], [48, 98, 48], [139, 172, 15], [155, 188, 15]],
  },
  pico8: {
    label: 'PICO-8',
    colors: [
      [0, 0, 0], [29, 43, 83], [126, 37, 83], [0, 135, 81],
      [171, 82, 54], [95, 87, 79], [194, 195, 199], [255, 241, 232],
      [255, 0, 77], [255, 163, 0], [255, 236, 39], [0, 228, 54],
      [41, 173, 255], [131, 118, 156], [255, 119, 168], [255, 204, 170],
    ],
  },
  sunset: {
    label: 'Sunset',
    colors: [
      [13, 2, 33], [43, 15, 84], [74, 25, 110], [112, 35, 110],
      [158, 47, 105], [209, 65, 100], [239, 93, 108], [247, 129, 96],
      [249, 168, 91], [255, 209, 102], [255, 232, 163], [45, 226, 230],
    ],
  },
  neon: {
    label: 'Neon',
    colors: [
      [6, 6, 18], [16, 12, 44], [36, 18, 78], [70, 28, 126],
      [124, 58, 237], [167, 139, 250], [34, 211, 238], [103, 232, 249],
      [255, 77, 141], [255, 143, 178], [244, 114, 182], [240, 240, 255],
    ],
  },
  mono: {
    label: 'Mono',
    colors: [
      [12, 12, 20], [30, 30, 42], [52, 51, 66], [80, 78, 96],
      [114, 111, 132], [152, 149, 170], [196, 193, 212], [240, 238, 247],
    ],
  },
};

/** Weighted RGB distance — cheap, and kinder to skin tones than raw RGB. */
export function colorDistance(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
}

export function nearestIndex(color, palette) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const d = colorDistance(color, palette[i]);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

function channelRange(pixels, indices, channel) {
  let min = 255;
  let max = 0;
  for (let n = 0; n < indices.length; n++) {
    const v = pixels[indices[n] * 3 + channel];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return max - min;
}

function averageColor(pixels, indices) {
  let r = 0, g = 0, b = 0;
  for (let n = 0; n < indices.length; n++) {
    const i = indices[n] * 3;
    r += pixels[i]; g += pixels[i + 1]; b += pixels[i + 2];
  }
  const len = Math.max(1, indices.length);
  return [r / len, g / len, b / len];
}

/** Classic median-cut: repeatedly split the box with the widest channel. */
export function medianCut(pixels, maxColors) {
  const count = pixels.length / 3;
  if (count === 0) return [[12, 12, 20]];
  let indices = new Array(count);
  for (let i = 0; i < count; i++) indices[i] = i;

  let boxes = [indices];
  while (boxes.length < maxColors) {
    let bestBox = -1;
    let bestScore = -1;
    let bestChannel = 0;
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b];
      if (box.length < 2) continue;
      for (let c = 0; c < 3; c++) {
        const range = channelRange(pixels, box, c);
        const score = range * Math.sqrt(box.length);
        if (score > bestScore) { bestScore = score; bestBox = b; bestChannel = c; }
      }
    }
    if (bestBox < 0 || bestScore <= 0) break;

    const box = boxes[bestBox];
    const ch = bestChannel;
    box.sort((a, b) => pixels[a * 3 + ch] - pixels[b * 3 + ch]);
    const mid = box.length >> 1;
    boxes.splice(bestBox, 1, box.slice(0, mid), box.slice(mid));
  }

  return boxes.map((box) => averageColor(pixels, box));
}

/** Two Lloyd iterations smooth out median-cut's occasionally muddy boxes. */
export function refinePalette(pixels, palette, iterations = 2) {
  const count = pixels.length / 3;
  let centers = palette.map((c) => c.slice());
  const assignments = new Uint16Array(count);

  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < count; i++) {
      const p = [pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]];
      assignments[i] = nearestIndex(p, centers);
    }
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < count; i++) {
      const s = sums[assignments[i]];
      s[0] += pixels[i * 3]; s[1] += pixels[i * 3 + 1]; s[2] += pixels[i * 3 + 2]; s[3]++;
    }
    centers = centers.map((c, i) => (sums[i][3] ? [sums[i][0] / sums[i][3], sums[i][1] / sums[i][3], sums[i][2] / sums[i][3]] : c));
  }
  return centers.map((c) => [Math.round(c[0]), Math.round(c[1]), Math.round(c[2])]);
}

/** Adaptive palette straight from the image. */
export function extractPalette(pixels, maxColors) {
  const raw = medianCut(pixels, maxColors);
  const unique = raw.length;
  if (unique < 2) return raw.map((c) => c.map((v) => Math.round(v)));
  return refinePalette(pixels, raw, 2);
}

/** Build a shade-expanded palette used by the wave renderer and GIF export.
 *  Every base colour gets `levels` brightness steps, plus a background slot.
 *  Keeps the total at or below 256 entries. */
export function buildShadePalette(basePalette, background = [8, 8, 15]) {
  const baseCount = Math.max(1, basePalette.length);
  const levels = Math.max(6, Math.min(24, Math.floor(250 / baseCount)));
  const colors = [];
  for (let i = 0; i < baseCount; i++) {
    const [r, g, b] = basePalette[i];
    for (let l = 0; l < levels; l++) {
      // Level `mid` is the untouched colour; below darkens, above lights.
      const mid = (levels - 1) / 2;
      const t = (l - mid) / mid;
      const factor = t < 0 ? 1 + t * 0.62 : 1 + t * 0.42;
      colors.push([
        Math.max(0, Math.min(255, Math.round(r * factor))),
        Math.max(0, Math.min(255, Math.round(g * factor))),
        Math.max(0, Math.min(255, Math.round(b * factor))),
      ]);
    }
  }
  const bgIndex = colors.length;
  colors.push(background.slice());
  return { colors, levels, bgIndex, baseCount };
}