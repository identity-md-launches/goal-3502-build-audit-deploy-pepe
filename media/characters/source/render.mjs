// Renders one 64x64 cell: shared body rig + skin palette + skin overlays + cosmetic layers.
import { CELL, COLUMNS, INK, Layer, Mask, R, landmarks, outline, paint, mix } from './rig.mjs';

const BODY_FILL_EXCLUDE = new Set(['outline', 'eye']);

function torsoMask(P) {
  const T = P.torso;
  const m = new Mask();
  if (T.kind === 'ellipse') m.ellipse(T.cx, T.cy, T.rx, T.ry);
  else m.round(T.x0, T.y0, T.x1, T.y1);
  return m;
}

function shadeTone(mask, x, y, big) {
  const bot = !mask.has(x, y + 1), back = !mask.has(x - 1, y), top = !mask.has(x, y - 1);
  if (bot || back) return 's';
  if (big && (!mask.has(x, y + 2) || !mask.has(x - 2, y))) return 's';
  if (top) return 'l';
  return 'b';
}

function drawArm(layer, P, arm, pal, far) {
  const [sx, sy] = P.shoulder;
  const up = new Mask().seg(sx, sy, arm.elbow[0], arm.elbow[1], 1.6);
  const fore = new Mask().seg(arm.elbow[0], arm.elbow[1], arm.hand[0], arm.hand[1], 1.4);
  const hand = new Mask().disc(arm.hand[0], arm.hand[1], 1.7);
  const all = up.clone().union(fore).union(hand);
  const o = { far, shadeMask: all };
  paint(layer, up, pal.sleeve === 'none' ? pal.skin : pal.top, 'arm', o);
  paint(layer, fore.clone().minus(up), pal.sleeve === 'long' ? pal.top : pal.skin, 'arm', o);
  paint(layer, hand.clone().minus(up), pal.hand || pal.skin, 'hand', { ...o, rim: false });
  if (!far) {
    // rim what the near arm overlaps so it reads in front of the body
    paint(layer, all, '#000000', undefined, { rim: true, clip: () => false });
  }
}

function drawLeg(layer, P, leg, pal, far) {
  const [hx, hy] = P.hip;
  const thigh = new Mask().seg(hx, hy, leg.knee[0], leg.knee[1], 2.1);
  const shin = new Mask().seg(leg.knee[0], leg.knee[1], leg.ankle[0], leg.ankle[1], 1.5);
  const foot = new Mask().seg(leg.ankle[0], leg.ankle[1], leg.toe[0], leg.toe[1], 1.5);
  const all = thigh.clone().union(shin).union(foot);
  const o = { far, shadeMask: all };
  paint(layer, thigh, pal.bottom, 'leg', o);
  paint(layer, shin.clone().minus(thigh), pal.pants === 'long' ? pal.bottom : pal.skin, 'leg', o);
  paint(layer, foot.clone().minus(shin).minus(thigh), pal.foot || pal.skin, 'foot', o);
  if (!far) paint(layer, all, '#000000', undefined, { rim: true, clip: () => false });
}

/** Shared body: identical geometry for every skin, only colours differ. */
export function drawBody(P, pal) {
  const L = landmarks(P);
  const { cx, cy, eye: E } = L;
  const body = new Layer();
  const T = P.torso;

  drawArm(body, P, P.arms.far, pal, true);
  drawLeg(body, P, P.legs.far, pal, true);

  // torso with a fluttering shirt hem (fabric)
  const tm = torsoMask(P);
  const top = R(pal.top), bottom = R(pal.bottom);
  const hemY = (x) => T.y1 - 3 + ((((x + P.t) % 4) + 4) % 4 < 2 ? 0 : 1) - (P.lift > 0 ? 1 : 0) + (P.lift < 0 ? 1 : 0);
  tm.each((x, y) => {
    const t = shadeTone(tm, x, y, true);
    const h = hemY(x);
    const c = y > h ? bottom[t] : y === h ? top.d : top[t];
    body.set(x, y, c, y >= T.y1 - 4 ? 'fabric' : 'torso', y > h ? bottom : top);
  });
  paint(body, tm, '#000000', undefined, { rim: true, clip: () => false });

  drawLeg(body, P, P.legs.near, pal, false);

  // head: far eye bulge behind, then skull + snout + near eye bulge
  const farBump = new Mask().disc(L.farEye.x, L.farEye.y, 4);
  paint(body, farBump, pal.skin, 'head', { far: true });
  const head = new Mask().ellipse(cx, cy, 11, 7.5).ellipse(cx + 6, cy + 1.5, 6.2, 5.5).disc(E.x, E.y, 5);
  paint(body, head, pal.skin, 'head', { big: true, rim: true });
  // pale throat below the mouth
  const throat = head.clone().filter((x, y) => y > cy + 3 && x > cx - 8);
  paint(body, throat, pal.belly || mix(pal.skin, '#f4f0c0', 0.55), 'head', { shadeMask: head, big: true });
  // grin line
  const mouth = new Mask().path([[cx + 11.5, cy + 2], [cx + 3, cy + 3], [cx - 2, cy + 2.5], [cx - 4, cy + 1]], 0.5);
  paint(body, mouth.and(head), pal.mouth || R(pal.skin).d, 'head', { flat: 'b' });
  // near eye: white with a flat upper lid, tall pupil looking forward, glint
  const white = new Mask().disc(E.x + 0.5, E.y - 0.5, 3.3).filter((x, y) => y >= E.y - 3);
  paint(body, white, pal.eyeW || '#f3f5ea', 'eye', { flat: 'b', rim: true });
  const pupil = new Mask().rect(E.x + 1, E.y - 2, E.x + 2, E.y);
  paint(body, pupil, pal.pupil || INK, 'eye', { flat: 'b' });
  body.set(E.x + 1, E.y - 2, pal.glint || '#ffffff', 'eye', null);

  drawArm(body, P, P.arms.near, pal, false);
  outline(body);
  return body;
}

/** Toolkit handed to each skin's detail/back/front functions. */
function kit(P, pal, body, back, front) {
  const L = landmarks(P);
  const fill = (tags) => {
    const m = new Mask();
    for (let i = 0; i < body.c.length; i++) {
      const t = body.t[i];
      if (body.c[i] === null || BODY_FILL_EXCLUDE.has(t)) continue;
      if (tags && !tags.includes(t)) continue;
      m.m[i] = 1;
    }
    return m;
  };
  return {
    P, L, pal, t: P.t, lift: P.lift, state: P.state, duck: P.state === 'duck', b: P.b,
    M: () => new Mask(),
    region: fill,
    /** recolour body pixels (never the outline or the eye) inside `mask`; shape is unchanged */
    body(mask, color, o = {}) {
      const clip = mask.clone().and(fill(o.tags));
      paint(body, clip, color, o.tag, { ...o, shadeMask: o.shadeMask || clip });
      return clip;
    },
    px(x, y, color, tags) {
      const i = y * CELL + x;
      if (x < 0 || y < 0 || x >= CELL || y >= CELL || body.c[i] === null || BODY_FILL_EXCLUDE.has(body.t[i])) return;
      if (tags && !tags.includes(body.t[i])) return;
      body.c[i] = color;
    },
    back(mask, color, tag = 'cosmetic', o = {}) {
      paint(back, mask, color, tag, o);
    },
    front(mask, color, tag = 'cosmetic', o = {}) {
      paint(front, mask, color, tag, o);
    },
    eyeRing() {
      // body pixels touching the eye (for glasses frames)
      const m = new Mask();
      for (let y = 0; y < CELL; y++)
        for (let x = 0; x < CELL; x++) {
          if (body.tag(x, y) === 'eye' || !body.has(x, y)) continue;
          if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => body.tag(x + dx, y + dy) === 'eye')) m.add(x, y);
        }
      return m;
    },
  };
}

/**
 * Render one cell. Returns flat arrays of colour (hex|null), tag and layer ('body'|'back'|'front'|null),
 * plus the body-only occupancy used by the silhouette checks.
 */
export function renderCell(skin, col) {
  const P = COLUMNS[col].pose;
  const pal = skin.pal;
  const body = drawBody(P, pal);
  const bodyOcc = body.occupancy();
  const back = new Layer(), front = new Layer();
  const k = kit(P, pal, body, back, front);
  if (skin.detail) skin.detail(k);
  if (skin.back) skin.back(k);
  if (skin.front) skin.front(k);
  if (back.occupancy().count()) outline(back);
  if (front.occupancy().count()) outline(front);
  const n = CELL * CELL;
  const color = new Array(n).fill(null), tag = new Array(n).fill(null), layer = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (front.c[i] !== null && body.t[i] !== 'eye') {
      color[i] = front.c[i];
      tag[i] = front.t[i] === 'outline' ? 'cosmetic-outline' : front.t[i];
      layer[i] = 'front';
    } else if (body.c[i] !== null) {
      color[i] = body.c[i];
      tag[i] = body.t[i];
      layer[i] = 'body';
    } else if (back.c[i] !== null) {
      color[i] = back.c[i];
      tag[i] = back.t[i] === 'outline' ? 'cosmetic-outline' : back.t[i];
      layer[i] = 'back';
    }
  }
  return { color, tag, layer, bodyOcc, pose: P };
}
