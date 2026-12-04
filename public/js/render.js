/**
 * PIXEL ME — glyph field renderer.
 *
 * WebGL2: one instanced quad per cell; every cell carries its atlas UV,
 * colour, brightness, displacement, glyph-swap and scale. The fragment
 * shader multiplies the atlas glyph (white, alpha = coverage) by the
 * tinted colour, over a near-black backdrop.
 *
 * Canvas2D fallback: same data, drawn as tinted atlas sprites.
 */

import { ATLAS_TILE, buildSetTables, makeAtlas } from './glyphs.js';

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aCorner;
layout(location=1) in vec2 aOrigin;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aColor;
layout(location=4) in vec4 aDyn; // brightness, dx, dy, swap
layout(location=5) in float aScale;
uniform vec2 uResolution;
uniform vec2 uAtlasGrid;
uniform float uCell;
out vec2 vUv;
out vec4 vColor;
void main() {
  float size = uCell * aScale * (0.72 + 0.28 * aDyn.x);
  vec2 pos = aOrigin + vec2(uCell * 0.5) + aDyn.yz + aCorner * size;
  vec2 clip = (pos / uResolution) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  float uvIdx = mix(aUv.x, aUv.y, clamp(aDyn.w, 0.0, 1.0));
  vUv = (vec2(mod(uvIdx, uAtlasGrid.x), floor(uvIdx / uAtlasGrid.x)) + aCorner + 0.5) / uAtlasGrid;
  vColor = vec4(aColor, aDyn.x);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vUv;
in vec4 vColor;
out vec4 outColor;
void main() {
  float a = texture(uAtlas, vUv).a;
  if (a < 0.02) discard;
  outColor = vec4(vColor.rgb, a * (0.24 + 0.76 * vColor.a));
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'shader compile failed');
  }
  return s;
}

export function detectWebGL2() {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch { return false; }
}

export class GlyphRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.ctx2d = null;
    this.cols = 0;
    this.rows = 0;
    this.cell = 8;
    this.tables = null;
    this.atlas = null;
    this.width = 0;
    this.height = 0;
    this.n = 0;
  }

  get isGL() { return !!this.gl; }

  /** Whether the instanced GL path is active. */

  /** Switch glyph set: rebuild tables and atlas. */
  setGlyphSet(set) {
    this.tables = buildSetTables(set);
    this.atlas = makeAtlas(this.tables.chars);
    if (this.gl) this._uploadAtlas();
  }

  /** New cell grid: rebuild instanced buffers. */
  setCells(field) {
    this.cols = field.cols;
    this.rows = field.rows;
    this.n = field.cols * field.rows;
    this.color = field.color;   // Uint8Array(3n)
    this.slot = field.slot;     // Uint8Array(n)
    this.edgeDir = field.edgeDir;
    this.edgeMag = field.edgeMag;
    this.dirNames = field.dirNames; // computeGlyph needs this on the renderer
    this._allocBuffers();                    // CPU-side dynamics — needed by 2D AND GL
    if (this.gl) this._rebuildInstances();   // GL-side uploads only
    this._built = true;
  }

  resize(cssWidth, cssHeight, dpr) {
    this.width = Math.max(1, Math.round(cssWidth * dpr));
    this.height = Math.max(1, Math.round(cssHeight * dpr));
    if (this.canvas.width !== this.width) this.canvas.width = this.width;
    if (this.canvas.height !== this.height) this.canvas.height = this.height;
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.dpr = dpr;
    if (this.n) {
      this.cell = (Math.min(cssWidth / this.cols, cssHeight / this.rows)) * dpr;
      this.offsetX = (this.width - this.cell * this.cols) / 2;
      this.offsetY = (this.height - this.cell * this.rows) / 2;
      this._writeOrigins();
    }
    if (this.gl) this.gl.viewport(0, 0, this.width, this.height);
  }

  _writeOrigins() {
    if (!this.originGrid) return;
    const { offsetX: ox, offsetY: oy, cell } = this;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const i = y * this.cols + x;
        this.originGrid[i * 2] = ox + x * cell;
        this.originGrid[i * 2 + 1] = oy + y * cell;
      }
    }
    if (this.gl) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bOrigin);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.originGrid);
    }
  }

  initGL() {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'high-performance' });
    if (!gl) return false;
    try {
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link failed');
      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this.prog = prog;
      this.uResolution = gl.getUniformLocation(prog, 'uResolution');
      this.uAtlasGrid = gl.getUniformLocation(prog, 'uAtlasGrid');
      this.uCell = gl.getUniformLocation(prog, 'uCell');
      this.uAtlas = gl.getUniformLocation(prog, 'uAtlas');
      gl.uniform1i(this.uAtlas, 0);

      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      const corners = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, corners);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      this.bOrigin = this._instBuffer(1, 2, gl.FLOAT);
      this.bUv = this._instBuffer(2, 2, gl.FLOAT);
      this.bColor = this._instBuffer(3, 3, gl.UNSIGNED_BYTE, true);
      this.bDyn = this._instBuffer(4, 4, gl.FLOAT);
      this.bScale = this._instBuffer(5, 1, gl.FLOAT);
      this.gl = gl;
      this._uploadAtlas();
      return true;
    } catch {
      this.gl = null;
      return false;
    }
  }

  init2d() {
    this.ctx2d = this.canvas.getContext('2d', { alpha: false });
    return !!this.ctx2d;
  }

  /** Whether the instanced GL path is active. */

  _instBuffer(loc, size, type, normalized = false) {
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc);
    if (type === gl.UNSIGNED_BYTE) gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
    else gl.vertexAttribPointer(loc, size, type, false, 0, 0);
    gl.vertexAttribDivisor(loc, 1);
    return buf;
  }

  _uploadAtlas() {
    if (!this.gl || !this.atlas) return;
    const gl = this.gl;
    if (this.atlasTex) gl.deleteTexture(this.atlasTex);
    this.atlasTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform2f(this.uAtlasGrid, this.atlas.cols, this.atlas.rows);
  }

  /** Per-cell CPU buffers (dyn/scale/uv/origin) — the composer writes these
   * every frame, so they must exist even when we fall back to Canvas2D. */
  _allocBuffers() {
    const n = this.n;
    const origin = new Float32Array(n * 2);
    const uv = new Float32Array(n * 2);
    this.dyn = new Float32Array(n * 4);
    this.scale = new Float32Array(n);
    this._dynDirty = true;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const i = y * this.cols + x;
        origin[i * 2] = x * 1; // filled properly at resize: store grid coords
        origin[i * 2 + 1] = y * 1;
        const glyph = this.tables.rampIndices[this.slot[i]];
        uv[i * 2] = glyph;
        uv[i * 2 + 1] = glyph;
        this.dyn[i * 4] = this.slot[i] / 31;
        this.scale[i] = 1;
      }
    }
    this.originGrid = origin;
    this.uvBase = uv;
  }

  _rebuildInstances() {
    const gl = this.gl;
    const { originGrid: origin, uvBase: uv } = this;
    gl.bufferData(gl.ARRAY_BUFFER, origin, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bUv);
    gl.bufferData(gl.ARRAY_BUFFER, uv, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bColor);
    gl.bufferData(gl.ARRAY_BUFFER, this.color, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bDyn);
    gl.bufferData(gl.ARRAY_BUFFER, this.dyn, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bScale);
    gl.bufferData(gl.ARRAY_BUFFER, this.scale, gl.DYNAMIC_DRAW);
  }

  /**
   * Draw one frame. `frameState` provides per-cell dynamic values via
   * callbacks applied by the composer (see mosaic.js); here we just upload
   * and draw. Caller fills this.dyn / this.uvBase / this.scale first.
   */
  commitDynamics({ dyn = false, uv = false, scale = false } = {}) {
    if (!this.gl) return;
    const gl = this.gl;
    if (dyn) { gl.bindBuffer(gl.ARRAY_BUFFER, this.bDyn); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dyn); }
    if (uv) { gl.bindBuffer(gl.ARRAY_BUFFER, this.bUv); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.uvBase); }
    if (scale) { gl.bindBuffer(gl.ARRAY_BUFFER, this.bScale); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.scale); }
  }

  drawGL() {
    const gl = this.gl;
    gl.clearColor(0.031, 0.031, 0.059, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.uResolution, this.width, this.height);
    gl.uniform1f(this.uCell, this.cell);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
  }

  /** Canvas2D fallback: stamp tinted atlas sprites. Only called when GL is
   *  unavailable; skips fine per-frame displacement for cost. */
  draw2d(dyn) {
    const ctx = this.ctx2d;
    const atlas = this.atlas;
    const cell = this.cell;
    const half = cell / 2;
    ctx.fillStyle = '#08080f';
    ctx.fillRect(0, 0, this.width, this.height);
    const ox = this.offsetX, oy = this.offsetY;
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        const i = y * this.cols + x;
        const di = i * 4;
        const b = dyn ? this.dyn[di] : this.slot[i] / 31;
        if (b < 0.03) continue;
        const glyph = this.uvBase[i * 2];
        const c = i * 3;
        ctx.globalAlpha = 0.25 + 0.75 * b;
        ctx.fillStyle = `rgb(${this.color[c]},${this.color[c + 1]},${this.color[c + 2]})`;
        const sx = (glyph % atlas.cols) * ATLAS_TILE;
        const sy = Math.floor(glyph / atlas.cols) * ATLAS_TILE;
        const dx = ox + x * cell + (dyn ? this.dyn[di + 1] : 0);
        const dy = oy + y * cell + (dyn ? this.dyn[di + 2] : 0);
        const size = cell * (0.7 + 0.3 * b);
        ctx.drawImage(atlas.canvas, sx, sy, ATLAS_TILE, ATLAS_TILE, dx + half - size / 2, dy + half - size / 2, size, size);
      }
    }
    ctx.globalAlpha = 1;
  }
}
