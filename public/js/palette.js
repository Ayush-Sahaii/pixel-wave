/**
 * PIXEL ME — colour utilities.
 * The live renderer uses near-true colour; this module exists for GIF
 * export (median-cut to 256) and adaptive palette work.
 */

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

/** Adaptive palette straight from RGBA/ RGB pixel data (Float32 or Uint8). */
export function extractPalette(pixels, maxColors) {
  const raw = medianCut(pixels, maxColors);
  if (raw.length < 2) return raw.map((c) => c.map((v) => Math.round(v)));
  return refinePalette(pixels, raw, 2);
}
