# PIXEL ME

Turn any photo into a living glyph portrait. Your picture is rebuilt from
tens of thousands of tiny tinted glyphs — each one chosen by local brightness
and coloured from the true source pixel — floating on a wave simulation.
Drag to ripple, tap to splash, calibrate the eyes and it blinks. Export a
seamless looping GIF or a sharp PNG. All image processing happens in the
browser.

## Stack

- Vanilla HTML / CSS / ES modules. **No build step, no framework, no runtime deps.**
- Static assets in `public/`, served by a small Worker in `src/worker.js`.
- WebGL2 instanced glyph rendering (Canvas2D sprite fallback), pre-baked atlas.
- Hand-written GIF89a encoder (LZW, global palette) running in a Web Worker.

## Structure

```
public/
  index.html          # the whole site
  404.html            # on-brand not-found page
  css/                # design tokens, base, components, sections
  js/
    main.js           # boot, state, dock wiring, calibrate, export flow
    engine.js         # EXIF decode, area-average, auto-levels, CLAHE, unsharp, Sobel
    crop.js           # decodeImage + FaceDetector smart crop, saliency fallback
    glyphs.js         # glyph sets, luminance ramps, atlas baking
    render.js         # WebGL2 instanced renderer + Canvas2D fallback
    mosaic.js         # composer: waves, intro assembly, blink/iris life, still painter
    palette.js        # median-cut + k-means for the GIF export palette
    wave.js           # damped 2D height-field simulation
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