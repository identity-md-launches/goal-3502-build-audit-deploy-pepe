#!/usr/bin/env node
// Verifies media/characters/characters.png + characters.json against the brief and the editable source.
// Usage: node media/characters/check.mjs     (exit 0 = all checks pass)
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from './source/png.mjs';
import { ANCHOR, CELL, COLS, COLUMNS, hex2rgb } from './source/rig.mjs';
import { ANIMATIONS, ATLAS_H, ATLAS_W, RULES, ROWS, computeHitboxes, renderAll } from './source/build.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
}

const EXPECT_ROWS = 22, EXPECT_COLS = 8;
const NAMED = ['ninja', 'cyber', 'illuminati', 'dragon'];
const pngBytes = readFileSync(join(HERE, 'characters.png'));
const json = JSON.parse(readFileSync(join(HERE, 'characters.json'), 'utf8'));
const img = decodePNG(pngBytes);
const px = (x, y) => {
  const o = (y * img.width + x) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
};

// ---- 1. image and grid
check('PNG is 512x1408 RGBA (8 cols x 22 rows of 64x64)', img.width === 512 && img.height === 1408 && ATLAS_W === 512 && ATLAS_H === 1408, `${img.width}x${img.height}`);
check('JSON grid/cell match the image', json.grid.columns === EXPECT_COLS && json.grid.rows === EXPECT_ROWS && json.cell.w === 64 && json.cell.h === 64 && json.image.width === img.width && json.image.height === img.height);
check('JSON sha256 matches characters.png', json.image.sha256 === createHash('sha256').update(pngBytes).digest('hex'));
let badAlpha = 0, cornerOpaque = 0;
for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 0 && img.data[i] !== 255) badAlpha++;
for (let r = 0; r < EXPECT_ROWS; r++) for (let c = 0; c < EXPECT_COLS; c++) for (const [dx, dy] of [[0, 0], [63, 0], [0, 63], [63, 63]]) if (px(c * 64 + dx, r * 64 + dy)[3]) cornerOpaque++;
check('transparent background, crisp alpha (0 or 255 only)', badAlpha === 0 && cornerOpaque === 0, `semi-alpha=${badAlpha} opaqueCorners=${cornerOpaque}`);

// ---- 2. every frame exists, inside its gutter
const cellCount = [], gutterHits = [];
for (let r = 0; r < EXPECT_ROWS; r++)
  for (let c = 0; c < EXPECT_COLS; c++) {
    let n = 0;
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        if (!px(c * 64 + x, r * 64 + y)[3]) continue;
        n++;
        if (x < RULES.gutter || y < RULES.gutter || x > 63 - RULES.gutter || y > 63 - RULES.gutter) gutterHits.push(`${r},${c}`);
      }
    cellCount.push(n);
  }
check('all 176 frames exist (>= 250 opaque px each)', cellCount.length === 176 && Math.min(...cellCount) >= 250, `min=${Math.min(...cellCount)} max=${Math.max(...cellCount)}`);
check('1px empty gutter in every cell (no bleeding)', gutterHits.length === 0, gutterHits.slice(0, 5).join(' '));

// ---- 3. source -> atlas provenance: re-render and compare pixel-exact
const cells = renderAll();
let diff = 0;
for (let r = 0; r < ROWS; r++)
  for (let c = 0; c < COLS; c++) {
    const { color } = cells[r][c];
    for (let i = 0; i < CELL * CELL; i++) {
      const p = px(c * 64 + (i % 64), r * 64 + ((i / 64) | 0));
      if (color[i] === null ? p[3] !== 0 : p[3] !== 255 || hex2rgb(color[i]).some((v, k) => v !== p[k])) diff++;
    }
  }
check('characters.png equals a fresh render of media/characters/source (deterministic)', diff === 0 && ROWS === EXPECT_ROWS, `differing px=${diff}`);

// ---- 4. JSON rows, ids, names, rectangles, timing
const ids = json.skins.map((s) => s.id);
check('22 skins with unique ids and names, rows 0..21 in order', json.skins.length === 22 && new Set(ids).size === 22 && new Set(json.skins.map((s) => s.name)).size === 22 && json.skins.every((s, i) => s.row === i && /^[a-z][a-z0-9-]*$/.test(s.id)));
check('row 0 classic (free), rows 1-4 ninja/cyber/illuminati/dragon, rows 5-20 permanent, row 21 royal', ids[0] === 'classic' && json.skins[0].tier === 'free' && NAMED.every((id, i) => ids[i + 1] === id) && json.skins.slice(1, 21).every((s) => s.tier === 'permanent') && ids[21] === 'royal' && json.skins[21].tier === 'royal' && json.skins[21].perk?.extraLives === 1, ids.join(','));
let rectBad = 0;
for (const s of json.skins) {
  if (s.rect.x !== 0 || s.rect.y !== s.row * 64 || s.rect.w !== 512 || s.rect.h !== 64) rectBad++;
  for (const col of json.columns) {
    const f = s.frames[col.name];
    if (!f || f.x !== col.col * 64 || f.y !== s.row * 64 || f.w !== 64 || f.h !== 64) rectBad++;
  }
}
check('every frame rectangle in JSON matches the grid', rectBad === 0, `bad=${rectBad}`);
const colNames = json.columns.map((c) => `${c.col}:${c.name}`).join(',');
check('columns are run x4, duck x2, jump-rise, jump-fall', colNames === '0:run-1,1:run-2,2:run-3,3:run-4,4:duck-1,5:duck-2,6:jump-rise,7:jump-fall', colNames);
const animOk = Object.entries(ANIMATIONS).every(([k, a]) => JSON.stringify(json.animations[k]) === JSON.stringify(a) && a.columns.length === a.frameMs.length && a.columns.every((c) => c >= 0 && c < 8));
check('animation timing present for run/duck/jumpRise/jumpFall and references valid columns', animOk && json.animations.run.frameMs.every((m) => m > 0) && json.animations.duck.frameMs.every((m) => m > 0));
check('anchor and license/provenance recorded', json.anchor.x === ANCHOR.x && json.anchor.y === ANCHOR.y && json.license?.spdx && json.provenance?.method && json.provenance?.build);

// ---- 5. shared silhouette, contact poses and hitboxes
let silBad = [];
for (let c = 0; c < COLS; c++) for (let r = 1; r < ROWS; r++) if (!cells[r][c].bodyOcc.m.every((v, i) => v === cells[0][c].bodyOcc.m[i])) silBad.push(`${r},${c}`);
check('body silhouette identical across all 22 skins for every column (same scale, contact poses, hitbox)', silBad.length === 0, silBad.slice(0, 5).join(' '));
const hb = computeHitboxes(cells);
check('JSON hitboxes equal those derived from the shared silhouette', ['run', 'duck', 'jumpRise', 'jumpFall'].every((k) => JSON.stringify(json.hitboxes[k]) === JSON.stringify(hb[k])));
const lowest = (occ) => {
  let y1 = -1;
  occ.each((x, y) => (y1 = Math.max(y1, y)));
  return y1;
};
const footRows = [];
let anchorBad = 0;
for (let r = 0; r < ROWS; r++)
  for (let c = 0; c < COLS; c++) {
    const low = lowest(cells[r][c].bodyOcc);
    footRows.push(low);
    let lowestAny = -1;
    for (let i = 0; i < CELL * CELL; i++) if (cells[r][c].color[i] !== null) lowestAny = Math.max(lowestAny, (i / CELL) | 0);
    const grounded = c <= 5;
    if (grounded ? low !== ANCHOR.y - 1 || lowestAny !== ANCHOR.y - 1 : low >= ANCHOR.y - 1 || low < ANCHOR.y - 8) anchorBad++;
  }
check('foot anchor: grounded frames (run, duck) touch row 59 in every skin; jump frames lift 1-7 px', anchorBad === 0, `bad=${anchorBad}`);
let footFwd = 0;
for (let r = 0; r < ROWS; r++)
  for (const c of [0, 2]) {
    const xs = [];
    cells[r][c].bodyOcc.each((x, y) => y === ANCHOR.y - 1 && xs.push(x));
    if (Math.max(...xs) > ANCHOR.x) footFwd++;
  }
check('contact frames plant the leading foot ahead of the anchor (faces right)', footFwd === ROWS * 2);

// ---- 6. animation: frames differ, and legs, arms and fabric move
const sig = (cell, tags, bob) => {
  const out = [];
  for (let i = 0; i < CELL * CELL; i++) if (tags.includes(cell.tag[i])) out.push(`${i % CELL},${((i / CELL) | 0) - bob}:${cell.color[i]}`);
  return out.sort().join('|');
};
const frameDiff = (a, b) => a.color.reduce((n, v, i) => n + (v !== b.color[i] ? 1 : 0), 0);
const animFail = [];
for (let r = 0; r < ROWS; r++) {
  const row = cells[r];
  const id = json.skins[r].id;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) if (frameDiff(row[i], row[j]) < 40) animFail.push(`${id} run ${i}/${j} too similar`);
  if (frameDiff(row[4], row[5]) < 20) animFail.push(`${id} duck frames too similar`);
  if (frameDiff(row[6], row[7]) < 40) animFail.push(`${id} jump rise/fall too similar`);
  for (const [part, tags] of [['legs', ['leg', 'foot']], ['arms', ['arm', 'hand']], ['fabric', ['fabric']]]) {
    const s = [0, 1, 2, 3].map((i) => sig(row[i], tags, row[i].pose.b));
    for (let i = 0; i < 4; i++) if (s[i] === s[(i + 1) % 4]) animFail.push(`${id} ${part} static between run ${i} and ${(i + 1) % 4}`);
    if (sig(row[4], tags, row[4].pose.b) === sig(row[5], tags, row[5].pose.b)) animFail.push(`${id} ${part} static in duck`);
    if (sig(row[6], tags, 0) === sig(row[7], tags, 0)) animFail.push(`${id} ${part} static in jump`);
  }
}
check('every skin animates: run/duck/jump frames distinct; legs, arms and fabric move in every cycle', animFail.length === 0, animFail.slice(0, 6).join('; '));

// ---- 7. faces read from the side, facing right
let faceBad = [];
for (let r = 0; r < ROWS; r++)
  for (let c = 0; c < COLS; c++) {
    const cell = cells[r][c], ref = cells[0][c];
    const eyes = cell.tag.filter((t) => t === 'eye').length, refEyes = ref.tag.filter((t) => t === 'eye').length;
    const { cx } = cell.pose.head;
    let eyeMinX = 99;
    cell.tag.forEach((t, i) => t === 'eye' && (eyeMinX = Math.min(eyeMinX, i % CELL)));
    if (eyes !== refEyes || eyes < 15 || eyeMinX <= cx) faceBad.push(`${r},${c}`);
  }
check('eye visible and unobstructed in every frame, on the front half of the head (faces right)', faceBad.length === 0, faceBad.slice(0, 5).join(' '));

// ---- 8. cosmetics stay clear of collision cues
const cosBad = [];
for (let r = 0; r < ROWS; r++)
  for (let c = 0; c < COLS; c++) {
    const cell = cells[r][c];
    const h = hb[COLUMNS[c].animation];
    for (let i = 0; i < CELL * CELL; i++) {
      if (cell.layer[i] === null || cell.layer[i] === 'body' || cell.bodyOcc.m[i]) continue;
      const x = i % CELL, y = (i / CELL) | 0;
      if (x > h.x + h.w - 1 + RULES.cosmeticAheadOfHitbox) cosBad.push(`${json.skins[r].id}/${c} ahead@${x},${y}`);
      if (y >= ANCHOR.y - RULES.cosmeticGroundClearance) cosBad.push(`${json.skins[r].id}/${c} ground@${x},${y}`);
      if (y < h.y - RULES.cosmeticMaxAboveHitbox) cosBad.push(`${json.skins[r].id}/${c} above@${x},${y}`);
    }
  }
check(`cosmetics never ahead of the hitbox, never within ${RULES.cosmeticGroundClearance}px of the ground, at most ${RULES.cosmeticMaxAboveHitbox}px above it`, cosBad.length === 0, `${cosBad.length} px: ${cosBad.slice(0, 6).join(' ')}`);

// ---- 9. skins are visibly distinct; royal has crown + cape; palette
const distBad = [];
for (let a = 0; a < ROWS; a++)
  for (let b = a + 1; b < ROWS; b++) {
    let n = 0, tot = 0;
    for (let i = 0; i < CELL * CELL; i++) {
      const A = cells[a][0].color[i], B = cells[b][0].color[i];
      if (A === null && B === null) continue;
      tot++;
      if (A === null || B === null) { n++; continue; }
      const x = hex2rgb(A), y = hex2rgb(B);
      if (Math.abs(x[0] - y[0]) + Math.abs(x[1] - y[1]) + Math.abs(x[2] - y[2]) > 60) n++;
    }
    if (n / tot < 0.12) distBad.push(`${ids[a]}~${ids[b]} ${(100 * n / tot).toFixed(1)}%`);
  }
check('every pair of skins differs in >= 12% of visible pixels (visibly distinct)', distBad.length === 0, distBad.slice(0, 6).join(' '));
const royal = cells[21][0];
let gold = 0, cape = 0;
royal.layer.forEach((l, i) => {
  if (l === 'front') {
    const [r, g, b] = hex2rgb(royal.color[i]);
    if (r > 150 && g > 110 && b < 90) gold++;
  }
  if (l === 'back' && royal.tag[i] === 'fabric') cape++;
});
check('royal row has a gold crown and a cape', gold >= 12 && cape >= 80, `crownGoldPx=${gold} capePx=${cape}`);

// ---- report
let fail = 0;
for (const r of results) {
  if (!r.ok) fail++;
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  [${r.detail}]` : ''}`);
}
console.log(`\n${results.length - fail}/${results.length} checks passed; frames=${cellCount.length}, opaque px/frame min=${Math.min(...cellCount)} max=${Math.max(...cellCount)}; foot rows=${[...new Set(footRows)].sort().join(',')}`);
process.exit(fail ? 1 : 0);
