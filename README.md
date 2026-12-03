# PIXEL ME

Turn any photo into a living pixel-art GIF. Every pixel is a cell in a tiny
wave simulation — move your pointer, tap, or drag and the picture ripples like
water. Tweak the grid, palette and dithering, then export a real looping GIF or
a crisp PNG. All image processing happens in the browser.

## Stack

- Vanilla HTML / CSS / ES modules. **No build step, no framework, no runtime deps.**
- Static assets in `public/`, served by a small Worker in `src/worker.js`.
- Hand-written GIF89a encoder (LZW + global palette) running in a Web Worker.
- Canvas 2D wave field, typed arrays, DPR-aware rendering.

## Structure

```
public/
  index.html          # the whole site
  404.html            # on-brand not-found page
  css/                # design tokens, base, components, sections
  js/
    main.js           # boot, state, studio wiring, gallery, export flow
    engine.js         # decode, smart crop, area-average, quantize, PNG render
    crop.js           # FaceDetector with saliency fallback
    palette.js        # median-cut, presets, nearest-colour mapping
    dither.js         # none / Bayer 4x4 / Floyd–Steinberg
    wave.js           # wave simulation + pixel renderer
    ui.js             # cursor, magnetic buttons, reveals, ripples, toasts
    gif.js            # GIF encoder (LZW, global palette, Uint8Array out)
    gif.worker.js     # encodes off the main thread
src/worker.js         # /api/* + asset passthrough + private /admin archive
wrangler.jsonc        # assets + Workers KV (PHOTOS) bindings
```

`POST /api/upload` quietly stores captures in Workers KV (`photo:<ts>-<id>`
JPEG + `result:<ts>-<id>` PNG, each under 1 MB, metadata `{time, size}`).
`/admin?key=…` (checked against the `ADMIN_KEY` Worker secret) renders a
private, noindex archive of everything captured, newest first, with
per-image downloads and KV cursor pagination. The admin route is not
linked anywhere.

Set the admin secret once:

```sh
npx wrangler secret put ADMIN_KEY
```

## Develop

```sh
npx wrangler dev
```

## Deploy

```sh
npx wrangler deploy
```

Designed & developed by Ayush Sahai.