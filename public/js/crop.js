/**
 * PIXEL ME — smart square crop.
 * Uses the Shape Detection API's FaceDetector where it exists, otherwise a
 * tiny edge-energy saliency pass with a gentle centre bias.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function faceCrop(source, width, height) {
  if (typeof window === 'undefined' || !('FaceDetector' in window)) return null;
  try {
    const detector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
    const faces = await detector.detect(source);
    if (!faces || !faces.length) return null;
    const box = faces[0].boundingBox;
    const minDim = Math.min(width, height);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2 - box.height * 0.08;
    const side = clamp(Math.max(box.width, box.height) * 2.1, minDim * 0.5, minDim);
    return squareAround(cx, cy, side, width, height);
  } catch {
    return null;
  }
}

function squareAround(cx, cy, side, width, height) {
  const size = Math.min(side, width, height);
  const sx = clamp(cx - size / 2, 0, width - size);
  const sy = clamp(cy - size / 2, 0, height - size);
  return { sx, sy, size };
}

/** Edge-energy centroid on a postage-stamp version of the image. */
function saliencyCrop(source, width, height) {
  const S = 56;
  const canvas = makeCanvas(S, S);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, S, S);
  let data;
  try {
    data = ctx.getImageData(0, 0, S, S).data;
  } catch {
    return squareAround(width / 2, height / 2, Math.min(width, height), width, height);
  }

  const lum = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    lum[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114;
  }

  let sum = 0, wx = 0, wy = 0;
  for (let y = 1; y < S - 1; y++) {
    for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      const gx = lum[i + 1] - lum[i - 1];
      const gy = lum[i + S] - lum[i - S];
      let e = Math.sqrt(gx * gx + gy * gy) + 1.5;
      // Gentle centre prior: edges near the middle win ties.
      const dx = (x / S - 0.5) * 2;
      const dy = (y / S - 0.5) * 2;
      e *= 1 - 0.35 * Math.min(1, dx * dx + dy * dy);
      sum += e; wx += e * x; wy += e * y;
    }
  }

  const minDim = Math.min(width, height);
  if (sum <= 0) return squareAround(width / 2, height / 2, minDim, width, height);

  const cx = (wx / sum / S) * width;
  const cy = (wy / sum / S) * height;
  // Blend the saliency centroid toward the geometric centre for safety.
  const bx = cx * 0.72 + width * 0.5 * 0.28;
  const by = cy * 0.72 + height * 0.5 * 0.28;
  return squareAround(bx, by, minDim, width, height);
}

export async function smartCrop(source, width, height) {
  const face = await faceCrop(source, width, height);
  if (face) return face;
  return saliencyCrop(source, width, height);
}

export { makeCanvas, squareAround };