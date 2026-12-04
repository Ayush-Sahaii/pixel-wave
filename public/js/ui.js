/**
 * PIXEL ME — interface craft.
 * Cursor, magnetic buttons, reveals, dropzone ripples, toasts, helpers.
 */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
export const dom = $;

export const reducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const finePointer = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;

export function toast(message, { error = false, duration = 4600 } = {}) {
  const region = $('#toastRegion');
  if (!region) return;
  const el = document.createElement('div');
  el.className = `toast${error ? ' is-error' : ''}`;
  el.innerHTML = message;
  // Keep the springy entrance; only push the exit to the requested lifetime.
  el.style.animationDelay = `0s, ${duration / 1000}s`;
  region.appendChild(el);
  const kill = () => el.remove();
  el.addEventListener('animationend', (e) => { if (e.animationName === 'toast-out') kill(); });
  setTimeout(kill, duration + 900);
  while (region.children.length > 3) region.firstChild.remove();
}

export function initNav() {
  const nav = $('#nav');
  if (!nav) return;
  const onScroll = () => nav.classList.toggle('is-scrolled', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
}

export function initReveals() {
  const items = $$('.reveal');
  if (!('IntersectionObserver' in window) || reducedMotion()) {
    items.forEach((el) => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      }
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
  items.forEach((el) => io.observe(el));
}

export function initCursor() {
  if (!finePointer() || reducedMotion()) return;
  const cursor = $('#cursor');
  if (!cursor) return;
  let tx = innerWidth / 2, ty = innerHeight / 2, x = tx, y = ty;
  let raf = 0;

  const move = (e) => {
    tx = e.clientX; ty = e.clientY;
    cursor.classList.add('is-active');
    if (!raf) raf = requestAnimationFrame(follow);
  };
  const follow = () => {
    x += (tx - x) * 0.22;
    y += (ty - y) * 0.22;
    cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (Math.abs(tx - x) > 0.2 || Math.abs(ty - y) > 0.2) raf = requestAnimationFrame(follow);
    else raf = 0;
  };
  window.addEventListener('pointermove', move, { passive: true });
  document.documentElement.addEventListener('mouseleave', () => cursor.classList.remove('is-active'));

  const hoverables = 'a, button, select, input, label, .dropzone, .dock-btn, .stage, .step';
  document.addEventListener('pointerover', (e) => {
    if (e.target.closest && e.target.closest(hoverables)) cursor.classList.add('is-hover');
  });
  document.addEventListener('pointerout', (e) => {
    if (e.target.closest && e.target.closest(hoverables)) cursor.classList.remove('is-hover');
  });
}

export function initMagnetic(root = document) {
  if (!finePointer() || reducedMotion()) return;
  $$('.magnetic', root).forEach((el) => {
    if (el.dataset.magneticBound) return;
    el.dataset.magneticBound = '1';
    const strength = 0.28;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      el.style.translate = `${dx * strength}px ${dy * strength}px`;
    });
    el.addEventListener('pointerleave', () => { el.style.translate = ''; });
  });
}

/* Gentle scroll parallax on the step cards. Uses the `translate` property so
   it composes with the hover `transform` lift instead of fighting it. */
export function initParallax() {
  if (reducedMotion()) return;
  const cards = $$('.step');
  if (!cards.length) return;
  let raf = 0;
  const update = () => {
    raf = 0;
    const vh = window.innerHeight || 1;
    cards.forEach((card, i) => {
      const r = card.getBoundingClientRect();
      if (r.bottom < -80 || r.top > vh + 80) return;
      const t = Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / vh));
      const depth = (i % 3) * 7 + 5; // 5 / 12 / 19 px of travel per column
      card.style.translate = `0 ${(-t * depth).toFixed(2)}px`;
    });
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  update();
}

export function initHeroLetters() {
  if (reducedMotion() || !finePointer()) return;
  const letters = $$('.hero-letter');
  if (!letters.length) return;
  let queued = false;
  let px = -9999, py = -9999;

  const update = () => {
    queued = false;
    for (const letter of letters) {
      const r = letter.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dist = Math.hypot(px - cx, py - cy);
      const radius = Math.max(120, r.width * 1.15);
      const force = Math.max(0, 1 - dist / radius);
      const eased = force * force;
      letter.style.setProperty('--ly', `${(-eased * 22).toFixed(2)}px`);
      letter.style.setProperty('--ls', (1 + eased * 0.12).toFixed(3));
    }
  };

  window.addEventListener('pointermove', (e) => {
    px = e.clientX; py = e.clientY;
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }, { passive: true });
  window.addEventListener('pointerleave', () => {
    px = py = -9999;
    if (!queued) { queued = true; requestAnimationFrame(update); }
  });
}

export function spawnRipple(container, clientX, clientY) {
  if (reducedMotion()) return;
  const rect = container.getBoundingClientRect();
  const ripple = document.createElement('span');
  ripple.className = 'dz-ripple';
  ripple.style.left = `${clientX - rect.left}px`;
  ripple.style.top = `${clientY - rect.top}px`;
  container.appendChild(ripple);
  setTimeout(() => ripple.remove(), 1000);
}

export function initDropzone(zone, input, onFile) {
  if (!zone || !input) return;

  // The input lives inside the zone, so a synthetic input.click() would
  // bubble right back here and recurse until the stack blows — the picker
  // would never open. Only forward clicks that didn't come from the input.
  zone.addEventListener('click', (e) => { if (e.target !== input) input.click(); });
  zone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
  });
  input.addEventListener('change', () => {
    if (input.files && input.files[0]) onFile(input.files[0]);
    input.value = '';
  });

  let dragDepth = 0;
  let lastRipple = 0;

  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');

  zone.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    zone.classList.add('is-dragging');
    spawnRipple(zone, e.clientX, e.clientY);
  });
  zone.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const now = performance.now();
    if (now - lastRipple > 180) { lastRipple = now; spawnRipple(zone, e.clientX, e.clientY); }
  });
  zone.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) zone.classList.remove('is-dragging');
  });
  zone.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    zone.classList.remove('is-dragging');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) onFile(file);
  });

  // Let the whole window accept drops without the browser navigating away.
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}