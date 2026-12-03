/**
 * PIXEL ME — GIF encoding worker.
 * Keeps LZW off the main thread so the wave never stutters while exporting.
 */

import { GifEncoder } from './gif.js';

let encoder = null;
let delayMs = 66;
let expected = 0;
let received = 0;

self.onmessage = (event) => {
  const msg = event.data;

  if (msg.type === 'start') {
    encoder = new GifEncoder(msg.width, msg.height, { palette: msg.palette, loop: 0 });
    delayMs = msg.delayMs;
    expected = msg.frameCount;
    received = 0;
    self.postMessage({ type: 'progress', value: 0.02 });
    return;
  }

  if (msg.type === 'frame' && encoder) {
    encoder.addFrame(new Uint8Array(msg.data), msg.delayMs || delayMs);
    received++;
    self.postMessage({ type: 'progress', value: 0.02 + 0.33 * (received / Math.max(1, expected)) });
    return;
  }

  if (msg.type === 'finish' && encoder) {
    const bytes = encoder.encode((p) => {
      self.postMessage({ type: 'progress', value: 0.35 + 0.65 * p });
    });
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    self.postMessage({ type: 'done', buffer }, [buffer]);
    encoder = null;
  }
};