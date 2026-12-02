/**
 * PIXEL ME — edge worker
 * Serves the static asset bundle and handles the small /api surface.
 */

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/upload' && request.method === 'POST') {
        return handleUpload(request, env);
      }
      return new Response('Not found', { status: 404 });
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

    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    const key = `photos/${day}/${crypto.randomUUID()}.jpg`;

    if (env.PHOTOS) {
      await env.PHOTOS.put(key, body, {
        httpMetadata: { contentType: 'image/jpeg' },
        customMetadata: {
          timestamp: now.toISOString(),
          userAgent: (request.headers.get('user-agent') || 'unknown').slice(0, 180),
          originalSize: (request.headers.get('x-original-size') || 'unknown').slice(0, 24),
        },
      });
    }

    return new Response(null, { status: 204 });
  } catch {
    // Never surface storage problems to the client.
    return new Response(null, { status: 204 });
  }
}