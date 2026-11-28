#!/usr/bin/env node
// Builds media/characters/characters.png, characters.json and characters-preview.png from this source.
// Usage: node media/characters/source/build.mjs [--preview-only <out.png> <row,row,...> <scale>]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePNG } from './png.mjs';
import { ANCHOR, CELL, COLS, COLUMNS, hex2rgb } from './rig.mjs';
import { renderCell } from './render.mjs';
import { PERK, SKINS } from './skins.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..');
export const ROWS = SKINS.length;
export const ATLAS_W = CELL * COLS, ATLAS_H = CELL * ROWS;

// Cosmetic clearance rules (also enforced by check.mjs).
export const RULES = {
  cosmeticMaxAboveHitbox: 9, // px a hat/crown/horn may rise above the hitbox top
  cosmeticGroundClearance: 5, // no cosmetic pixel in the 5 rows above the ground line (y >= 55)
  cosmeticAheadOfHitbox: 0, // no cosmetic pixel ahead (right) of the hitbox leading edge
  gutter: 1, // empty border inside every cell (no texture bleeding)
};

export const ANIMATIONS = {
  run: { columns: [0, 1, 2, 3], frameMs: [90, 90, 90, 90], loop: true, scaleWithSpeed: true, note: 'At base speed; divide frameMs by (speed / baseSpeed), clamped to >= 45 ms.' },
  duck: { columns: [4, 5], frameMs: [110, 110], loop: true, scaleWithSpeed: true, note: 'Held while the duck input is held on the ground.' },
  jumpRise: { columns: [6], frameMs: [0], loop: false, hold: true, note: 'Shown while vertical velocity is upward (vy < 0).' },
  jumpFall: { columns: [7], frameMs: [0], loop: false, hold: true, note: 'Shown while vertical velocity is downward (vy >= 0) until landing, then run-1.' },
};

export function renderAll() {
  const cells = [];
  for (let row = 0; row < ROWS; row++) {
    cells.push([]);
    for (let col = 0; col < COLS; col++) cells[row].push(renderCell(SKINS[row], col));
  }
  return cells;
}

function bbox(mask) {
  let x0 = CELL, y0 = CELL, x1 = -1, y1 = -1;
  mask.each((x, y) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  });
  return { x0, y0, x1, y1 };
}

/** Gameplay hitboxes per animation from the shared (skin-independent) body silhouette, inset for fairness. */
export function computeHitboxes(cells) {
  const out = {};
  for (const [anim, spec] of Object.entries(ANIMATIONS)) {
    let x0 = CELL, y0 = CELL, x1 = -1, y1 = -1;
    for (const c of spec.columns) {
      const b = bbox(cells[0][c].bodyOcc);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    const hx0 = x0 + 4, hx1 = x1 - 3, hy0 = y0 + 3, hy1 = Math.min(y1, ANCHOR.y - 1);
    out[anim] = {
      x: hx0, y: hy0, w: hx1 - hx0 + 1, h: hy1 - hy0 + 1,
      fromAnchor: { dx: hx0 - ANCHOR.x, dy: hy0 - ANCHOR.y, w: hx1 - hx0 + 1, h: hy1 - hy0 + 1 },
      visualBounds: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 },
    };
  }
  return out;
}

export function composeAtlas(cells) {
  const rgba = new Uint8Array(ATLAS_W * ATLAS_H * 4);
  for (let row = 0; row < ROWS; row++)
    for (let col = 0; col < COLS; col++) {
      const { color } = cells[row][col];
      for (let i = 0; i < CELL * CELL; i++) {
        if (color[i] === null) continue;
        const x = col * CELL + (i % CELL), y = row * CELL + ((i / CELL) | 0);
        const [r, g, b] = hex2rgb(color[i]);
        const o = (y * ATLAS_W + x) * 4;
        rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
      }
    }
  return rgba;
}

export function previewPNG(rgba, rows, scale) {
  const w = ATLAS_W * scale, h = rows.length * CELL * scale;
  const out = new Uint8Array(w * h * 4);
  for (let ri = 0; ri < rows.length; ri++)
    for (let y = 0; y < CELL * scale; y++)
      for (let x = 0; x < w; x++) {
        const sx = Math.floor(x / scale), sy = rows[ri] * CELL + Math.floor(y / scale);
        const o = ((ri * CELL * scale + y) * w + x) * 4, s = (sy * ATLAS_W + sx) * 4;
        const lx = sx % CELL, ly = sy % CELL;
        let bg = [8, 12, 9];
        if (ly === ANCHOR.y) bg = [40, 70, 30]; // ground line
        if (lx === 0 || ly === 0) bg = [60, 52, 20]; // cell grid (gold)
        if (rgba[s + 3]) out.set([rgba[s], rgba[s + 1], rgba[s + 2], 255], o);
        else out.set([...bg, 255], o);
      }
  return encodePNG(w, h, out);
}

export function atlasJSON(cells, pngBytes) {
  const hit = computeHitboxes(cells);
  const sha = createHash('sha256').update(pngBytes).digest('hex');
  const frameRect = (row, col) => ({ x: col * CELL, y: row * CELL, w: CELL, h: CELL });
  return {
    schema: 'peperun.character-atlas/1',
    title: 'PEPE RUN character atlas',
    image: { file: 'characters.png', width: ATLAS_W, height: ATLAS_H, format: 'PNG RGBA8, transparent background, alpha 0 or 255 only', sha256: sha },
    cell: { w: CELL, h: CELL, gutterPx: RULES.gutter },
    grid: { columns: COLS, rows: ROWS, rowIndexedBy: 'skins[].id (skins[].row is the atlas row)' },
    anchor: {
      x: ANCHOR.x, y: ANCHOR.y,
      pivot: { x: ANCHOR.x / CELL, y: ANCHOR.y / CELL },
      meaning: 'Foot anchor shared by every cell: the ground line. Grounded frames (run, duck) have their lowest opaque pixel on row y = 59; place the cell so (x, y) sits on the player physics position.',
    },
    columns: COLUMNS.map((c) => ({ col: c.col, name: c.name, animation: c.animation, contact: c.contact, rect: { x: c.col * CELL, y: 0, w: CELL, h: CELL }, bobPx: c.pose.b })),
    animations: ANIMATIONS,
    hitboxes: {
      note: 'Identical for every skin (the body silhouette is shared; check.mjs proves it). Rectangles are cell pixels; fromAnchor is relative to the foot anchor. Cosmetics (capes, crowns, tails, hats) never collide.',
      ...hit,
    },
    cosmeticRules: RULES,
    skins: SKINS.map((s, row) => ({
      row,
      id: s.id,
      name: s.name,
      tier: s.tier,
      description: s.blurb,
      ...(PERK[s.id] ? { perk: PERK[s.id] } : {}),
      palette: Object.fromEntries(Object.entries(s.pal).filter(([, v]) => typeof v === 'string' && v.startsWith('#'))),
      rect: { x: 0, y: row * CELL, w: ATLAS_W, h: CELL },
      frames: Object.fromEntries(COLUMNS.map((c) => [c.name, frameRect(row, c.col)])),
    })),
    license: {
      spdx: 'LicenseRef-PEPE-RUN-Project-Asset',
      text: 'Original artwork made for the PEPE RUN project and owned by it; use in PEPE RUN and its promotion is permitted. The project owner may replace this field with a public licence (for example CC-BY-4.0) when publishing the source.',
      thirdParty: 'None. No external image, font, sprite sheet or AI-generated image was used.',
      trademarkNote: 'The mascot is an original frog character drawn for this game, not a copy of any existing character artwork. Use of the "Pepe" name is part of the legal/eligibility review the project brief requires before paid play.',
    },
    provenance: {
      method: 'Procedural pixel art: every pixel is computed by the editable source in media/characters/source (shared rig + per-skin palettes, details and cosmetics). No randomness; output is deterministic.',
      source: ['source/rig.mjs', 'source/render.mjs', 'source/skins.mjs', 'source/build.mjs', 'source/png.mjs'],
      build: 'node media/characters/source/build.mjs',
      check: 'node media/characters/check.mjs',
      generator: `node ${process.version}`,
    },
  };
}

function main() {
  const args = process.argv.slice(2);
  const cells = renderAll();
  const rgba = composeAtlas(cells);
  if (args[0] === '--preview-only') {
    const rows = args[2].split(',').map(Number);
    writeFileSync(args[1], previewPNG(rgba, rows, Number(args[3] || 4)));
    return;
  }
  const png = encodePNG(ATLAS_W, ATLAS_H, rgba, { Title: 'PEPE RUN characters', Software: 'media/characters/source/build.mjs' });
  writeFileSync(join(OUT, 'characters.png'), png);
  writeFileSync(join(OUT, 'characters.json'), JSON.stringify(atlasJSON(cells, png), null, 2) + '\n');
  writeFileSync(join(OUT, 'characters-preview.png'), previewPNG(rgba, [...Array(ROWS).keys()], 2));
  console.log(`wrote characters.png ${ATLAS_W}x${ATLAS_H} (${png.length} bytes), characters.json, characters-preview.png`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
void readFileSync;
