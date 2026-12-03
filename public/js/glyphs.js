/**
 * PIXEL ME — glyph sets, luminance ramps and the baked glyph atlas.
 *
 * A GlyphSet defines an ordered ramp of characters, darkest first, plus a
 * small bag of directional marks. `glyphForCell` maps a cell's brightness
 * to a ramp slot, overridden by a directional glyph on strong edges, and
 * boosted one slot bolder while a ripple passes through.
 */

// Zero-based slot for each brightness bucket; multiply luminance (0..1)
// by (ramp.length - 1) to index into these.
export const GLYPH_SETS = {
  classic: {
    label: 'Classic',
    ramp: ' .·\'`,:;-~="^!i|IlLtv+?*xXc7FYo#%&8@$MWM'.split(''),
    dir: { v: '|', h: '—', d: '\\', s: '/' },
  },
  blocks: {
    label: 'Blocks',
    ramp: ' ░░▒▒▓▓█'.split(''),
    dir: { v: '▐', h: '▄', d: '◤', s: '◥' },
  },
  dots: {
    label: 'Dots',
    ramp: '  ..··••●'.split(''),
    dir: { v: '⁞', h: '…', d: '⸮', s: '⁝' },
  },
  binary: {
    label: 'Binary',
    ramp: ' 0010110101'.split(''),
    dir: { v: '1', h: '0', d: '1', s: '0' },
  },
  hindi: {
    label: 'Hindi-letters',
    ramp: ' ।कखगचछतपनमरलवशसह'.split(''),
    dir: { v: 'ख', h: 'र', d: 'ग', s: 'व' },
  },
};

const DIR_KEYS = ['v', 'h', 'd', 's'];

/**
 * Pre-built lookup tables for one glyph set: ordered list of every unique
 * character that can be drawn, and a rampIndices table where
 * rampIndices[brightnessSlot] is the character index. Brightness slots are
 * fixed at 32 so analysis output survives a glyph-set swap.
 */
export function buildSetTables(set) {
  const chars = [];
  const charIndex = new Map();
  const intern = (ch) => {
    if (!charIndex.has(ch)) {
      charIndex.set(ch, chars.length);
      chars.push(ch);
    }
    return charIndex.get(ch);
  };
  const rampSlots = 32;
  const rampIndices = new Uint16Array(rampSlots);
  for (let s = 0; s < rampSlots; s++) {
    const li = Math.round((s / (rampSlots - 1)) * (set.ramp.length - 1));
    rampIndices[s] = intern(set.ramp[li]);
  }
  const dirIndices = {};
  for (const key of DIR_KEYS) dirIndices[key] = intern(set.dir[key] || set.ramp[set.ramp.length - 1]);
  return { chars, charIndex, rampIndices, dirIndices, rampSlots };
}

/** Per-cell glyph selection. Writes into a record to avoid allocations. */
export function glyphForCell(out, setTables, brightnessSlot, edgeDir, edgeMag, boldBoost) {
  const { rampIndices, dirIndices, rampSlots } = setTables;
  let slot = brightnessSlot + (boldBoost ? 5 : 0);
  if (slot >= rampSlots) slot = rampSlots - 1;
  if (slot < 0) slot = 0;
  out.glyph = rampIndices[slot];
  if (edgeMag > 0.55 && dirIndices[edgeDir] !== undefined && brightnessSlot > 3) {
    out.glyph = dirIndices[edgeDir];
    out.edged = 1;
  } else {
    out.edged = 0;
  }
  return out;
}

/** Map a glyph-set id (from controls) to a set, tolerating bad saved ids. */
export function glyphSetFor(id) {
  return GLYPH_SETS[id] || GLYPH_SETS.classic;
}

/* ── Atlas baking ──────────────────────────────────────────────────────────
 * Every drawable character is baked once into a canvas atlas; the renderers
 * then only stamp sprites, never shape text per frame. */

export const ATLAS_TILE = 24; // px per glyph tile at bake time

function atlasFont() {
  return '700 15px "JetBrains Mono", "Space Mono", ui-monospace, monospace';
}

export function makeAtlas(chars, color = '#ffffff') {
  const canvas = document.createElement('canvas');
  const cols = Math.ceil(Math.sqrt(chars.length));
  const rows = Math.ceil(chars.length / cols);
  canvas.width = cols * ATLAS_TILE;
  canvas.height = rows * ATLAS_TILE;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = atlasFont();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  chars.forEach((ch, i) => {
    const x = (i % cols) * ATLAS_TILE + ATLAS_TILE / 2;
    const y = Math.floor(i / cols) * ATLAS_TILE + ATLAS_TILE / 2 + 1;
    ctx.fillText(ch, x, y);
  });
  return { canvas, cols, rows, count: chars.length };
}
