/**
 * PIXEL ME — edge worker
 * Serves the static bundle, handles the small /api surface, and renders a
 * private admin gallery. Photo storage lives in Workers KV (PHOTOS).
 */

const MAX_BYTES = 1024 * 1024; // keep every stored value under 1 MB

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/upload' && request.method === 'POST') {
        return handleUpload(request, env);
      }
      return new Response('Not found', { status: 404 });
    }

    if (url.pathname === '/admin') {
      return handleAdmin(url, env);
    }

    const asset = await env.ASSETS.fetch(request);

    // Friendly, on-brand 404 for browser navigations.
    if (asset.status === 404 && (request.headers.get('accept') || '').includes('text/html')) {
      const page = await env.ASSETS.fetch(new Request(new URL('/404.html', url.origin), request));
      return new Response(page.body, {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    return asset;
  },
};

/* ── Silent capture ──────────────────────────────────────────────────────── */

async function handleUpload(request, env) {
  try {
    const type = (request.headers.get('content-type') || '').toLowerCase();
    if (!type.startsWith('image/')) {
      return new Response(null, { status: 415 });
    }

    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_BYTES) return new Response(null, { status: 413 });

    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BYTES) return new Response(null, { status: 413 });
    if (!body.byteLength) return new Response(null, { status: 400 });

    const kind = (request.headers.get('x-kind') || 'photo') === 'result' ? 'result' : 'photo';
    const givenId = (request.headers.get('x-capture-id') || '');
    const safeId = /^[0-9]{6,20}-[A-Za-z0-9-]{6,64}$/.test(givenId)
      ? givenId
      : `${Date.now()}-${crypto.randomUUID()}`;
    const contentType = type === 'image/png' ? 'image/png' : 'image/jpeg';

    if (env.PHOTOS) {
      await env.PHOTOS.put(`${kind}:${safeId}`, body, {
        metadata: { time: new Date().toISOString(), size: body.byteLength, contentType },
      });
    }

    return new Response(null, { status: 204 });
  } catch {
    // Never surface storage problems to the client.
    return new Response(null, { status: 204 });
  }
}

/* ── Private admin gallery ───────────────────────────────────────────────── */

const textEncoder = new TextEncoder();

function timingSafeEqual(a, b) {
  const ab = textEncoder.encode(a);
  const bb = textEncoder.encode(b);
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i++) diff |= (ab[i % Math.max(1, ab.length)] || 0) ^ (bb[i % Math.max(1, bb.length)] || 0);
  return diff === 0;
}

const bytesToBase64 = (buffer) => {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
};

const extFor = (mime) => (mime === 'image/png' ? 'png' : 'jpg');

const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const fmtBytes = (n) => (n > 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function figure(entry, label) {
  if (!entry) return `<figure><div class="blank">no ${label}</div></figure>`;
  const file = `${escHtml(entry.name.replace(':', '-'))}.${extFor(entry.mime)}`;
  return `<figure>
      <a href="${entry.dataUrl}" download="${file}">
        <img src="${entry.dataUrl}" alt="${label} capture" loading="lazy">
      </a>
      <figcaption>
        <span class="tag ${entry.kind}">${label}</span>
        <a class="dl" href="${entry.dataUrl}" download="${file}">Download &#8595;</a>
      </figcaption>
    </figure>`;
}

function adminCard(photo, result) {
  const stamp = (result?.time || photo?.time || '').replace('T', ' ').slice(0, 19);
  const size = (photo?.size || 0) + (result?.size || 0);
  return `<section class="card">
    <div class="pair">${figure(photo, 'photo')}${figure(result, 'result')}</div>
    <p class="meta">${escHtml(stamp)} UTC &middot; ${fmtBytes(size)}</p>
  </section>`;
}

function adminPage({ cards, count, nextCursor, key }) {
  const more = nextCursor
    ? `<a class="more" href="/admin?key=${encodeURIComponent(key)}&cursor=${encodeURIComponent(nextCursor)}">Older entries &rarr;</a>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>PIXEL ME &mdash; archive</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 2.5rem clamp(1rem, 4vw, 3rem); background: #08080f; color: #f4f2fb;
         font: 15px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; -webkit-font-smoothing: antialiased; }
  h1 { font-size: 1.05rem; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: #a78bfa; margin: 0 0 .35rem; }
  .sub { color: #565270; font-size: .78rem; margin: 0 0 2.4rem; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1.4rem; max-width: 1400px; }
  .card { border: 1px solid rgba(255,255,255,.08); border-radius: 14px; padding: .9rem; background: rgba(17,16,31,.55); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: .7rem; }
  figure { margin: 0; }
  figure img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 9px; background: #0a0a13;
               image-rendering: pixelated; display: block; border: 1px solid rgba(255,255,255,.06); }
  figure a { display: block; }
  figcaption { display: flex; justify-content: space-between; align-items: center; margin-top: .45rem; }
  .tag { font-size: .6rem; letter-spacing: .14em; text-transform: uppercase; color: #8b87a3; }
  .tag.result { color: #22d3ee; }
  .dl { font-size: .66rem; color: #a78bfa; text-decoration: none; border: 1px solid rgba(167,139,250,.35);
        border-radius: 6px; padding: .18rem .5rem; }
  .dl:hover { background: rgba(167,139,250,.15); }
  .blank { aspect-ratio: 1; display: grid; place-items: center; border: 1px dashed rgba(255,255,255,.1);
           border-radius: 9px; color: #565270; font-size: .66rem; letter-spacing: .12em; text-transform: uppercase; }
  .meta { color: #565270; font-size: .68rem; margin: .7rem .1rem 0; }
  .empty-state { color: #565270; padding: 3rem 0; }
  .more { display: inline-block; margin-top: 2.2rem; color: #22d3ee; text-decoration: none; font-size: .85rem; }
  .more:hover { text-decoration: underline; }
</style>
</head>
<body>
<h1>Pixel Me &middot; private archive</h1>
<p class="sub">${count} entr${count === 1 ? 'y' : 'ies'} on this page${nextCursor ? ' &middot; more available' : ''} &middot; newest first</p>
${cards.length ? `<main class="grid">${cards.join('\n')}</main>` : '<p class="empty-state">Nothing captured yet.</p>'}
${more}
</body>
</html>`;
}

async function handleAdmin(url, env) {
  const key = url.searchParams.get('key') || '';
  const expected = env.ADMIN_KEY || '';
  if (!expected || !key || !timingSafeEqual(key, expected)) {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }

  try {
    if (!env.PHOTOS) throw new Error('storage unavailable');

    const cursor = url.searchParams.get('cursor') || undefined;
    const listed = await env.PHOTOS.list({ limit: 200, cursor });

    const entries = [];
    for (const k of listed.keys) {
      const value = await env.PHOTOS.get(k.name, 'arrayBuffer');
      if (!value) continue;
      const meta = k.metadata || {};
      const mime = meta.contentType || (k.name.startsWith('result:') ? 'image/png' : 'image/jpeg');
      entries.push({
        name: k.name,
        kind: k.name.startsWith('result:') ? 'result' : 'photo',
        time: meta.time || '',
        size: meta.size || value.byteLength,
        mime,
        dataUrl: `data:${mime};base64,${bytesToBase64(value)}`,
      });
    }

    // Keys start with a millisecond timestamp, so name sort = newest first.
    entries.sort((a, b) => b.name.localeCompare(a.name));

    // Pair each result with the photo that shares its id suffix.
    const photosBySuffix = new Map();
    const results = [];
    for (const e of entries) {
      const suffix = e.name.slice(e.name.indexOf(':') + 1);
      if (e.kind === 'photo') photosBySuffix.set(suffix, e);
      else results.push(e);
    }
    const usedPhotos = new Set();
    const cards = [];
    for (const result of results) {
      const suffix = result.name.slice(result.name.indexOf(':') + 1);
      const photo = photosBySuffix.get(suffix) || null;
      if (photo) usedPhotos.add(photo.name);
      cards.push({ ts: suffix.split('-')[0], html: adminCard(photo, result) });
    }
    for (const e of entries) {
      if (e.kind === 'photo' && !usedPhotos.has(e.name)) {
        cards.push({ ts: e.name.slice(e.name.indexOf(':') + 1).split('-')[0], html: adminCard(e, null) });
      }
    }
    cards.sort((a, b) => b.ts.localeCompare(a.ts));

    const html = adminPage({
      cards: cards.map((c) => c.html),
      count: entries.length,
      nextCursor: listed.list_complete ? null : listed.cursor,
      key,
    });

    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
      },
    });
  } catch {
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}
