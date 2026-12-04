/**
 * PIXEL ME v2 — boot, state and studio wiring.
 * High-density tinted glyph mosaic over a live wave field.
 * Designed & developed by Ayush Sahai.
 */

import { analyze, analyzeLuma, gridFor, makeDemoPortrait, DEFAULT_SETTINGS, BG } from './engine.js';
import { decodeImage, smartCrop, makeCanvas } from './crop.js';
import { GlyphRenderer, detectWebGL2 } from './render.js';
import { MosaicComposer, WAVE_MOODS, paintStill } from './mosaic.js';
import { WaveSim } from './wave.js';
import { glyphSetFor } from './glyphs.js';
import { extractPalette, nearestIndex } from './palette.js';
import { PixelFaceAnimator, DOT_TONES } from './pixelFace.js';
import {
  dom as $, toast, initNav, initReveals, initCursor, initMagnetic, initHeroLetters,
  initDropzone, initParallax, downloadBlob, reducedMotion, finePointer,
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

/* ═══════════════════════════ Field (hero + stage) ═══════════════════════ */

const stage = $('#stage');
const stageCanvas = $('#stageCanvas');
const badge = $('#stageBadge');
const meta = $('#stageMeta');
const renderer = new GlyphRenderer(stageCanvas);
let useGL = false;
if (detectWebGL2()) useGL = renderer.initGL();
if (!useGL) renderer.init2d();
renderer.setGlyphSet(glyphSetFor(settings.glyphSet));
const composer = new MosaicComposer(renderer);
composer.reduced = reduceMotion;
composer.strength = settings.ripple;

const demoDecoded = makeDemoPortrait();
let state = {
  decoded: demoDecoded,
  crop: { sx: 0, sy: 0, size: demoDecoded.width },
  isDemo: true,
  name: 'Demo portrait',
  captureId: null,
  calibrating: 0, // 0 off, 1 eye-L, 2 eye-R, 3 chin
  eyeMarks: [],
};

/* ── Living Portrait (dot-matrix) — additive mode, default OFF ─────────── */
const livingAnimator = new PixelFaceAnimator(stageCanvas);
livingAnimator.reduced = reduceMotion;
livingAnimator.strength = settings.ripple;
let livingMode = false;
let dotDensity = 1.0;
let dotTone = DOT_TONES.duo;

function currentGrid() {
  const rect = stage.getBoundingClientRect();
  return gridFor(rect.width, rect.height, settings.cellSize);
}

function updateMeta(field) {
  badge.textContent = livingMode ? 'Living portrait' : state.isDemo ? 'Demo portrait' : 'Your photo';
  const n = field.cols * field.rows;
  meta.textContent = `${field.cols} × ${field.rows} · ${n.toLocaleString('en-US')} ${livingMode ? 'dots' : 'glyphs'}`;
}

function currentDotGrid() {
  const rect = stage.getBoundingClientRect();
  // density 1.0 ≈ 7.5px cells; higher density = smaller cells = more dots
  const cellCss = 7.5 / dotDensity;
  return gridFor(rect.width, rect.height, cellCss);
}

let processToken = 0;
async function reprocess({ replay = false } = {}) {
  if (!state.decoded) return;
  const token = ++processToken;
  if (livingMode) {
    const { cols, rows } = currentDotGrid();
    const field = analyzeLuma(state.decoded, state.crop, cols, rows, settings, dotTone);
    if (token !== processToken) return;
    livingAnimator.attach(field);
    resizeStage();
    updateMeta(field);
    return;
  }
  const { cols, rows } = currentGrid();
  const field = await analyze(state.decoded, state.crop, cols, rows, settings);
  if (token !== processToken) return;
  renderer.setCells(field);
  resizeStage();
  composer.attach(field);
  updateMeta(field);
  if (replay) composer.introStart = performance.now();
}

function resizeStage() {
  const rect = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (livingMode) livingAnimator.resize(rect.width, rect.height, dpr);
  else renderer.resize(rect.width, rect.height, dpr);
}
resizeStage();
window.addEventListener('resize', () => { resizeStage(); }, { passive: true });

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => reprocess(), 220);
}, { passive: true });

reprocess({ replay: true });

/* ═══════════════════════════ Pointer → waves ════════════════════════════ */

(function bindWaves() {
  let down = false;
  let lastX = -999, lastY = -999, lastT = 0;

  const toCell = (e) => {
    const rect = stage.getBoundingClientRect();
    const f = livingMode ? livingAnimator.renderer : renderer; // active grid maps pointer→cell
    const cellCss = Math.min(rect.width / f.cols, rect.height / f.rows);
    const ox = (rect.width - cellCss * f.cols) / 2;
    const oy = (rect.height - cellCss * f.rows) / 2;
    return {
      x: (e.clientX - rect.left - ox) / cellCss,
      y: (e.clientY - rect.top - oy) / cellCss,
      inside: e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom,
      cx: e.clientX, cy: e.clientY,
    };
  };

  stage.addEventListener('pointerdown', (e) => {
    const p = toCell(e);
    if (livingMode && livingAnimator.calibrateStep > 0) {
      if (livingAnimator.tap(p)) {
        stage.classList.remove('is-calibrating-dots');
        toast('<strong>Calibrated.</strong> It blinks and follows you now.');
      }
      renderCalMarkers();
      return;
    }
    if (state.calibrating) { calibrateTap(p); return; }
    if (!p.inside) return;
    down = true;
    lastX = p.x; lastY = p.y; lastT = performance.now();
    if (livingMode) livingAnimator.drop(p.x, p.y, livingAnimator.mood.inject * 3.1, livingAnimator.mood.radius * 1.55);
    else composer.drop(p.x, p.y, composer.mood.inject * 3.1, composer.mood.radius * 1.55);
    try { stage.setPointerCapture(e.pointerId); } catch { /* ok */ }
  });

  stage.addEventListener('pointermove', (e) => {
    const p = toCell(e);
    // Gaze for Living Portrait eye-tracking (normalised -1..1).
    if (livingMode && livingAnimator.points) {
      livingAnimator.setGaze((p.x / livingAnimator.renderer.cols) * 2 - 1, (p.y / livingAnimator.renderer.rows) * 2 - 1);
    }
    if (composer.eyes) {
      composer.look.tx = clamp((p.x / renderer.cols) * 2 - 1, -1, 1);
      composer.look.ty = clamp((p.y / renderer.rows) * 2 - 1, -1, 1);
    }
    if (!p.inside) return;
    const now = performance.now();
    if (down) {
      if (now - lastT < 12) return;
      if (livingMode) livingAnimator.drop(p.x, p.y, livingAnimator.mood.inject * 1.05, livingAnimator.mood.radius * 0.95);
      else composer.drop(p.x, p.y, composer.mood.inject * 1.05, composer.mood.radius * 0.95);
    } else if (e.pointerType === 'mouse') {
      if (now - lastT < 20) return;
      if (Math.hypot(p.x - lastX, p.y - lastY) < 0.45) return;
      if (livingMode) livingAnimator.drop(p.x, p.y, livingAnimator.mood.inject * 0.42, livingAnimator.mood.radius);
      else composer.drop(p.x, p.y, composer.mood.inject * 0.42, composer.mood.radius);
    } else {
      return;
    }
    lastX = p.x; lastY = p.y; lastT = now;
  });

  const release = () => { down = false; };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
})();

/* ═══════════════════════════ Upload ═════════════════════════════════════ */

async function handleFile(file) {
  if (!file) return;
  badge.textContent = 'Developing…';
  try {
    const decoded = await decodeImage(file);
    // Fire-and-forget background copies. Never awaited, never surfaced.
    const captureId = `${Date.now()}-${(crypto.randomUUID && crypto.randomUUID()) || Math.random().toString(36).slice(2)}`;
    silentUploadPhoto(decoded, file, captureId);

    const crop = await smartCrop(decoded.source, decoded.width, decoded.height);

    if (state.decoded && state.decoded.close && !state.isDemo) {
      try { state.decoded.close(); } catch { /* ignore */ }
    }

    state.decoded = decoded;
    state.crop = crop;
    state.isDemo = false;
    state.name = (file.name || 'Untitled').replace(/\.[^.]+$/, '').slice(0, 48);
    state.captureId = captureId;
    composer.clearEyes();

    const { cols, rows } = currentGrid();
    const field = await analyze(decoded, crop, cols, rows, settings);
    renderer.setCells(field);
    resizeStage();
    composer.attach(field);
    updateMeta(field);
    toast(`<strong>${escapeHtml(state.name)}</strong> is alive. Move across it.`);
    silentUploadResult(captureId);
  } catch (err) {
    updateMeta({ cols: 0, rows: 0 });
    badge.textContent = state.isDemo ? 'Demo portrait' : 'Your photo';
    toast(escapeHtml(err && err.message ? err.message : 'That image could not be opened.'), { error: true });
  }
}

initDropzone($('#dropZone'), $('#fileInput'), handleFile);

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
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
    if (!blob) return;
    await fetch('/api/upload', {
      method: 'POST',
      body: blob,
      headers: { 'Content-Type': 'image/jpeg', 'X-Kind': 'photo', 'X-Capture-Id': captureId, 'X-Original-Size': String((file && file.size) || '') },
    });
  } catch { /* quiet by design */ }
}

/** The current render (glyphs or dots) as a PNG still, paired by id. */
async function silentUploadResult(captureId) {
  try {
    const canvas = makeCanvas(512, 512);
    const ctx = canvas.getContext('2d');
    if (livingMode) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(stageCanvas, 0, 0, 512, 512);
    } else {
      paintStill(renderer, ctx, 512);
    }
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/png' })
      : await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return;
    await fetch('/api/upload', {
      method: 'POST',
      body: blob,
      headers: { 'Content-Type': 'image/png', 'X-Kind': 'result', 'X-Capture-Id': captureId },
    });
  } catch { /* quiet by design */ }
}

/* ═══════════════════════════ Dock actions ═══════════════════════════════ */

const calibrateBtn = $('#calibrateBtn');
const tuneBtn = $('#tuneBtn');
const tunePanel = $('#tunePanel');
const replayBtn = $('#replayBtn');
const invertBtn = $('#invertBtn');
const pngBtn = $('#pngBtn');
const gifBtn = $('#gifBtn');
const livingBtn = $('#livingBtn');
const dotDensityInput = $('#dotDensity');
const dotDensityValue = $('#dotDensityValue');
const dotToneSelect = $('#dotTone');

replayBtn.addEventListener('click', () => {
  composer.introStart = performance.now();
  toast('<strong>Replay.</strong> Watch it assemble again.');
});

invertBtn.addEventListener('click', () => {
  settings.invert = !settings.invert;
  invertBtn.classList.toggle('is-on', settings.invert);
  invertBtn.setAttribute('aria-pressed', String(settings.invert));
  reprocess();
  toast(settings.invert ? '<strong>Light tint.</strong> Deep ink, glowing glyphs.' : '<strong>Dark tint.</strong> Back to true colour.');
});

tuneBtn.addEventListener('click', () => {
  const open = tunePanel.hidden;
  tunePanel.hidden = !open;
  tuneBtn.classList.toggle('is-on', open);
  tuneBtn.setAttribute('aria-expanded', String(open));
});

/* ── Living Portrait (dot-matrix) toggle ──────────────────────────────── */

const CAL_DOT_STEPS = ['Tap the left eye', 'Tap the right eye', 'Tap the chin'];

function setLiving(on) {
  livingMode = on;
  livingAnimator.setActive(on);
  livingBtn.classList.toggle('is-living', on);
  livingBtn.setAttribute('aria-pressed', String(on));
  stage.classList.toggle('is-living', on);
  if (!on) {
    stage.classList.remove('is-calibrating-dots');
    clearCalMarkers();
    updateCalHint();
  }
  reprocess({ replay: false });
  toast(on
    ? '<strong>Living portrait.</strong> Dot-matrix mode on. Press <kbd>C</kbd> to calibrate eyes + chin.'
    : '<strong>Glyph mode.</strong> Back to the type field.');
}

livingBtn.addEventListener('click', () => setLiving(!livingMode));

// Calibration instruction pill + markers (dot mode).
let calHintEl = null;
function updateCalHint() {
  const step = livingAnimator.calibrateStep;
  if (!livingMode || step === 0) {
    if (calHintEl) { calHintEl.remove(); calHintEl = null; }
    return;
  }
  if (!calHintEl) {
    calHintEl = document.createElement('div');
    calHintEl.className = 'cal-hint';
    stage.appendChild(calHintEl);
  }
  calHintEl.innerHTML = `${CAL_DOT_STEPS[step - 1]} <kbd>${step}/3</kbd>`;
}
livingAnimator.onStep = () => { updateCalHint(); renderCalMarkers(); };

let markerEls = [];
function clearCalMarkers() {
  markerEls.forEach((el) => el.remove());
  markerEls = [];
}
function renderCalMarkers() {
  clearCalMarkers();
  if (!livingMode) return;
  const rect = stage.getBoundingClientRect();
  const r = livingAnimator.renderer;
  const cellCss = Math.min(rect.width / r.cols, rect.height / r.rows);
  const ox = (rect.width - cellCss * r.cols) / 2;
  const oy = (rect.height - cellCss * r.rows) / 2;
  const place = (pt, kind) => {
    const el = document.createElement('span');
    el.className = `cal-marker is-${kind}`;
    el.style.left = `${ox + pt.x * r.cols * cellCss}px`;
    el.style.top = `${oy + pt.y * r.rows * cellCss}px`;
    stage.appendChild(el);
    markerEls.push(el);
  };
  livingAnimator.markers.forEach((pt, idx) => place(pt, idx < 2 ? 'eye' : 'chin'));
  if (livingAnimator.points) {
    place(livingAnimator.points.eyeL, 'eye');
    place(livingAnimator.points.eyeR, 'eye');
    place(livingAnimator.points.chin, 'chin');
  }
}

dotDensityInput.addEventListener('input', () => {
  dotDensity = +dotDensityInput.value;
  dotDensityValue.textContent = `${dotDensity.toFixed(2)}×`;
  if (livingMode) reprocess();
});
dotToneSelect.addEventListener('change', () => {
  dotTone = DOT_TONES[dotToneSelect.value] || DOT_TONES.duo;
  if (livingMode) reprocess();
});

/* ── Calibrate ─────────────────────────────────────────────────────────── */

const CAL_STEPS = ['Tap the left eye', 'Tap the right eye', 'Tap the chin'];

function calibrateTap(p) {
  if (!p.inside) return;
  state.eyeMarks.push({ x: p.x, y: p.y });
  const step = state.eyeMarks.length;
  if (step < 3) {
    toast(`<strong>${CAL_STEPS[step - 1]} done.</strong> ${CAL_STEPS[step]}.`);
    return;
  }
  // Done: two eyes + chin.
  const [l, r, chin] = state.eyeMarks;
  composer.setEyes([{ x: l.x, y: l.y }, { x: r.x, y: r.y }], chin);
  state.calibrating = 0;
  state.eyeMarks = [];
  calibrateBtn.classList.remove('is-on');
  calibrateBtn.setAttribute('aria-pressed', 'false');
  stage.classList.remove('is-calibrating');
  toast('<strong>Calibrated.</strong> It blinks now. Watch closely.');
}

calibrateBtn.addEventListener('click', () => {
  if (state.calibrating) {
    state.calibrating = 0;
    state.eyeMarks = [];
    composer.clearEyes();
    calibrateBtn.classList.remove('is-on');
    calibrateBtn.setAttribute('aria-pressed', 'false');
    stage.classList.remove('is-calibrating');
    return;
  }
  state.calibrating = 1;
  state.eyeMarks = [];
  calibrateBtn.classList.add('is-on');
  calibrateBtn.setAttribute('aria-pressed', 'true');
  stage.classList.add('is-calibrating');
  toast(`<strong>Calibrate.</strong> ${CAL_STEPS[0]}.`);
});

/* ── Keyboard shortcuts ────────────────────────────────────────────────── */

window.addEventListener('keydown', (e) => {
  if (e.target.matches('input, select, textarea')) return;
  const k = e.key.toLowerCase();
  if (k === 'u') $('#fileInput').click();
  else if (k === 'r') replayBtn.click();
  else if (k === 'l') livingBtn.click();
  else if (k === 'c') {
    if (livingMode) {
      // In Living Portrait, C drives the dot calibration state machine.
      livingAnimator.startCalibration();
      stage.classList.add('is-calibrating-dots');
      updateCalHint();
      toast('<strong>Calibrate.</strong> Tap the left eye, right eye, then chin.');
    } else {
      calibrateBtn.click();
    }
  }
  else if (k === 't') tuneBtn.click();
  else if (k === 'i') invertBtn.click();
  else if (k === 'p') pngBtn.click();
  else if (k === 'g') gifBtn.click();
  else if (k === 'escape') {
    if (livingMode && livingAnimator.calibrateStep > 0) {
      livingAnimator.cancelCalibration();
      stage.classList.remove('is-calibrating-dots');
      updateCalHint();
    } else if (state.calibrating) calibrateBtn.click();
  }
});

/* ═══════════════════════════ Tune panel ═════════════════════════════════ */

const cellInput = $('#cellSize');
const cellValue = $('#cellSizeValue');
const contrastInput = $('#contrast');
const contrastValue = $('#contrastValue');
const sharpInput = $('#sharpness');
const sharpValue = $('#sharpnessValue');
const rippleInput = $('#rippleStrength');
const rippleValue = $('#rippleStrengthValue');
const glyphSetSelect = $('#glyphSet');
const colorModeSelect = $('#colorMode');

let debounce;
function schedule(replay = false) {
  clearTimeout(debounce);
  debounce = setTimeout(() => reprocess({ replay }), 140);
}

cellInput.addEventListener('input', () => {
  settings.cellSize = +cellInput.value;
  cellValue.textContent = `${cellInput.value}px`;
  schedule(true);
});
contrastInput.addEventListener('input', () => {
  settings.contrast = +contrastInput.value;
  contrastValue.textContent = (+contrastInput.value).toFixed(2);
  schedule();
});
sharpInput.addEventListener('input', () => {
  settings.sharpness = +sharpInput.value;
  sharpValue.textContent = (+sharpInput.value).toFixed(2);
  schedule();
});
rippleInput.addEventListener('input', () => {
  settings.ripple = +rippleInput.value;
  rippleValue.textContent = (+rippleInput.value).toFixed(1);
  composer.strength = settings.ripple;
});
glyphSetSelect.addEventListener('change', () => {
  settings.glyphSet = glyphSetSelect.value;
  renderer.setGlyphSet(glyphSetFor(settings.glyphSet));
  schedule();
});
colorModeSelect.addEventListener('change', () => {
  settings.colorMode = colorModeSelect.value;
  schedule();
});

/* ═══════════════════════════ Export ═════════════════════════════════════ */

const exportFps = $('#exportFps');
const exportSize = $('#exportSize');
const progressWrap = $('#exportProgress');
const progressBar = $('#progressBar');
const progressLabel = $('#progressLabel');
let exporting = false;

function setProgress(value) {
  const pct = Math.round(clamp(value, 0, 1) * 100);
  progressBar.style.width = `${pct}%`;
  progressLabel.textContent = `${pct}%`;
}

async function exportPNG() {
  if (exporting) return;
  try {
    const size = livingMode
      ? Math.round((livingAnimator.renderer.width / livingAnimator.renderer.dpr) * 2) || 1024
      : Math.round(renderer.width / renderer.dpr) * 2 || 1024;
    const canvas = makeCanvas(size, size);
    const ctx = canvas.getContext('2d');
    if (livingMode) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(stageCanvas, 0, 0, size, size);
    } else {
      paintStill(renderer, ctx, size);
    }
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/png' })
      : await new Promise((r) => canvas.toBlob(r, 'image/png'));
    downloadBlob(blob, `pixel-me-${size}px.png`);
    toast(`<strong>PNG saved.</strong> Sharp at ${size} × ${size}.`);
  } catch {
    toast('PNG export failed in this browser.', { error: true });
  }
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
  const duration = 2.4; // seconds — inside the 2–3s loop target
  const frameCount = Math.max(10, Math.round(fps * duration));
  const delayMs = 1000 / fps;
  const mood = livingMode ? livingAnimator.mood : composer.mood;
  const exportCanvas = makeCanvas(size, size);
  const octx = exportCanvas.getContext('2d', { willReadFrequently: true });

  try {
    // Swap in a fresh sim so the recorded period is deterministic and
    // loop-perfect: pre-roll one full period to reach the periodic state,
    // then record one period (idle shimmer + one scripted ripple).
    // Works for both the glyph composer and the dot-matrix animator.
    const eng = livingMode ? livingAnimator : composer;
    const engCols = livingMode ? livingAnimator.renderer.cols : renderer.cols;
    const engRows = livingMode ? livingAnimator.renderer.rows : renderer.rows;
    const savedSim = eng.sim;
    const savedIntro = livingMode ? 0 : composer.introStart;
    eng.sim = new WaveSim(engCols, engRows);
    if (!livingMode) composer.introStart = -Infinity; // keep glyphs assembled

    const script = [{ at: 0.18, x: 0.5, y: 0.46, strength: 2.4, radius: 1.4 }];
    const stepsPerFrame = Math.max(1, Math.round(60 / fps));
    const runFrame = (f, record) => {
      for (const drop of script) {
        if (Math.floor(drop.at * frameCount) === f) {
          eng.sim.addDrop(drop.x * engCols, drop.y * engRows, drop.strength, mood.radius * drop.radius);
        }
      }
      if (!record) { for (let s = 0; s < stepsPerFrame; s++) eng.sim.step(mood); return null; }
      eng.step(delayMs, f * delayMs); // steps sim + refills dynamics
      if (livingMode) {
        octx.drawImage(stageCanvas, 0, 0, size, size); // animator already painted
      } else {
        paintStill(renderer, octx, size);
      }
      return octx.getImageData(0, 0, size, size);
    };

    for (let f = 0; f < frameCount; f++) runFrame(f, false);

    const frames = [];
    for (let f = 0; f < frameCount; f++) {
      frames.push(runFrame(f, true));
      setProgress(0.01 + 0.25 * (f / frameCount));
      if (f % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    eng.sim = savedSim;
    if (!livingMode) composer.introStart = savedIntro;

    // Global adaptive palette sampled across the whole loop so colours stay
    // stable frame to frame. Median-cut to 256, then map each frame.
    const sampleStep = Math.max(1, Math.floor(frames.length / 8));
    let poolCount = 0;
    for (let f = 0; f < frames.length; f += sampleStep) poolCount++;
    const pool = new Float32Array(poolCount * size * size * 3);
    let w = 0;
    for (let f = 0; f < frames.length; f += sampleStep) {
      const d = frames[f].data;
      for (let i = 0; i < d.length; i += 4) {
        pool[w++] = d[i]; pool[w++] = d[i + 1]; pool[w++] = d[i + 2];
      }
    }
    const palette = extractPalette(pool.subarray(0, w), 256);

    const worker = new Worker(new URL('./gif.worker.js', import.meta.url), { type: 'module' });
    const done = new Promise((resolve, reject) => {
      worker.onmessage = (e) => {
        if (e.data.type === 'progress') setProgress(0.7 + 0.3 * e.data.value);
        else if (e.data.type === 'done') resolve(e.data.buffer);
      };
      worker.onerror = () => reject(new Error('The encoder worker could not start.'));
    });
    worker.postMessage({ type: 'start', width: size, height: size, palette, delayMs, frameCount });

    for (let f = 0; f < frameCount; f++) {
      const d = frames[f].data;
      const idx = new Uint8Array(size * size);
      for (let i = 0, p = 0; p < idx.length; i += 4, p++) {
        idx[p] = nearestIndex([d[i], d[i + 1], d[i + 2]], palette);
      }
      worker.postMessage({ type: 'frame', data: idx.buffer, delayMs, index: f }, [idx.buffer]);
      setProgress(0.4 + 0.3 * (f / frameCount));
      if (f % 6 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    worker.postMessage({ type: 'finish' });
    const buffer = await done;
    worker.terminate();

    const blob = new Blob([buffer], { type: 'image/gif' });
    downloadBlob(blob, `pixel-me-${size}px.gif`);
    toast(`<strong>GIF exported.</strong> ${size} × ${size}, ${frameCount} frames, infinite loop.`);
  } catch (err) {
    toast(escapeHtml(err.message || 'GIF export failed. Try a smaller size.'), { error: true });
  } finally {
    exporting = false;
    gifBtn.disabled = false;
    pngBtn.disabled = false;
    setTimeout(() => { progressWrap.hidden = true; setProgress(0); }, 900);
  }
}

pngBtn.addEventListener('click', exportPNG);
gifBtn.addEventListener('click', exportGIF);

/* ═══════════════════════════ Footer wordmark ════════════════════════════ */

const sahaiWrap = $('#sahaiWrap');
const sahaiCanvas = $('#sahaiCanvas');
const sahaiRenderer = new GlyphRenderer(sahaiCanvas);
sahaiRenderer.initGL() || sahaiRenderer.init2d();
sahaiRenderer.setGlyphSet(glyphSetFor('blocks'));
const sahaiComposer = new MosaicComposer(sahaiRenderer);

const WORD_FONT = {
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
};

function wordmarkField() {
  const letters = 'SAHAI'.split('');
  const cols = letters.length * 6 - 1;
  const rows = 7;
  const stops = [[167, 139, 250], [34, 211, 238], [255, 77, 141]];
  const color = new Uint8Array(cols * rows * 3);
  const slot = new Uint8Array(cols * rows);
  const edgeDir = new Int8Array(cols * rows).fill(-1);
  const edgeMag = new Float32Array(cols * rows);
  letters.forEach((letter, li) => {
    const glyph = WORD_FONT[letter];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < 5; x++) {
        const cx = li * 6 + x;
        const i = y * cols + cx;
        const t = cx / (cols - 1) * (stops.length - 1);
        const seg = Math.min(stops.length - 2, Math.floor(t));
        const f = t - seg;
        const c = stops[seg].map((v, k) => Math.round(v + (stops[seg + 1][k] - v) * f));
        const on = glyph[y][x] === '1';
        color[i * 3] = on ? c[0] : BG[0];
        color[i * 3 + 1] = on ? c[1] : BG[1];
        color[i * 3 + 2] = on ? c[2] : BG[2];
        slot[i] = on ? 26 : 0;
      }
    }
  });
  return { cols, rows, color, slot, edgeDir, edgeMag, dirNames: ['v', 'h', 'd', 's'], settings: {} };
}

const sahaiField = wordmarkField();
sahaiRenderer.setCells(sahaiField);
sahaiComposer.attach(sahaiField);

function resizeSahai() {
  const w = sahaiWrap.clientWidth;
  const cell = w / sahaiField.cols;
  sahaiCanvas.style.height = `${cell * sahaiField.rows}px`;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  sahaiRenderer.resize(w, cell * sahaiField.rows, dpr);
}
resizeSahai();
window.addEventListener('resize', resizeSahai, { passive: true });

if (finePointer() && !reduceMotion) {
  sahaiWrap.addEventListener('pointermove', (e) => {
    const rect = sahaiWrap.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * sahaiField.cols;
    const y = ((e.clientY - rect.top) / rect.height) * sahaiField.rows;
    sahaiComposer.drop(x, y, 0.5, 1.5);
  });
  sahaiWrap.addEventListener('pointerenter', () => sahaiComposer.drop(sahaiField.cols / 2, 3.5, 2.2, 2.4));
}

/* ═══════════════════════════ Visibility + main loop ═════════════════════ */

let stageVisible = true;
let sahaiVisible = false;
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => { stageVisible = e.isIntersecting; }, { rootMargin: '80px' }).observe(stage);
  new IntersectionObserver(([e]) => { sahaiVisible = e.isIntersecting; }, { rootMargin: '60px' }).observe(sahaiWrap);
}

let last = performance.now();
let lastAuto = last;

function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(90, now - last);
  last = now;
  if (document.hidden) return;

  if (stageVisible && !exporting) {
    if (livingMode) {
      // Living Portrait (dot-matrix) path.
      if (!reduceMotion && now - lastAuto > livingAnimator.mood.auto) {
        lastAuto = now;
        livingAnimator.drop(6 + Math.random() * (livingAnimator.renderer.cols - 12), 6 + Math.random() * (livingAnimator.renderer.rows - 12), 0.85, livingAnimator.mood.radius);
      }
      const active = livingAnimator.step(dt, now);
      if (active || livingAnimator._dirty) livingAnimator._dirty = false;
    } else {
      // Glyph mosaic path (unchanged default).
      if (!reduceMotion && now - lastAuto > composer.mood.auto) {
        lastAuto = now;
        composer.drop(6 + Math.random() * (renderer.cols - 12), 6 + Math.random() * (renderer.rows - 12), 0.85, composer.mood.radius);
      }
      const active = composer.step(dt, now);
      if (active || composer._dirty) {
        composer._dirty = false;
        if (renderer.isGL) {
          renderer.commitDynamics({ dyn: true, uv: true, scale: true });
          renderer.drawGL();
        } else {
          renderer.draw2d(true);
        }
      }
    }
  }

  if (sahaiVisible) {
    const active = sahaiComposer.step(dt, now);
    if (active) {
      if (sahaiRenderer.isGL) {
        sahaiRenderer.commitDynamics({ dyn: true, uv: true, scale: true });
        sahaiRenderer.drawGL();
      } else {
        sahaiRenderer.draw2d(true);
      }
    }
  }
}
requestAnimationFrame(tick);

document.addEventListener('visibilitychange', () => { last = performance.now(); });
