/**
 * PIXEL ME — decode + crop helpers for the glyph engine.
 * EXIF-correct decode, FaceDetector smart crop with a saliency fallback.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function friendlyError(file) {
  const name = (file && file.name) || '';
  const type = (file && file.type) || '';
  if (/hei[cf]/i.test(type) || /\.hei[cf]$/i.test(name)) {
    return 'That looks like an iPhone HEIC photo. Most browsers can’t decode those — export it as JPEG or PNG and drop it in again.';
  }
  return 'We couldn’t read that image. It may be corrupt or in a format this browser doesn’t support. Try a JPEG, PNG or WebP.';
}

/** Decode a File/Blob with EXIF orientation applied where the browser can. */
export async function decodeImage(file) {
  if (!file) throw new Error('No file chosen.');
  const type = (file.type || '').toLowerCase();
  if (type && !type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(file.name || '')) {
    throw new Error(friendlyError(file));
  }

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
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(friendlyError(file));
  }
}

export function squareAround(cx, cy, side, width, height) {
  const size = Math.min(side, width, height);
  const sx = clamp(cx - size / 2, 0, width - size);
  const sy = clamp(cy - size / 2, 0, height - size);
  return { sx, sy, size };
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
    const cy = box.y + box.height / 2 - box.height * 0.06;
    const side = clamp(Math.max(box.width, box.height) * 2.05, minDim * 0.55, minDim);
    const crop = squareAround(cx, cy, side, width, height);
    crop.face = { x: box.x, y: box.y, width: box.width, height: box.height };
    return crop;
  } catch {
    return null;
  }
}

/** Edge-energy centroid on a postage-stamp version, biased to centre. */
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
  return squareAround(cx * 0.72 + width * 0.5 * 0.28, cy * 0.72 + height * 0.5 * 0.28, minDim, width, height);
}

export async function smartCrop(source, width, height) {
  const face = await faceCrop(source, width, height);
  if (face) return face;
  return saliencyCrop(source, width, height);
}
