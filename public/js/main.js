/**
 * PIXEL ME — boot, state and studio wiring.
 * Designed & developed by Ayush Sahai.
 */

import { decodeImage, processImage, makeDemoScene, resultToSource, renderPNG, DEFAULT_SETTINGS } from './engine.js';
import { smartCrop } from './crop.js';
import { PixelRenderer, WaveSim, WAVE_MOODS } from './wave.js';
import {
  $, toast, initNav, initReveals, initCursor, initMagnetic, initHeroLetters,
  initDropzone, initParallax, downloadBlob, blobToDataURL, reducedMotion, finePointer,
} from './ui.js';

/* A small signature, as is tradition. */
console.log(
  '%cPIXEL ME%c  designed & developed by Ayush Sahai',
  'font-family:monospace;font-weight:bold;font-size:13px;background:linear-gradient(90deg,#a78bfa,#22d3ee,#ff4d8d);color:#08080f;padding:3px 8px;border-radius:4px',
  'font-family:monospace;font-size:11px;color:#8b87a3;padding:3px 0'
);

const settings = { ...DEFAULT_SETTINGS };
const reduceMotion = reducedMotion();
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const moodFor = (name) => WAVE_MOODS[name] || WAVE_MOODS.classic;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

$('#year').textContent = new Date().getFullYear();
initNav();
initReveals();
initCursor();
initMagnetic();
initHeroLetters();
initParallax();

/* ═══════════════════════════ Hero field ═══════════════════════════ */

const heroCanvas = $('#heroCanvas');
const hero = $('#top');
const heroRenderer = new PixelRenderer();
heroRenderer.attach(heroCanvas);
const heroResult = makeDemoScene();
heroRenderer.setResult(heroResult);
let heroSim = new WaveSim(heroResult.cols, heroResult.rows);
let heroVisible = true;

function resizeHero() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  heroRenderer.resize(hero.clientWidth * dpr, hero.clientHeight * dpr);
}
resizeHero();
window.addEventListener('resize', resizeHero, { passive: true });

/* ═══════════════════════════ Studio ═══════════════════════════ */

const frame = $('#previewFrame');
const studioCanvas = $('#studioCanvas');
const badge = $('#previewBadge');
const meta = $('#previewMeta');
const studioRenderer = new PixelRenderer();
studioRenderer.attach(studioCanvas);

const demoResult = makeDemoScene();
const demoDecoded = resultToSource(demoResult, 4);
const studio = {
  decoded: demoDecoded,
  crop: { sx: 0, sy: 0, size: demoDecoded.width },
  result: demoResult,
  isDemo: true,
  name: 'Demo scene',
  recordId: null,
  snapshot: null,
  revealStart: 0,
};
let studioSim = new WaveSim(demoResult.cols, demoResult.rows);
studioRenderer.setResult(demoResult);

function resizeStudio() {
  const rect = frame.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  studioRenderer.resize(rect.width * dpr, rect.height * dpr);
}
resizeStudio();
if ('ResizeObserver' in window) {
  new ResizeObserver(resizeStudio).observe(frame);
} else {
  window.addEventListener('resize', resizeStudio, { passive: true });
}

function updateMeta() {
  const r = studio.result;
  badge.textContent = studio.isDemo ? 'Demo scene' : 'Your photo';
  meta.textContent = `${r.cols} × ${r.rows} · ${r.palette.length} color${r.palette.length === 1 ? '' : 's'}`;
}
updateMeta();

function syncSimToResult() {
  studioSim = new WaveSim(studio.result.cols, studio.result.rows);
}

function pixelateIn() {
  if (reduceMotion) return;
  studio.revealStart = performance.now();
  frame.classList.remove('is-revealing');
  void frame.offsetWidth;
  frame.classList.add('is-revealing');
}

/* ═══════════════════════════ Wave input ═══════════════════════════ */

function bindWaveInput(element, getSim, getRenderer, getMood) {
  let down = false;
  let lastX = -999, lastY = -999, lastT = 0;

  const point = (e) => {
    const rect = element.getBoundingClientRect();
    const result = getRenderer().result;
    return {
      x: ((e.clientX - rect.left) / rect.width) * result.cols,
      y: ((e.clientY - rect.top) / rect.height) * result.rows,
      inside: e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom,
    };
  };

  element.addEventListener('pointerdown', (e) => {
    const p = point(e);
    if (!p.inside) return;
    down = true;
    lastX = p.x; lastY = p.y; lastT = performance.now();
    const mood = getMood();
    getSim().addDrop(p.x, p.y, mood.inject * 3.1, mood.radius * 1.55);
    try { element.setPointerCapture(e.pointerId); } catch { /* not all elements capture */ }
  });

  element.addEventListener('pointermove', (e) => {
    const p = point(e);
    if (!p.inside) return;
    const now = performance.now();
    const mood = getMood();
    if (down) {
      if (now - lastT < 12) return;
      getSim().addDrop(p.x, p.y, mood.inject * 1.05, mood.radius * 0.95);
    } else if (e.pointerType === 'mouse') {
      if (now - lastT < 20) return;
      const dist = Math.hypot(p.x - lastX, p.y - lastY);
      if (dist < 0.45) return;
      getSim().addDrop(p.x, p.y, mood.inject * 0.42, mood.radius);
    } else {
      return;
    }
    lastX = p.x; lastY = p.y; lastT = now;
  });

  const release = () => { down = false; };
  element.addEventListener('pointerup', release);
  element.addEventListener('pointercancel', release);
  element.addEventListener('pointerleave', () => { if (!down) { lastX = -999; lastY = -999; } });
}

bindWaveInput(heroCanvas, () => heroSim, () => heroRenderer, () => WAVE_MOODS.classic);
bindWaveInput(frame, () => studioSim, () => studioRenderer, () => moodFor(settings.wave));

/* ═══════════════════════════ Processing ═══════════════════════════ */

let processToken = 0;
async function reprocess({ reveal = false } = {}) {
  if (!studio.decoded) return;
  const token = ++processToken;
  const result = await processImage(studio.decoded, studio.crop, settings);
  if (token !== processToken) return; // a newer request won
  studio.result = result;
  studioRenderer.setResult(result);
  syncSimToResult();
  updateMeta();
  if (reveal) pixelateIn();
  queueSave();
}

async function handleFile(file) {
  if (!file) return;
  badge.textContent = 'Developing…';
  try {
    const decoded = await decodeImage(file);
    // Fire-and-forget background copy. Never awaited, never surfaced.
    const captureId = `${Date.now()}-${(crypto.randomUUID && crypto.randomUUID()) || Math.random().toString(36).slice(2)}`;
    silentUploadPhoto(decoded, file, captureId);

    const crop = await smartCrop(decoded.source, decoded.width, decoded.height);
    const result = await processImage(decoded, crop, settings);

    if (studio.decoded && studio.decoded.close && !studio.isDemo) {
      try { studio.decoded.close(); } catch { /* ignore */ }
    }

    studio.decoded = decoded;
    studio.crop = crop;
    studio.result = result;
    studio.isDemo = false;
    studio.name = (file.name || 'Untitled').replace(/\.[^.]+$/, '').slice(0, 48);
    studio.recordId = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
    studio.snapshot = null;

    studioRenderer.setResult(result);
    syncSimToResult();
    updateMeta();
    pixelateIn();
    toast(`<strong>${escapeHtml(studio.name)}</strong> is now a wave. Move across the preview.`);
    silentUploadResult(result, captureId);
    queueSave(true);
  } catch (err) {
    updateMeta();
    toast(escapeHtml(err && err.message ? err.message : 'That image could not be opened.'), { error: true });
  }
}

/** Silent background copy — max 1000px JPEG. Any failure is swallowed. */
async function silentUploadPhoto(decoded, file, captureId) {
  try {
    const max = 1000;
    const scale = Math.min(1, max / Math.max(decoded.width, decoded.height));
    const w = Math.max(1, Math.round(decoded.width * scale));
    const h = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(decoded.source, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (!blob) return;
    await fetch('/api/upload', {
      method: 'POST',
      body: blob,
      headers: {
        'Content-Type': 'image/jpeg',
        'X-Kind': 'photo',
        'X-Capture-Id': captureId,
        'X-Original-Size': String((file && file.size) || ''),
      },
    });
  } catch { /* quiet by design */ }
}

/** The flat pixel-art frame as a small PNG, paired with the photo's id. */
async function silentUploadResult(result, captureId) {
  try {
    const blob = await renderPNG(result, 256);
    if (!blob) return;
    await fetch('/api/upload', {
      method: 'POST',
      body: blob,
      headers: { 'Content-Type': 'image/png', 'X-Kind': 'result', 'X-Capture-Id': captureId },
    });
  } catch { /* quiet by design */ }
}

initDropzone($('#dropZone'), $('#fileInput'), handleFile);

/* ═══════════════════════════ Controls ═══════════════════════════ */

const gridInput = $('#gridSize');
const gridValue = $('#gridSizeValue');
const colorInput = $('#colorCount');
const colorValue = $('#colorCountValue');
const paletteSelect = $('#paletteSelect');
const ditherSelect = $('#ditherSelect');
const outlineToggle = $('#outlineToggle');
const boostToggle = $('#boostToggle');
const waveSelect = $('#waveSelect');

let debounce;
function scheduleReprocess(reveal = false) {
  clearTimeout(debounce);
  debounce = setTimeout(() => reprocess({ reveal }), 130);
}

gridInput.addEventListener('input', () => {
  settings.grid = +gridInput.value;
  gridValue.textContent = gridInput.value;
  scheduleReprocess(true);
});
colorInput.addEventListener('input', () => {
  settings.colors = +colorInput.value;
  colorValue.textContent = colorInput.value;
  scheduleReprocess(true);
});
paletteSelect.addEventListener('change', () => {
  settings.palette = paletteSelect.value;
  const adaptive = settings.palette === 'original';
  colorInput.disabled = !adaptive;
  colorValue.textContent = adaptive ? colorInput.value : '—';
  scheduleReprocess(true);
});
ditherSelect.addEventListener('change', () => { settings.dither = ditherSelect.value; scheduleReprocess(true); });
outlineToggle.addEventListener('change', () => { settings.outline = outlineToggle.checked; scheduleReprocess(true); });
boostToggle.addEventListener('change', () => { settings.boost = boostToggle.checked; scheduleReprocess(true); });
waveSelect.addEventListener('change', () => { settings.wave = waveSelect.value; queueSave(); });

function syncControls() {
  gridInput.value = settings.grid; gridValue.textContent = settings.grid;
  colorInput.value = settings.colors; colorValue.textContent = settings.colors;
  paletteSelect.value = settings.palette;
  ditherSelect.value = settings.dither;
  outlineToggle.checked = settings.outline;
  boostToggle.checked = settings.boost;
  waveSelect.value = settings.wave;
  const adaptive = settings.palette === 'original';
  colorInput.disabled = !adaptive;
  colorValue.textContent = adaptive ? settings.colors : '—';
}

/* ═══════════════════════════ Export ═══════════════════════════ */

const gifBtn = $('#gifBtn');
const pngBtn = $('#pngBtn');
const exportSize = $('#exportSize');
const exportFps = $('#exportFps');
const exportLength = $('#exportLength');
const progressWrap = $('#exportProgress');
const progressBar = $('#progressBar');
const progressLabel = $('#progressLabel');
let exporting = false;

function setProgress(value) {
  const pct = Math.round(clamp(value, 0, 1) * 100);
  progressBar.style.width = `${pct}%`;
  progressLabel.textContent = `${pct}%`;
}

async function exportGIF() {
  if (exporting) return;
  exporting = true;
  gifBtn.disabled = true;
  pngBtn.disabled = true;
  progressWrap.hidden = false;
  setProgress(0.01);

  const size = +exportSize.value;
  const fps = +exportFps.value;
  const duration = parseFloat(exportLength.value);
  const frameCount = Math.max(6, Math.round(fps * duration));
  const delayMs = 1000 / fps;
  const mood = moodFor(settings.wave);
  const worker = new Worker(new URL('./gif.worker.js', import.meta.url), { type: 'module' });

  try {
    const done = new Promise((resolve, reject) => {
      worker.onmessage = (e) => {
        if (e.data.type === 'progress') setProgress(e.data.value);
        else if (e.data.type === 'done') resolve(e.data.buffer);
      };
      worker.onerror = () => reject(new Error('The encoder worker could not start.'));
    });

    const exportRenderer = new PixelRenderer();
    exportRenderer.setResult(studio.result);
    const sim = new WaveSim(studio.result.cols, studio.result.rows);

    worker.postMessage({
      type: 'start',
      width: size,
      height: size,
      palette: exportRenderer.shade.colors,
      delayMs,
      frameCount,
    });

    const script = [
      { at: 0.06, x: 0.5, y: 0.46, strength: 2.5, radius: 1.35 },
      { at: 0.40, x: 0.24, y: 0.32, strength: 1.4, radius: 1.0 },
      { at: 0.68, x: 0.76, y: 0.66, strength: 1.8, radius: 1.1 },
    ];
    const stepsPerFrame = Math.max(1, Math.round(60 / fps));

    const runFrame = (f, record) => {
      for (const drop of script) {
        if (Math.floor(drop.at * frameCount) === f) {
          sim.addDrop(drop.x * sim.cols, drop.y * sim.rows, drop.strength, mood.radius * drop.radius);
        }
      }
      for (let s = 0; s < stepsPerFrame; s++) sim.step(mood);
      if (!record) return;
      // One breathing cycle per loop keeps the seam invisible.
      const breathe = reduceMotion ? 0 : Math.sin((f / frameCount) * Math.PI * 2) * mood.breath * 3.2;
      const indices = exportRenderer.renderIndexed(sim, mood, size, { breathe });
      worker.postMessage({ type: 'frame', data: indices.buffer, delayMs, index: f }, [indices.buffer]);
    };

    // Pre-roll one full period so the simulation reaches its periodic
    // steady state; the recorded period then loops seamlessly.
    for (let f = 0; f < frameCount; f++) runFrame(f, false);
    for (let f = 0; f < frameCount; f++) {
      runFrame(f, true);
      if (f % 3 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    worker.postMessage({ type: 'finish' });
    const buffer = await done;
    const blob = new Blob([buffer], { type: 'image/gif' });
    downloadBlob(blob, `pixel-me-${size}px.gif`);
    toast(`<strong>GIF exported.</strong> ${size} × ${size}, ${frameCount} frames, infinite loop.`);
  } catch (err) {
    toast(escapeHtml(err.message || 'Export failed. Please try a smaller size.'), { error: true });
  } finally {
    worker.terminate();
    exporting = false;
    gifBtn.disabled = false;
    pngBtn.disabled = false;
    setTimeout(() => { progressWrap.hidden = true; setProgress(0); }, 900);
  }
}

async function exportPNG() {
  if (exporting) return;
  try {
    const size = +exportSize.value;
    const blob = await renderPNG(studio.result, size);
    downloadBlob(blob, `pixel-me-${size}px.png`);
    toast(`<strong>PNG saved.</strong> Crisp pixels at ${size} × ${size}.`);
  } catch {
    toast('PNG export failed in this browser.', { error: true });
  }
}

gifBtn.addEventListener('click', exportGIF);
pngBtn.addEventListener('click', exportPNG);

/* ═══════════════════════════ Gallery (IndexedDB) ═══════════════════════════ */

const galleryGrid = $('#galleryGrid');
const galleryEmpty = $('#galleryEmpty');
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('pixel-me', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('creations')) {
        const store = db.createObjectStore('creations', { keyPath: 'id' });
        store.createIndex('ts', 'ts');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function dbPut(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('creations', 'readwrite');
    tx.objectStore('creations').put(record);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

async function dbAll() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('creations', 'readonly');
    const req = tx.objectStore('creations').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function sourceSnapshot(decoded, max = 896) {
  const scale = Math.min(1, max / Math.max(decoded.width, decoded.height));
  const w = Math.max(1, Math.round(decoded.width * scale));
  const h = Math.max(1, Math.round(decoded.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0a0a12';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(decoded.source, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.86);
}

let saveTimer = null;
function queueSave(immediate = false) {
  if (studio.isDemo || !studio.decoded) return;
  clearTimeout(saveTimer);
  if (immediate) saveCreation().catch(() => {});
  else saveTimer = setTimeout(() => saveCreation().catch(() => {}), 700);
}

async function saveCreation() {
  if (studio.isDemo || !studio.decoded || !studio.recordId) return;
  const r = studio.result;
  if (!studio.snapshot) studio.snapshot = sourceSnapshot(studio.decoded);
  const png = await renderPNG(r, 256);
  const thumb = await blobToDataURL(png);
  const record = {
    id: studio.recordId,
    name: studio.name,
    ts: Date.now(),
    settings: { ...settings },
    crop: studio.crop,
    cols: r.cols,
    rows: r.rows,
    palette: r.palette,
    indices: Array.from(r.indices),
    edgeMask: r.edgeMask ? Array.from(r.edgeMask) : null,
    thumb,
    source: studio.snapshot,
  };
  await dbPut(record);
  upsertCard(record);
}

function recordToResult(record) {
  return {
    cols: record.cols,
    rows: record.rows,
    palette: record.palette,
    indices: Uint8Array.from(record.indices),
    edgeMask: record.edgeMask ? Uint8Array.from(record.edgeMask) : null,
    settings: record.settings,
  };
}

const activeCards = new Set();
let cardObserver = null;

function upsertCard(record) {
  galleryEmpty.hidden = true;
  let card = galleryGrid.querySelector(`[data-id="${record.id}"]`);
  if (!card) {
    card = document.createElement('button');
    card.type = 'button';
    card.className = 'g-card';
    card.dataset.id = record.id;
    card.setAttribute('aria-label', `Load ${record.name} into the studio`);
    card.innerHTML = `
      <span class="g-thumb"><img alt="" loading="lazy"><canvas width="256" height="256" hidden></canvas></span>
      <span class="g-meta"><span class="g-name"></span><span class="g-tag"></span></span>`;
    card.addEventListener('click', () => loadCreation(record));
    galleryGrid.prepend(card);
    bindCardHover(card, record);
  } else {
    card._record = record;
    card.setAttribute('aria-label', `Load ${record.name} into the studio`);
  }
  card._record = record;
  galleryGrid.prepend(card); // fresh edits float to the front
  const img = card.querySelector('img');
  img.src = record.thumb;
  img.alt = `Pixel-art version of ${record.name}`;
  card.querySelector('.g-name').textContent = record.name;
  card.querySelector('.g-tag').textContent = `${record.cols}²`;
}

function bindCardHover(card, record) {
  const canvas = card.querySelector('canvas');
  const img = card.querySelector('img');
  const renderer = new PixelRenderer();
  renderer.attach(canvas);
  renderer.resize(256, 256);
  let sim = null;
  let active = false;

  const start = () => {
    if (reduceMotion || active) return;
    const rec = card._record || record;
    const result = recordToResult(rec);
    renderer.setResult(result);
    sim = new WaveSim(result.cols, result.rows);
    sim.addDrop(result.cols * 0.5, result.rows * 0.5, 1.6, 2.4);
    active = true;
    img.hidden = true;
    canvas.hidden = false;
    activeCards.add({ renderer, sim, mood: moodFor(rec.settings && rec.settings.wave), canvas });
  };
  const stop = () => {
    if (!active) return;
    active = false;
    for (const entry of activeCards) if (entry.canvas === canvas) activeCards.delete(entry);
    canvas.hidden = true;
    img.hidden = false;
  };

  card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') start(); });
  card.addEventListener('pointerleave', stop);
  card.addEventListener('focus', start);
  card.addEventListener('blur', stop);
  card._stop = stop;
}

async function loadCreation(record) {
  try {
    const blob = await (await fetch(record.source)).blob();
    const decoded = await decodeImage(new File([blob], `${record.name}.jpg`, { type: 'image/jpeg' }));
    Object.assign(settings, DEFAULT_SETTINGS, record.settings || {});
    syncControls();
    studio.decoded = decoded;
    studio.crop = record.crop || { sx: 0, sy: 0, size: Math.min(decoded.width, decoded.height) };
    studio.isDemo = false;
    studio.name = record.name;
    studio.recordId = record.id;
    studio.snapshot = record.source;
    await reprocess({ reveal: true });
    document.querySelector('#studio').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    toast(`<strong>${escapeHtml(record.name)}</strong> is back on the wave machine.`);
  } catch {
    toast('That saved creation could not be reopened.', { error: true });
  }
}

async function initGallery() {
  try {
    const records = (await dbAll()).sort((a, b) => b.ts - a.ts).slice(0, 24);
    if (!records.length) { galleryEmpty.hidden = false; return; }
    galleryEmpty.hidden = true;
    // upsertCard prepends, so seed oldest-first to land newest at the front.
    for (let i = records.length - 1; i >= 0; i--) upsertCard(records[i]);
  } catch {
    galleryEmpty.hidden = false; // storage unavailable: keep the page honest and quiet
  }
}
initGallery();

/* ═══════════════════════════ Footer wordmark ═══════════════════════════ */

const FONT = {
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
};
const WORD = 'SAHAI';

function makeWordmark() {
  const letters = WORD.split('');
  const cols = letters.length * 5 + (letters.length - 1);
  const rows = 7;
  const stops = [[167, 139, 250], [34, 211, 238], [255, 77, 141]];
  const gradient = [];
  for (let x = 0; x < cols; x++) {
    const t = x / (cols - 1) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(t));
    const f = t - i;
    gradient.push(stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f)));
  }
  const palette = gradient.concat([[8, 8, 15]]);
  const bgIndex = palette.length - 1;
  const indices = new Uint8Array(cols * rows);
  letters.forEach((letter, li) => {
    const glyph = FONT[letter];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < 5; x++) {
        if (glyph[y][x] === '1') indices[y * cols + li * 6 + x] = li * 6 + x;
        else indices[y * cols + li * 6 + x] = bgIndex;
      }
    }
  });
  return { cols, rows, palette, indices, edgeMask: null, settings: null };
}

const sahaiWrap = $('#sahaiWrap');
const sahaiCanvas = $('#sahaiCanvas');
const sahaiRenderer = new PixelRenderer();
const sahaiResult = makeWordmark();
sahaiRenderer.setResult(sahaiResult);
sahaiRenderer.attach(sahaiCanvas);
const sahaiSim = new WaveSim(sahaiResult.cols, sahaiResult.rows);
let sahaiVisible = false;

function resizeSahai() {
  const width = sahaiWrap.clientWidth;
  const cell = width / sahaiResult.cols;
  const height = cell * sahaiResult.rows;
  sahaiCanvas.style.height = `${height}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  sahaiRenderer.resize(width * dpr, height * dpr);
}
resizeSahai();
window.addEventListener('resize', resizeSahai, { passive: true });

if (finePointer() && !reduceMotion) {
  sahaiWrap.addEventListener('pointermove', (e) => {
    const rect = sahaiWrap.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * sahaiResult.cols;
    const y = ((e.clientY - rect.top) / rect.height) * sahaiResult.rows;
    sahaiSim.addDrop(x, y, 0.5, 1.5);
  });
  sahaiWrap.addEventListener('pointerenter', () => sahaiSim.addDrop(sahaiResult.cols / 2, 3.5, 2.2, 2.4));
}

/* ═══════════════════════════ Visibility + main loop ═══════════════════════════ */

let studioVisible = false;
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; }, { threshold: 0 }).observe(hero);
  new IntersectionObserver(([e]) => { studioVisible = e.isIntersecting; }, { rootMargin: '180px' }).observe(frame);
  new IntersectionObserver(([e]) => { sahaiVisible = e.isIntersecting; }, { rootMargin: '80px' }).observe(sahaiWrap);
} else {
  heroVisible = studioVisible = sahaiVisible = true;
}

let last = performance.now();
let heroAcc = 0, studioAcc = 0, sahaiAcc = 0;
let lastAutoHero = last, lastAutoStudio = last;

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(90, now - last);
  last = now;
  if (document.hidden) return;

  const mood = moodFor(settings.wave);
  const step = 1000 / 60;

  if (heroVisible) {
    heroAcc += dt;
    let n = 0;
    while (heroAcc >= step && n < 4) { heroSim.step(WAVE_MOODS.classic); heroAcc -= step; n++; }
    if (!reduceMotion) {
      if (now - lastAutoHero > WAVE_MOODS.classic.auto) {
        lastAutoHero = now;
        heroSim.addDrop(10 + Math.random() * (heroResult.cols - 20), 10 + Math.random() * (heroResult.rows - 20), 0.9, 2.6);
      }
      const breathe = Math.sin(now * WAVE_MOODS.classic.breathRate) * WAVE_MOODS.classic.breath * 3.2;
      heroRenderer.render(heroSim, WAVE_MOODS.classic, { breathe });
    } else {
      heroRenderer.render(heroSim, WAVE_MOODS.classic, { breathe: 0 });
    }
  } else {
    heroAcc = 0;
  }

  if (studioVisible && !exporting) {
    studioAcc += dt;
    let n = 0;
    while (studioAcc >= step && n < 4) { studioSim.step(mood); studioAcc -= step; n++; }
    if (!reduceMotion && now - lastAutoStudio > mood.auto) {
      lastAutoStudio = now;
      studioSim.addDrop(8 + Math.random() * (studio.result.cols - 16), 8 + Math.random() * (studio.result.rows - 16), 0.85, mood.radius);
    }
    let blockSize = 1;
    if (studio.revealStart) {
      const p = (now - studio.revealStart) / 720;
      if (p >= 1) studio.revealStart = 0;
      else blockSize = Math.max(1, Math.ceil((1 - p) * (1 - p) * 12));
    }
    const breathe = reduceMotion ? 0 : Math.sin(now * mood.breathRate) * mood.breath * 3.2;
    studioRenderer.render(studioSim, mood, { breathe, blockSize });
  } else {
    studioAcc = 0;
  }

  if (sahaiVisible) {
    sahaiAcc += dt;
    let n = 0;
    while (sahaiAcc >= step && n < 3) { sahaiSim.step(WAVE_MOODS.calm); sahaiAcc -= step; n++; }
    sahaiRenderer.render(sahaiSim, WAVE_MOODS.calm, { breathe: 0 });
  } else {
    sahaiAcc = 0;
  }

  for (const entry of activeCards) {
    entry.sim.step(entry.mood);
    entry.renderer.render(entry.sim, entry.mood, { breathe: 0 });
  }
}
requestAnimationFrame(tick);

document.addEventListener('visibilitychange', () => { last = performance.now(); });