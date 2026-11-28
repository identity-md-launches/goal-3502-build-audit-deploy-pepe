// PEPE RUN character rig: pixel primitives, the shared body rig and the 8 frame poses.
// Everything here is shared by every skin, so silhouettes, contact poses and hitboxes are identical.

export const CELL = 64;
export const COLS = 8;
export const ANCHOR = { x: 32, y: 60 }; // ground line: grounded feet end on row y = 59
export const INK = '#0b120c';
const SHADOW_TINT = '#173040';
const LIGHT_TINT = '#f2ffc4';

// ---------------------------------------------------------------- colour helpers
export function hex2rgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgb2hex(c) {
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
export function mix(a, b, t) {
  const A = hex2rgb(a), B = hex2rgb(b);
  return rgb2hex(A.map((v, i) => v + (B[i] - v) * t));
}
/** Four-tone ramp: d (ink shadow), s (shade), b (base), l (light). */
export function ramp(base) {
  return {
    d: mix(mix(base, SHADOW_TINT, 0.4), INK, 0.5),
    s: mix(base, SHADOW_TINT, 0.36),
    b: base,
    l: mix(base, LIGHT_TINT, 0.36),
  };
}
const RAMP_CACHE = new Map();
export function R(c) {
  if (typeof c !== 'string') return c;
  if (!RAMP_CACHE.has(c)) RAMP_CACHE.set(c, ramp(c));
  return RAMP_CACHE.get(c);
}

// ---------------------------------------------------------------- masks
export class Mask {
  constructor() {
    this.m = new Uint8Array(CELL * CELL);
  }
  has(x, y) {
    return x >= 0 && y >= 0 && x < CELL && y < CELL && this.m[y * CELL + x] === 1;
  }
  add(x, y) {
    if (x >= 0 && y >= 0 && x < CELL && y < CELL) this.m[y * CELL + x] = 1;
    return this;
  }
  del(x, y) {
    if (x >= 0 && y >= 0 && x < CELL && y < CELL) this.m[y * CELL + x] = 0;
    return this;
  }
  ellipse(cx, cy, rx, ry) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.0001) this.add(x, y);
      }
    return this;
  }
  disc(cx, cy, r) {
    return this.ellipse(cx, cy, r, r);
  }
  rect(x0, y0, x1, y1) {
    for (let y = Math.round(y0); y <= Math.round(y1); y++) for (let x = Math.round(x0); x <= Math.round(x1); x++) this.add(x, y);
    return this;
  }
  round(x0, y0, x1, y1) {
    this.rect(x0 + 2, y0, x1 - 2, y1).rect(x0, y0 + 2, x1, y1 - 2).rect(x0 + 1, y0 + 1, x1 - 1, y1 - 1);
    return this;
  }
  seg(x0, y0, x1, y1, r) {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 3));
    for (let i = 0; i <= n; i++) {
      const px = x0 + ((x1 - x0) * i) / n, py = y0 + ((y1 - y0) * i) / n;
      for (let y = Math.floor(py - r); y <= Math.ceil(py + r); y++)
        for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++)
          if ((x - px) ** 2 + (y - py) ** 2 <= r * r + 0.0001) this.add(x, y);
    }
    return this;
  }
  path(pts, r) {
    for (let i = 0; i + 1 < pts.length; i++) this.seg(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r);
    return this;
  }
  poly(pts) {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++)
      for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const [xi, yi] = pts[i], [xj, yj] = pts[j];
          if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        if (inside) this.add(x, y);
      }
    return this;
  }
  union(o) {
    for (let i = 0; i < this.m.length; i++) if (o.m[i]) this.m[i] = 1;
    return this;
  }
  minus(o) {
    for (let i = 0; i < this.m.length; i++) if (o.m[i]) this.m[i] = 0;
    return this;
  }
  and(o) {
    for (let i = 0; i < this.m.length; i++) if (!o.m[i]) this.m[i] = 0;
    return this;
  }
  filter(fn) {
    for (let i = 0; i < this.m.length; i++) if (this.m[i] && !fn(i % CELL, (i / CELL) | 0)) this.m[i] = 0;
    return this;
  }
  each(fn) {
    for (let i = 0; i < this.m.length; i++) if (this.m[i]) fn(i % CELL, (i / CELL) | 0);
  }
  count() {
    let n = 0;
    for (const v of this.m) n += v;
    return n;
  }
  clone() {
    const c = new Mask();
    c.m.set(this.m);
    return c;
  }
}

// ---------------------------------------------------------------- layers
export class Layer {
  constructor() {
    this.c = new Array(CELL * CELL).fill(null); // hex colour
    this.t = new Array(CELL * CELL).fill(null); // part tag
    this.r = new Array(CELL * CELL).fill(null); // ramp the pixel came from (for rim shading)
  }
  has(x, y) {
    return x >= 0 && y >= 0 && x < CELL && y < CELL && this.c[y * CELL + x] !== null;
  }
  set(x, y, c, t, r) {
    if (x < 0 || y < 0 || x >= CELL || y >= CELL) return;
    const i = y * CELL + x;
    this.c[i] = c;
    if (t !== undefined) this.t[i] = t;
    if (r !== undefined) this.r[i] = r;
  }
  tag(x, y) {
    return x >= 0 && y >= 0 && x < CELL && y < CELL ? this.t[y * CELL + x] : null;
  }
  occupancy() {
    const m = new Mask();
    for (let i = 0; i < this.c.length; i++) if (this.c[i] !== null) m.m[i] = 1;
    return m;
  }
}

/** Pick the shading tone of a pixel of `mask`: light from the upper front (right). */
function tone(mask, x, y, o) {
  if (o.flat) return o.flat;
  const bot = !mask.has(x, y + 1), back = !mask.has(x - 1, y), top = !mask.has(x, y - 1);
  let t = 'b';
  if (bot || back) t = 's';
  else if (o.big && (!mask.has(x, y + 2) || !mask.has(x - 2, y))) t = 's';
  else if (top && !o.noLight) t = 'l';
  else if (o.big && !o.noLight && !mask.has(x + 1, y) && !mask.has(x, y - 2)) t = 'l';
  if (o.far) t = { b: 's', s: 'd', l: 'b', d: 'd' }[t];
  return t;
}

/** Paint a mask onto a layer with automatic shading. o.rim darkens what it overlaps around its edge. */
export function paint(layer, mask, color, tag, o = {}) {
  const r = R(color);
  const shapeMask = o.shadeMask || mask;
  mask.each((x, y) => {
    if (o.clip && !o.clip(x, y)) return;
    layer.set(x, y, r[tone(shapeMask, x, y, o)], tag, r);
  });
  if (o.rim) {
    mask.each((x, y) => {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (mask.has(nx, ny) || !layer.has(nx, ny)) continue;
        const i = ny * CELL + nx;
        if (layer.t[i] === 'outline' || layer.t[i] === 'eye') continue;
        const nr = layer.r[i];
        layer.c[i] = nr ? nr.d : INK;
      }
    });
  }
}

/** 1px ink outline around everything on the layer (4-connected), tagged 'outline'. */
export function outline(layer, color = INK) {
  const occ = layer.occupancy();
  const add = [];
  for (let y = 0; y < CELL; y++)
    for (let x = 0; x < CELL; x++) {
      if (occ.has(x, y)) continue;
      if (occ.has(x + 1, y) || occ.has(x - 1, y) || occ.has(x, y + 1) || occ.has(x, y - 1)) add.push([x, y]);
    }
  for (const [x, y] of add) layer.set(x, y, color, 'outline', null);
}

// ---------------------------------------------------------------- poses
// Coordinates are cell pixels. Feet are absolute (they touch the ground); the upper body moves with `b` (bob).
const LEG = {
  plant: { knee: [34, 50], ankle: [36, 56], toe: [41, 57] }, // forward foot striking the ground
  toeoff: { knee: [26, 51], ankle: [22, 54], toe: [19, 56] }, // rear foot leaving the ground
  support: { knee: [31, 51], ankle: [31, 56], toe: [35, 57] }, // foot under the body
  recover: { knee: [35, 48], ankle: [30, 52], toe: [33, 53] }, // swing leg passing forward
};
const ARM = {
  fwd: { elbow: [35, 41], hand: [38, 37] },
  back: { elbow: [26, 40], hand: [23, 43] },
  midF: { elbow: [31, 42], hand: [34, 41] },
  midB: { elbow: [29, 42], hand: [27, 44] },
};
const lift = (p, b) => [p[0], p[1] + b];
function armAt(a, b) {
  return { elbow: lift(a.elbow, b), hand: lift(a.hand, b) };
}

function runPose(i) {
  const b = [0, -1, 0, -1][i];
  const legs = [
    { near: LEG.plant, far: LEG.toeoff },
    { near: LEG.support, far: LEG.recover },
    { near: LEG.toeoff, far: LEG.plant },
    { near: LEG.recover, far: LEG.support },
  ][i];
  const arms = [
    { near: ARM.back, far: ARM.fwd },
    { near: ARM.midF, far: ARM.midB },
    { near: ARM.fwd, far: ARM.back },
    { near: ARM.midB, far: ARM.midF },
  ][i];
  return {
    state: 'run', b, t: i, lift: 0,
    head: { cx: 34, cy: 26 + b },
    torso: { kind: 'round', x0: 25, y0: 33 + b, x1: 36, y1: 46 + b },
    hip: [30, 45 + b],
    shoulder: [31, 36 + b],
    legs: { near: legs.near, far: legs.far },
    arms: { near: armAt(arms.near, b), far: armAt(arms.far, b) },
  };
}

function duckPose(i) {
  const b = i; // 0 / 1: the crouched body bobs one pixel while scuttling
  const legs = [
    { near: { knee: [32, 54], ankle: [30, 57], toe: [34, 57] }, far: { knee: [22, 54], ankle: [21, 57], toe: [25, 57] } },
    { near: { knee: [30, 54], ankle: [27, 57], toe: [31, 57] }, far: { knee: [25, 54], ankle: [24, 57], toe: [28, 57] } },
  ][i];
  const arms = [
    { near: { elbow: [34, 52], hand: [38, 53] }, far: { elbow: [32, 52], hand: [35, 54] } },
    { near: { elbow: [33, 53], hand: [36, 55] }, far: { elbow: [33, 52], hand: [37, 53] } },
  ][i];
  return {
    state: 'duck', b, t: i * 2, lift: 0,
    head: { cx: 37, cy: 44 + b },
    torso: { kind: 'ellipse', cx: 28, cy: 49 + b, rx: 8.5, ry: 5.5, x0: 20, y0: 44 + b, x1: 36, y1: 54 + b },
    hip: [26, 52 + b],
    shoulder: [31, 48 + b],
    legs,
    arms,
  };
}

function jumpPose(kind) {
  const b = -2;
  const rise = kind === 'rise';
  return {
    state: rise ? 'jumpRise' : 'jumpFall', b, t: rise ? 1 : 3, lift: rise ? -1 : 1,
    head: { cx: 34, cy: 26 + b },
    torso: { kind: 'round', x0: 25, y0: 33 + b, x1: 36, y1: 46 + b },
    hip: [30, 45 + b],
    shoulder: [31, 36 + b],
    legs: rise
      ? { near: { knee: [36, 47], ankle: [33, 51], toe: [37, 52] }, far: { knee: [27, 49], ankle: [23, 53], toe: [21, 56] } }
      : { near: { knee: [33, 50], ankle: [35, 54], toe: [39, 55] }, far: { knee: [28, 50], ankle: [27, 55], toe: [30, 56] } },
    arms: rise
      ? { near: { elbow: [35, 38], hand: [39, 35] }, far: { elbow: [27, 39], hand: [24, 42] } }
      : { near: { elbow: [27, 36], hand: [24, 33] }, far: { elbow: [36, 36], hand: [39, 33] } },
  };
}

export const COLUMNS = [
  { col: 0, name: 'run-1', animation: 'run', pose: runPose(0), contact: 'right foot strike' },
  { col: 1, name: 'run-2', animation: 'run', pose: runPose(1), contact: 'right foot support, left leg passing' },
  { col: 2, name: 'run-3', animation: 'run', pose: runPose(2), contact: 'left foot strike' },
  { col: 3, name: 'run-4', animation: 'run', pose: runPose(3), contact: 'left foot support, right leg passing' },
  { col: 4, name: 'duck-1', animation: 'duck', pose: duckPose(0), contact: 'crouched, both feet down' },
  { col: 5, name: 'duck-2', animation: 'duck', pose: duckPose(1), contact: 'crouched, feet shuffled' },
  { col: 6, name: 'jump-rise', animation: 'jumpRise', pose: jumpPose('rise'), contact: 'airborne, rising' },
  { col: 7, name: 'jump-fall', animation: 'jumpFall', pose: jumpPose('fall'), contact: 'airborne, falling, legs reaching for landing' },
];

// Derived landmarks every skin decorates relative to.
export function landmarks(P) {
  const { cx, cy } = P.head;
  return {
    cx, cy,
    eye: { x: cx + 4, y: cy - 6 }, // near (visible) eye bulge centre
    farEye: { x: cx - 3, y: cy - 5 },
    top: cy - 8, // top of the skull between the eye bulges
    back: cx - 11, // back of the head
    front: cx + 12, // snout tip
    T: P.torso,
  };
}

/** Fabric flutter helper: deterministic wave per frame phase t (0..3) and point index k. */
export function wv(t, k, amp) {
  return Math.round(Math.sin(((t + k * 0.7) * Math.PI) / 2) * amp);
}
