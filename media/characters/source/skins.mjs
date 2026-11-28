// The 22 PEPE RUN skins, one atlas row each. Row order and ids are the contract the canvas client uses.
// A skin may only (1) recolour the shared body, (2) paint body-clipped details, (3) add cosmetic layers
// behind (`back`) or in front (`front`) of the body. Geometry of the body itself never changes.
import { wv } from './rig.mjs';

const GOLD = '#d9aa2e';
const LIME = '#9be83a';
const NEON = '#b6ff2e';
const FROG = '#56a63a';

const T_ = (k) => k.L.T;

/** cape/cloak polygon hanging from the shoulders and streaming back */
function capeMask(k, len, drop, jag = false) {
  const T = T_(k), t = k.t, lf = k.lift;
  const d = k.duck ? Math.round(drop * 0.45) : drop;
  const sx = T.x0 + 3, sy = T.y0 + 1;
  const pts = [
    [sx + 3, sy - 1],
    [sx - 2, sy - 2],
    [sx - len * 0.5, sy + 1 + wv(t, 0, 1) - lf * 2],
    [sx - len, sy + d * 0.45 + wv(t, 1, 2) - lf * 4],
    [sx - len + 2 + wv(t, 2, 1), sy + d + wv(t, 2, 1) - lf * 3],
  ];
  if (jag) pts.push([sx - len * 0.7, sy + d - 3 + wv(t, 3, 1) - lf * 2], [sx - len * 0.55, sy + d - 1 + wv(t, 3, 1) - lf * 2]);
  pts.push([sx - len * 0.4, sy + d - 1 + wv(t, 3, 1) - lf], [sx + 1, sy + d - 4]);
  return k.M().poly(pts);
}
function edgeOf(m, fn) {
  return m.clone().filter(fn);
}

export const SKINS = [
  // ---------------------------------------------------------------- row 0
  {
    id: 'classic', name: 'Classic', tier: 'free',
    blurb: 'The original green runner: black arcade tee with a lime bolt, bare frog feet.',
    pal: { skin: FROG, top: '#17191f', bottom: '#2a3142', sleeve: 'short' },
    detail(k) {
      const { x0, y0 } = T_(k);
      const bolt = k.M();
      for (const [dx, dy] of [[7, 3], [6, 4], [5, 5], [6, 5], [7, 5], [6, 6], [5, 7]]) bolt.add(x0 + dx, y0 + dy);
      k.body(bolt, LIME, { tags: ['torso'], flat: 'b' });
    },
  },
  // ---------------------------------------------------------------- rows 1-4: named premium skins
  {
    id: 'ninja', name: 'Ninja', tier: 'permanent',
    blurb: 'Ink-black hood and gi with an eye window, lime headband and sash; the headband tails stream behind.',
    pal: { skin: '#4c9a3c', top: '#1d2128', bottom: '#1d2128', foot: '#1d2128', hand: '#2b303a', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { cx, cy, eye: E, back } = k.L;
      const head = k.region(['head']);
      const hood = head.clone().minus(k.M().ellipse(E.x + 1, E.y + 0.5, 6, 3.6));
      k.body(hood, '#1d2128', { tags: ['head'] });
      k.body(k.M().rect(back - 1, cy - 5, cx - 1, cy - 4), LIME, { tags: ['head'] });
      const { x0, x1, y1 } = T_(k);
      k.body(k.M().rect(x0, y1 - 5, x1, y1 - 4), LIME, { tags: ['torso', 'fabric'] });
    },
    back(k) {
      const { cy, back } = k.L, t = k.t, lf = k.lift;
      k.back(k.M().path([[back + 1, cy - 4.5], [back - 4, cy - 4 + wv(t, 0, 1) - lf], [back - 9, cy - 3 + wv(t, 1, 2) - lf * 2]], 0.9), LIME, 'fabric');
      k.back(k.M().path([[back + 1, cy - 3.5], [back - 3, cy - 1 + wv(t, 2, 1)], [back - 7, cy + 1 + wv(t, 3, 2) - lf]], 0.8), LIME, 'fabric');
    },
  },
  {
    id: 'cyber', name: 'Cyber', tier: 'permanent',
    blurb: 'Teal chrome skin, neon visor, circuit-traced jacket and a glowing data cable.',
    pal: { skin: '#3ec29a', top: '#161a30', bottom: '#161a30', foot: '#e6ebf5', sleeve: 'long', pants: 'long', eyeW: '#9ffcff', pupil: '#ff38d4', mouth: '#0f3a30' },
    detail(k) {
      const { eye: E, front } = k.L;
      k.body(k.M().rect(E.x - 6, E.y - 1, front, E.y + 1), '#26d8ff', { tags: ['head'], flat: 'b' });
      const { x0, y0, x1, y1 } = T_(k);
      const trace = k.M().rect(x0 + 4, y0 + 3, x0 + 4, y1 - 6).rect(x0 + 4, y0 + 3, x0 + 8, y0 + 3).rect(x0 + 8, y0 + 3, x0 + 8, y0 + 5);
      k.body(trace, NEON, { tags: ['torso'], flat: 'b' });
      k.px(x1 - 2, y0 + 4, k.t % 2 ? '#ff38d4' : '#26d8ff', ['torso']);
    },
    back(k) {
      const { cy, back } = k.L, t = k.t, lf = k.lift;
      const end = [back - 8, cy + wv(t, 1, 2) - lf * 2];
      k.back(k.M().path([[back + 1, cy - 2], [back - 4, cy + 1 + wv(t, 0, 1)], end], 0.9), '#3a4466', 'fabric');
      k.back(k.M().disc(end[0], end[1], 1.2), '#26d8ff', 'fabric', { flat: 'b' });
    },
  },
  {
    id: 'illuminati', name: 'Illuminati', tier: 'permanent',
    blurb: 'Midnight robe with a gold all-seeing triangle, a small gold pyramid cap and robe tails.',
    pal: { skin: FROG, top: '#17141f', bottom: '#17141f', foot: '#2b2335', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { x0, y0 } = T_(k);
      const tri = k.M().poly([[x0 + 6.5, y0 + 2.5], [x0 + 2.5, y0 + 9.5], [x0 + 10.5, y0 + 9.5]]);
      k.body(tri, GOLD, { tags: ['torso'] });
      k.px(x0 + 6, y0 + 7, '#0b120c', ['torso']);
      k.px(x0 + 7, y0 + 7, '#0b120c', ['torso']);
    },
    front(k) {
      const { cx, cy } = k.L;
      k.front(k.M().poly([[cx - 9.5, cy - 7.5], [cx - 4, cy - 14.5], [cx + 1.5, cy - 7.5]]), GOLD);
      k.front(k.M().rect(cx - 5, cy - 10, cx - 3, cy - 10), '#f6f1dc', 'cosmetic', { flat: 'b' });
      k.front(k.M().add(cx - 4, cy - 10), '#0b120c', 'cosmetic', { flat: 'b' });
    },
    back(k) {
      const { x0, y1 } = T_(k), t = k.t, lf = k.lift;
      const m = k.M().poly([[x0 + 2, y1 - 7], [x0 - 4 + wv(t, 0, 1), y1 - 4 - lf], [x0 - 6 + wv(t, 1, 1), y1 - 1 - lf * 2], [x0 + 1, y1 - 1]]);
      k.back(m, '#241d31', 'fabric');
      k.back(edgeOf(m, (x, y) => !m.has(x - 1, y) || !m.has(x, y + 1)), GOLD, 'fabric', { flat: 'b' });
    },
  },
  {
    id: 'dragon', name: 'Dragon', tier: 'permanent',
    blurb: 'Emerald scales, gold belly plates, bone horns, crimson wings that flap and a swishing tail.',
    pal: { skin: '#2f8f4a', top: '#2f8f4a', bottom: '#2f8f4a', sleeve: 'none', belly: '#d9b452' },
    detail(k) {
      const { x1 } = T_(k);
      const scales = k.region(['head', 'torso', 'arm', 'leg']).filter((x, y) => (x + 2 * y) % 5 === 0 && y % 2 === 0);
      k.body(scales, '#1f6a38', { flat: 'b' });
      const belly = k.region(['torso', 'fabric']).filter((x) => x >= x1 - 4);
      k.body(belly, '#d9b452', {});
      k.body(belly.clone().filter((x, y) => y % 3 === 0), '#a8822c', { flat: 'b' });
    },
    front(k) {
      const { cx, cy } = k.L;
      k.front(k.M().path([[cx - 6, cy - 6], [cx - 10, cy - 9], [cx - 14, cy - 10]], 1.2), '#ece0b0');
      k.front(k.M().path([[cx - 2, cy - 8], [cx - 4, cy - 12], [cx - 8, cy - 14]], 1.0), '#ece0b0');
    },
    back(k) {
      const T = T_(k), t = k.t, lf = k.lift;
      const [hx, hy] = k.P.hip;
      const bx = hx - 3, by = hy - (k.duck ? 4 : 2);
      const p1 = [bx - 5, by + 1 + wv(t, 0, 1)], p2 = [bx - 10, by - 1 + wv(t, 1, 2)], p3 = [bx - 13, by - 5 + wv(t, 2, 2) - lf];
      k.back(k.M().seg(bx, by, p1[0], p1[1], 2.2).seg(p1[0], p1[1], p2[0], p2[1], 1.7).seg(p2[0], p2[1], p3[0], p3[1], 1.1), '#2f8f4a', 'fabric');
      k.back(k.M().poly([[p3[0] - 2, p3[1] - 2], [p3[0] + 1, p3[1] - 2], [p3[0] - 1, p3[1] + 2]]), GOLD, 'fabric');
      const flap = [-2, 0, 2, 0][t] - lf * 2;
      const wing = k.M().poly([[T.x0 + 3, T.y0 + 2], [T.x0 - 3, T.y0 - 4 + flap], [T.x0 - 9, T.y0 - 2 + flap], [T.x0 - 7, T.y0 + 3 + Math.round(flap / 2)], [T.x0 - 2, T.y0 + 7]]);
      k.back(wing, '#b8402c', 'fabric');
      k.back(k.M().path([[T.x0 + 1, T.y0 + 2], [T.x0 - 5, T.y0 - 1 + flap]], 0.5), '#6e1e14', 'fabric', { flat: 'b' });
    },
  },
  // ---------------------------------------------------------------- rows 5-20: sixteen more permanent skins
  {
    id: 'pirate', name: 'Pirate', tier: 'permanent',
    blurb: 'Red polka-dot bandana with flapping knot tails, striped shirt, gold earring and boots.',
    pal: { skin: FROG, top: '#ece6d4', bottom: '#3b2a1f', foot: '#2a1a12', sleeve: 'short' },
    detail(k) {
      const { cx, cy, back } = k.L;
      const { x0, x1, y0, y1 } = T_(k);
      k.body(k.region(['torso', 'fabric']).filter((x, y) => (y - y0) % 3 === 2 && y < y1 - 3), '#23304d', { flat: 'b' });
      k.body(k.M().rect(x0, y1 - 4, x1, y1 - 3), '#4a3020', { tags: ['torso', 'fabric'] });
      k.px(x1 - 3, y1 - 4, GOLD);
      const band = k.region(['head']).filter((x, y) => y <= cy - 4 && x <= cx + 1);
      k.body(band, '#c8342b', {});
      k.body(band.clone().filter((x, y) => (x + y) % 4 === 0 && (x - y) % 8 === 0), '#f2e2d2', { flat: 'b' });
      k.px(cx - 6, cy + 3, GOLD);
      k.px(cx - 6, cy + 4, '#8a6a1c');
      void back;
    },
    back(k) {
      const { cy, back } = k.L, t = k.t, lf = k.lift;
      k.back(k.M().path([[back + 1, cy - 5], [back - 3, cy - 3 + wv(t, 0, 1)], [back - 6, cy - 1 + wv(t, 1, 2) - lf]], 1.1), '#c8342b', 'fabric');
      k.back(k.M().path([[back + 1, cy - 4], [back - 2, cy + wv(t, 2, 1)], [back - 4, cy + 2 + wv(t, 3, 1) - lf]], 1.0), '#a82a22', 'fabric');
    },
  },
  {
    id: 'astronaut', name: 'Astronaut', tier: 'permanent',
    blurb: 'White pressure suit, chest control panel, life-support pack with a whipping antenna.',
    pal: { skin: FROG, top: '#e4e9ee', bottom: '#e4e9ee', foot: '#a5afb9', hand: '#cdd4dc', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { x0, y0 } = T_(k);
      k.body(k.M().rect(x0, y0, x0 + 12, y0 + 1), '#8a95a3', { tags: ['torso'] });
      k.body(k.M().rect(x0 + 5, y0 + 4, x0 + 8, y0 + 6), '#3a4452', { tags: ['torso'], flat: 'b' });
      k.px(x0 + 6, y0 + 5, k.t % 2 ? LIME : '#2a5a2a', ['torso']);
      k.px(x0 + 7, y0 + 5, k.t % 2 ? '#5a4a1a' : GOLD, ['torso']);
    },
    back(k) {
      const T = T_(k), t = k.t;
      k.back(k.M().round(T.x0 - 5, T.y0 + 1, T.x0 + 2, T.y0 + (k.duck ? 7 : 9)), '#c9d1da', 'cosmetic');
      const tip = [T.x0 - 4 + wv(t, 0, 1) - (k.lift > 0 ? 1 : 0), T.y0 - 6 + (k.lift < 0 ? 1 : 0)];
      k.back(k.M().seg(T.x0 - 3, T.y0 + 1, tip[0], tip[1], 0.6), '#8a95a3', 'fabric', { flat: 'b' });
      k.back(k.M().disc(tip[0], tip[1], 1), t % 2 ? GOLD : LIME, 'fabric', { flat: 'b' });
    },
  },
  {
    id: 'viking', name: 'Viking', tier: 'permanent',
    blurb: 'Steel horned helm, leather tunic, bare arms and a shaggy fur cloak.',
    pal: { skin: FROG, top: '#6e4a2c', bottom: '#48525c', foot: '#3b2a1c', sleeve: 'none', pants: 'long' },
    detail(k) {
      const { cx, cy } = k.L;
      const { x0, x1, y0, y1 } = T_(k);
      k.body(k.M().rect(x0, y0, x1, y0 + 1), '#a08c6c', { tags: ['torso'] });
      k.body(k.M().rect(x0, y1 - 5, x1, y1 - 4), '#3a2616', { tags: ['torso', 'fabric'] });
      const helm = k.region(['head']).filter((x, y) => y <= cy - 4 && x <= cx + 1);
      k.body(helm, '#9aa4ae', {});
      k.body(helm.clone().filter((x, y) => y === cy - 4), '#5a646e', { flat: 'b' });
    },
    front(k) {
      const { cx, cy } = k.L;
      k.front(k.M().path([[cx - 6, cy - 6], [cx - 9, cy - 10], [cx - 8, cy - 14]], 1.3), '#ece2c2');
      k.front(k.M().path([[cx - 1, cy - 8], [cx, cy - 12], [cx + 2, cy - 14]], 1.0), '#d8ccaa');
    },
    back(k) {
      k.back(capeMask(k, 11, 12, true), '#8a7458', 'fabric');
    },
  },
  {
    id: 'wizard', name: 'Wizard', tier: 'permanent',
    blurb: 'Indigo star robe and a tall floppy hat with a gold band whose tip sways.',
    pal: { skin: FROG, top: '#2c3c8c', bottom: '#2c3c8c', foot: '#2c3c8c', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { x0, y0 } = T_(k);
      for (const [dx, dy] of [[3, 3], [8, 7], [4, 10], [10, 2]]) k.px(x0 + dx, y0 + dy, '#f0d060', ['torso', 'fabric']);
    },
    front(k) {
      const { cx, cy } = k.L;
      const sway = wv(k.t, 0, 1) + k.lift;
      k.front(k.M().ellipse(cx - 5, cy - 8, 6, 1.3), '#24327a');
      const cone = k.M().poly([[cx - 9.5, cy - 8], [cx - 0.5, cy - 8], [cx - 3 + sway, cy - 13], [cx - 6 + sway, cy - 13.5]]);
      k.front(cone, '#2c3c8c');
      k.front(k.M().rect(cx - 9, cy - 10, cx - 1, cy - 9).and(cone), GOLD, 'cosmetic', { flat: 'b' });
      k.front(k.M().path([[cx - 4 + sway, cy - 13], [cx - 8 + sway, cy - 16], [cx - 11 + sway * 2, cy - 14]], 1.0), '#2c3c8c', 'fabric');
    },
  },
  {
    id: 'punk', name: 'Punk', tier: 'permanent',
    blurb: 'Neon lime mohawk that bounces, studded black leather jacket, ripped jeans.',
    pal: { skin: FROG, top: '#1b1b1d', bottom: '#2b3d70', foot: '#121214', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { x0, y0 } = T_(k);
      for (let i = 0; i < 4; i++) k.px(x0 + 2 + i * 2, y0 + 1, '#c8ccd2', ['torso']);
      k.body(k.region(['leg']).filter((x, y) => (x * 7 + y * 3) % 11 === 0), FROG, { flat: 'l' });
    },
    front(k) {
      const { cx, cy } = k.L;
      const bounce = (k.t % 2 ? -1 : 0) - k.lift;
      for (let i = 0; i < 4; i++) {
        const bx = cx - 9 + i * 2.4, by = cy - 6.5 - (i > 1 ? 1 : 0);
        const h = 4 + (i % 2) + (i === 1 || i === 2 ? bounce : 0);
        k.front(k.M().poly([[bx - 1, by + 1], [bx + 2, by + 1], [bx - 1.5, by - h]]), NEON, 'fabric');
      }
    },
  },
  {
    id: 'zombie', name: 'Zombie', tier: 'permanent',
    blurb: 'Grey-green undead skin, stitched head, red pinprick eye, torn shirt with a trailing rag.',
    pal: { skin: '#8ea47c', top: '#6a5640', bottom: '#3c3f52', sleeve: 'short', eyeW: '#ebe4a8', pupil: '#9a1f1f', mouth: '#3a2a2a', belly: '#b7c2a2' },
    detail(k) {
      const { cx, cy } = k.L;
      const st = k.M().rect(cx - 8, cy - 2, cx - 3, cy - 2);
      for (let x = cx - 8; x <= cx - 3; x += 2) st.add(x, cy - 3).add(x, cy - 1);
      k.body(st, '#2a2a2a', { tags: ['head'], flat: 'b' });
      k.body(k.region(['torso', 'fabric']).filter((x, y) => (x * 5 + y * 3) % 13 === 0), '#8ea47c', { flat: 's' });
    },
    back(k) {
      const T = T_(k), t = k.t, lf = k.lift;
      const o = k.duck ? 3 : 0;
      k.back(k.M().path([[T.x0 + 1, T.y0 + 6 - o], [T.x0 - 3, T.y0 + 8 - o + wv(t, 0, 1)], [T.x0 - 6, T.y0 + 7 - o + wv(t, 1, 2) - lf]], 1.0), '#6a5640', 'fabric');
    },
  },
  {
    id: 'pharaoh', name: 'Pharaoh', tier: 'permanent',
    blurb: 'Gold-and-lapis striped headdress with a swaying lappet, jewelled collar, white linen.',
    pal: { skin: FROG, top: '#ebe3c6', bottom: '#ebe3c6', foot: '#c89a32', sleeve: 'none' },
    detail(k) {
      const { cx, cy } = k.L;
      const { x0, x1, y0 } = T_(k);
      k.body(k.M().rect(x0, y0, x1, y0 + 3), GOLD, { tags: ['torso'] });
      k.body(k.M().rect(x0, y0 + 1, x1, y0 + 1).rect(x0, y0 + 3, x1, y0 + 3), '#2a4fa8', { tags: ['torso'], flat: 'b' });
      const nemes = k.region(['head']).filter((x, y) => y <= cy - 3 && x <= cx + 1);
      k.body(nemes, GOLD, {});
      k.body(nemes.clone().filter((x, y) => y % 2 === 0), '#2a4fa8', {});
    },
    back(k) {
      const { cy, back } = k.L, t = k.t, lf = k.lift;
      const m = k.M().poly([[back + 3, cy - 6], [back - 2, cy - 4 + wv(t, 0, 1) - lf], [back - 3 + wv(t, 1, 1), cy + 5 - lf], [back + 2, cy + 6]]);
      k.back(m, '#2a4fa8', 'fabric');
      k.back(m.clone().filter((x, y) => y % 2 === 0), GOLD, 'fabric', { shadeMask: m });
    },
  },
  {
    id: 'knight', name: 'Knight', tier: 'permanent',
    blurb: 'Full steel helm with an eye slit, lime tabard with a gold stripe, and a streaming red plume.',
    pal: { skin: FROG, top: '#9ba6b1', bottom: '#7a8591', foot: '#66717d', hand: '#8a95a1', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { cy, eye: E, front } = k.L;
      const helm = k.region(['head']).minus(k.M().ellipse(E.x + 1, E.y + 0.5, 5.5, 2.6));
      k.body(helm, '#a7b1bb', { tags: ['head'] });
      for (const [x, y] of [[front - 2, cy + 1], [front - 4, cy + 1], [front - 3, cy + 3]]) k.px(x, y, '#2c333a', ['head']);
      const { x0, x1, y0, y1 } = T_(k);
      k.body(k.M().rect(x0 + 3, y0 + 2, x1, y1 - 4), '#6fbf34', { tags: ['torso', 'fabric'] });
      k.body(k.M().rect(x0 + 7, y0 + 2, x0 + 7, y1 - 4), GOLD, { tags: ['torso', 'fabric'], flat: 'b' });
    },
    front(k) {
      const { cx, cy } = k.L, t = k.t, lf = k.lift;
      k.front(k.M().path([[cx - 4, cy - 9], [cx - 8, cy - 12 + wv(t, 0, 1)], [cx - 13, cy - 11 + wv(t, 1, 2) - lf], [cx - 16, cy - 9 + wv(t, 2, 2) - lf]], 1.6), '#c8362c', 'fabric');
    },
  },
  {
    id: 'robot', name: 'Robot', tier: 'permanent',
    blurb: 'Brushed-chrome plating, lime LED eye, chest status lights and a springy antenna.',
    pal: { skin: '#8b97a4', top: '#5c6874', bottom: '#5c6874', foot: '#3b4551', hand: '#8b97a4', sleeve: 'long', pants: 'long', eyeW: '#b8ff3c', pupil: '#0b120c', mouth: '#2b3440', belly: '#a9b3bd' },
    detail(k) {
      const { cx, cy, front } = k.L;
      for (const [x, y] of [[cx - 7, cy - 1], [cx - 7, cy + 3], [cx - 3, cy + 5]]) k.px(x, y, '#d8e0e8', ['head']);
      for (const dx of [2, 4, 6]) {
        k.px(front - dx, cy + 4, '#2b3440', ['head']);
        k.px(front - dx, cy + 5, '#2b3440', ['head']);
      }
      const { x0, y0 } = T_(k);
      k.body(k.M().rect(x0 + 4, y0 + 3, x0 + 9, y0 + 6), '#2b3440', { tags: ['torso'], flat: 'b' });
      const leds = [NEON, GOLD, '#ff4a3a'];
      for (let i = 0; i < 3; i++) k.px(x0 + 5 + i * 2, y0 + 4, (i + k.t) % 3 === 0 ? leds[i] : '#46525e', ['torso']);
    },
    front(k) {
      const { cx, cy } = k.L;
      const tip = [cx - 4 + wv(k.t, 0, 1), cy - 13 - k.b - (k.lift < 0 ? -1 : k.lift > 0 ? 1 : 0)];
      k.front(k.M().seg(cx - 3, cy - 8, tip[0], tip[1], 0.6), '#c0c8d0', 'fabric', { flat: 'b' });
      k.front(k.M().disc(tip[0], tip[1], 1.3), k.t % 2 ? NEON : '#6aa020', 'fabric', { flat: 'b' });
    },
  },
  {
    id: 'skater', name: 'Skater', tier: 'permanent',
    blurb: 'Backwards cap, bright orange hoodie with a bouncing hood, jeans and white sneakers.',
    pal: { skin: FROG, top: '#e8742a', bottom: '#3a5c8e', foot: '#f2f2f2', sleeve: 'long', pants: 'long' },
    detail(k) {
      const { x0, x1, y1, y0 } = T_(k);
      k.body(k.M().rect(x0 + 4, y1 - 7, x1 - 1, y1 - 7), '#a84a14', { tags: ['torso'], flat: 'b' });
      k.px(x1 - 2, y0 + 2, '#ffffff', ['torso']);
      k.px(x1 - 2, y0 + 3, '#ffffff', ['torso']);
      k.body(k.region(['foot']).filter((x, y) => y === 56 || y === 55), '#d83a2a', { flat: 'b' });
    },
    front(k) {
      const { cx, cy } = k.L;
      k.front(k.M().ellipse(cx - 3, cy - 7.5, 6, 3).filter((x, y) => y <= cy - 6), '#2a2f3a');
      k.front(k.M().rect(cx - 13, cy - 7, cx - 8, cy - 6), '#2a2f3a');
      k.front(k.M().add(cx - 2, cy - 9), NEON, 'cosmetic', { flat: 'b' });
    },
    back(k) {
      const T = T_(k);
      const bounce = [0, 1, 0, 1][k.t] - k.lift;
      k.back(k.M().ellipse(T.x0 + 1, T.y0 + 1 + bounce, 4, 3), '#e8742a', 'fabric');
    },
  },
  {
    id: 'magma', name: 'Magma', tier: 'permanent',
    blurb: 'Basalt-black skin split by flickering lava cracks, molten eye and a crown of flame.',
    pal: { skin: '#3a2c28', top: '#3a2c28', bottom: '#2c2220', foot: '#2c2220', sleeve: 'none', pants: 'long', eyeW: '#ffd35a', pupil: '#c2290f', mouth: '#ff7a1a', belly: '#4a3630' },
    detail(k) {
      const { cx, cy } = k.L;
      const { x0, y0 } = T_(k);
      const cracks = k.M()
        .path([[cx - 8, cy - 2], [cx - 5, cy], [cx - 6, cy + 3]], 0.5)
        .path([[x0 + 2, y0 + 3], [x0 + 5, y0 + 6], [x0 + 4, y0 + 9], [x0 + 7, y0 + 11]], 0.5)
        .path([[x0 + 9, y0 + 1], [x0 + 8, y0 + 4]], 0.5);
      const c = k.body(cracks, '#ff6a14', { flat: 'b' });
      k.body(c.clone().filter((x, y) => (x + y + k.t) % 3 === 0), '#ffc83a', { flat: 'b' });
    },
    front(k) {
      const { cx, cy } = k.L;
      for (let i = 0; i < 3; i++) {
        const bx = cx - 8 + i * 3, by = cy - 7 - (i === 2 ? 1 : 0);
        const h = 3 + ((i + k.t) % 3) - k.lift;
        const f = k.M().poly([[bx - 1.5, by + 1], [bx + 1.5, by + 1], [bx - 1, by - h]]);
        k.front(f, '#ff6a14', 'fabric');
        k.front(f.clone().filter((x, y) => y >= by), '#ffc83a', 'fabric', { flat: 'b' });
      }
    },
  },
  {
    id: 'frost', name: 'Frost', tier: 'permanent',
    blurb: 'Ice-blue skin, icicle crown, navy parka with fur trim and a long striped scarf.',
    pal: { skin: '#a6dcef', top: '#2f5f93', bottom: '#2f5f93', foot: '#e8f4fb', hand: '#e8f4fb', sleeve: 'long', pants: 'long', pupil: '#14324a', mouth: '#4a7a9a', belly: '#d8f0f8' },
    detail(k) {
      const { x0, x1, y0 } = T_(k);
      k.body(k.M().rect(x0, y0, x1, y0 + 1), '#eef6fb', { tags: ['torso'] });
      k.px(x0 + 6, y0 + 6, '#dff6ff', ['torso']);
    },
    front(k) {
      const { cx, cy } = k.L;
      for (let i = 0; i < 4; i++) {
        const bx = cx - 8 + i * 2;
        k.front(k.M().poly([[bx - 1, cy - 7], [bx + 1, cy - 7], [bx, cy - 10 - (i % 2) * 2]]), '#dff6ff');
      }
    },
    back(k) {
      const T = T_(k), t = k.t, lf = k.lift;
      const pts = [[T.x0 + 3, T.y0 + 1], [T.x0 - 2, T.y0 + 1 + wv(t, 0, 1) - lf], [T.x0 - 7, T.y0 + 2 + wv(t, 1, 2) - lf * 2], [T.x0 - 10, T.y0 + 1 + wv(t, 2, 2) - lf * 2]];
      const m = k.M().path(pts, 1.3);
      k.back(m, '#e8f4fb', 'fabric');
      k.back(m.clone().filter((x) => Math.floor((x - T.x0) / 3) % 2 === 0), '#7fd8ff', 'fabric', { shadeMask: m });
    },
  },
  {
    id: 'phantom', name: 'Phantom', tier: 'permanent',
    blurb: 'Pale spectral body, dark hollow eye with a lime glow and ghostly wisps trailing behind.',
    pal: { skin: '#c9d1e6', top: '#e3e9f6', bottom: '#e3e9f6', foot: '#c9d1e6', sleeve: 'long', pants: 'long', eyeW: '#20263a', pupil: '#8dff6a', glint: '#d8ffd0', mouth: '#7a80a0', belly: '#e8ecf6' },
    back(k) {
      const T = T_(k), t = k.t, lf = k.lift;
      const n = k.duck ? 2 : 3, step = k.duck ? 3 : 4;
      for (let i = 0; i < n; i++) {
        const y = T.y0 + 3 + i * step;
        const m = k.M()
          .seg(T.x0 + 1, y, T.x0 - 4, y + 1 + wv(t, i, 1), 1.4)
          .seg(T.x0 - 4, y + 1 + wv(t, i, 1), T.x0 - 8, y + wv(t, i + 1, 2) - lf, 1.0)
          .seg(T.x0 - 8, y + wv(t, i + 1, 2) - lf, T.x0 - 11, y + 1 + wv(t, i + 2, 1) - lf, 0.6);
        k.back(m, '#aeb8d6', 'fabric');
      }
    },
  },
  {
    id: 'diamond', name: 'Diamond', tier: 'permanent',
    blurb: 'Faceted crystal-cyan skin with travelling sparkles and crystal shards along the back.',
    pal: { skin: '#62dcef', top: '#2f9fd1', bottom: '#24709f', foot: '#e9fbff', sleeve: 'short', pupil: '#0b2a3a', mouth: '#1f6a80', belly: '#c8f6ff' },
    detail(k) {
      const { cx, cy } = k.L;
      const skin = k.region(['head', 'arm', 'hand', 'leg']);
      k.body(skin.clone().filter((x, y) => (x + y) % 5 === 0), '#c8f6ff', { flat: 'b' });
      k.body(skin.clone().filter((x, y) => (((x - y) % 7) + 7) % 7 === 0), '#3aa8c8', { flat: 'b' });
      const { x0, y0 } = T_(k);
      const spots = [[cx - 6, cy - 3], [x0 + 4, y0 + 5], [cx + 2, cy + 5], [x0 + 8, y0 + 9]];
      const [sx, sy] = spots[k.t % 4];
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) k.px(sx + dx, sy + dy, '#ffffff');
    },
    back(k) {
      const T = T_(k);
      for (const [oy, h] of [[2, 4], [6, 3], [10, 2]]) {
        if (k.duck && oy > 6) continue;
        k.back(k.M().poly([[T.x0 + 1, T.y0 + oy], [T.x0 - h, T.y0 + oy - 1], [T.x0 + 1, T.y0 + oy + 3]]), '#bff4ff');
      }
    },
  },
  {
    id: 'tycoon', name: 'Tycoon', tier: 'permanent',
    blurb: 'Black suit with flapping coat tails, lime tie, gold cufflink and dark shades.',
    pal: { skin: FROG, top: '#1b1e26', bottom: '#1b1e26', foot: '#3e2615', sleeve: 'long', pants: 'long', eyeW: '#26332c', pupil: '#d8ffe0', glint: '#ffffff' },
    detail(k) {
      const { cx, cy } = k.L;
      const { x1, y0 } = T_(k);
      k.body(k.M().rect(x1 - 3, y0, x1, y0 + 6), '#f0f0ea', { tags: ['torso'] });
      k.body(k.M().rect(x1 - 2, y0 + 1, x1 - 1, y0 + 7), LIME, { tags: ['torso'] });
      k.body(k.eyeRing(), '#0b120c', { tags: ['head'], flat: 'b' });
      k.body(k.M().seg(cx - 4, cy - 6, cx + 1, cy - 7, 0.5), '#0b120c', { tags: ['head'], flat: 'b' });
      k.body(k.region(['hand']).filter(() => true), '#5aa83a', {});
      const h = k.P.arms.near.hand;
      k.px(h[0] - 2, h[1], GOLD, ['arm']);
    },
    back(k) {
      const { x0 } = T_(k), y1 = T_(k).y1 - (k.duck ? 3 : 0), t = k.t, lf = k.lift;
      k.back(k.M().poly([[x0 + 1, y1 - 6], [x0 - 3, y1 - 3 + wv(t, 0, 1) - lf], [x0 - 2, y1 + wv(t, 1, 1) - lf], [x0 + 2, y1 - 1]]), '#1b1e26', 'fabric');
    },
  },
  {
    id: 'samurai', name: 'Samurai', tier: 'permanent',
    blurb: 'Red lacquered armour with gold lacing, dark kabuto with a gold crest and a bobbing topknot.',
    pal: { skin: FROG, top: '#8c2020', bottom: '#22262f', foot: '#22262f', sleeve: 'short', pants: 'long' },
    detail(k) {
      const { cx, cy } = k.L;
      const { y0, y1 } = T_(k);
      k.body(k.region(['torso', 'fabric']).filter((x, y) => (y - y0) % 3 === 2 && y < y1 - 3), GOLD, { flat: 'b' });
      const helm = k.region(['head']).filter((x, y) => y <= cy - 5 && x <= cx + 1);
      k.body(helm, '#2a2a32', {});
    },
    front(k) {
      const { cx, cy } = k.L;
      k.front(k.M().path([[cx - 8, cy - 13], [cx - 6, cy - 10], [cx - 3, cy - 9.5], [cx, cy - 11], [cx + 1, cy - 14]], 0.8), GOLD, 'cosmetic', { flat: 'b' });
    },
    back(k) {
      const { cy, back } = k.L;
      const bob = wv(k.t, 0, 1) - k.lift;
      k.back(k.M().seg(back + 3, cy - 6, back, cy - 8 + bob, 1.0).disc(back - 1, cy - 8 + bob, 1.8), '#1b1b20', 'fabric');
    },
  },
  // ---------------------------------------------------------------- row 21
  {
    id: 'royal', name: 'Royal', tier: 'royal',
    blurb: 'Gold crown with a lime gem and a crimson, gold-trimmed cape over a royal purple tunic.',
    pal: { skin: FROG, top: '#3b1656', bottom: '#21122f', foot: '#d9a62a', sleeve: 'short' },
    detail(k) {
      const { x0, x1, y0 } = T_(k);
      k.body(k.M().rect(x0, y0, x1, y0), GOLD, { tags: ['torso'], flat: 'b' });
      k.body(k.region(['fabric']).filter((x, y) => y === T_(k).y1 - 4), GOLD, { flat: 's' });
      void x1;
    },
    front(k) {
      const { cx, cy } = k.L;
      const crown = k.M().rect(cx - 8, cy - 10, cx - 1, cy - 8).poly([[cx - 8.5, cy - 9], [cx - 8, cy - 14], [cx - 6, cy - 10]]).poly([[cx - 6.5, cy - 9], [cx - 4.5, cy - 15], [cx - 2.5, cy - 9]]).poly([[cx - 3, cy - 10], [cx - 1, cy - 14], [cx - 0.5, cy - 9]]);
      k.front(crown, '#e2b22c');
      k.front(k.M().add(cx - 5, cy - 9).add(cx - 4, cy - 9), '#7dff3a', 'cosmetic', { flat: 'b' });
    },
    back(k) {
      const m = capeMask(k, 15, 16);
      k.back(m, '#a51d2d', 'fabric');
      k.back(edgeOf(m, (x, y) => !m.has(x, y + 1) || !m.has(x - 1, y)), GOLD, 'fabric', { flat: 'b' });
    },
  },
];

export const PERK = {
  royal: {
    extraLives: 1,
    distancePreserved: true,
    stacking: false,
    expires: 'weekly, at the Sunday 20:00 UTC jackpot cycle boundary',
    disclosure: 'Royal grants one extra life per game (distance is kept on revive). It does not stack and expires with the weekly cycle; repurchase is needed next week. Hitbox and physics are identical to every other skin.',
  },
};
