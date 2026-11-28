// Canvas renderer for PEPE RUN practice. Pixel art, no smoothing, DPR-aware.
// World units are the engine's pixels; obstacle xPx is relative to the runner's front foot,
// bottomPx/heightPx (runner feet) are measured up from the ground line.

export const VIEW_H = 192; // logical pixels, fixed; width follows the aspect ratio
export const GROUND_Y = 168; // ground line in logical pixels
export const RUNNER_FRONT_X = 112; // runner's front foot in logical pixels
export const CELL = 64;
export const FRONT_FOOT_IN_CELL = 44; // front-foot column inside a 64px character cell
export const BG_W = 320;
export const BG_H = 128;
export const WORLD_EVERY_M = 500;

export const COLORS = { black: '#050805', green: '#39ff14', dim: '#0f3d0a', gold: '#ffd23f', red: '#ff3355' };

export const MEDIA = {
  characters: '../../media/characters/characters.png',
  obstacles: '../../media/obstacles/obstacles.png',
  backgrounds: '../../media/backgrounds/backgrounds.png',
  logo: '../../media/logo/logo.png',
};

export function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // renderer falls back to vector pixel blocks
    img.src = url;
  });
}

export async function loadSprites(base) {
  const entries = await Promise.all(Object.entries(MEDIA).map(async ([k, rel]) => [k, await loadImage(new URL(rel, base).href)]));
  return Object.fromEntries(entries);
}

// Pick a character frame: 0-3 run, 4-5 duck, 6 rise, 7 fall.
export function characterFrame({ heightPx, ducking, vy, tick, speedMmPerSec }) {
  if (heightPx > 0) return vy > 0 ? 6 : 7;
  const rate = Math.max(3, Math.round(9 - (speedMmPerSec || 0) / 2500)); // faster legs at speed
  if (ducking) return 4 + (Math.floor(tick / rate) % 2);
  return Math.floor(tick / rate) % 4;
}

export function worldIndex(distanceMm, rows) {
  if (!rows) return 0;
  return Math.floor(distanceMm / 1000 / WORLD_EVERY_M) % rows;
}

function hashKind(kind) {
  const s = String(kind ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export class Renderer {
  constructor(canvas, sprites = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.sprites = sprites;
    this.viewW = 400;
    this.scale = 1;
    this.lastHeight = 0;
    this.vy = 0;
    this.scrollPx = 0;
    this.lastDist = null;
    this.pxPerMm = 0.05; // world px per mm; replaced by the session's estimate
    this.flash = 0;
  }

  resize() {
    const c = this.canvas;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(3, globalThis.devicePixelRatio || 1);
    const cssW = Math.max(1, rect.width);
    const cssH = Math.max(1, rect.height);
    const w = Math.round(cssW * dpr);
    const h = Math.round(cssH * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.scale = h / VIEW_H;
    this.viewW = Math.ceil(w / this.scale);
  }

  draw(view, { phase = 'ready', pxPerMm = 0 } = {}) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = COLORS.black;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);

    const v = view || { tick: 0, distanceMm: 0, speedMmPerSec: 0, heightPx: 0, ducking: false, alive: true, obstacles: [] };
    if (pxPerMm > 0 && pxPerMm < 1) this.pxPerMm = pxPerMm;
    if (this.lastDist == null || v.distanceMm < this.lastDist) this.scrollPx = 0;
    else this.scrollPx += (v.distanceMm - this.lastDist) * this.pxPerMm;
    this.lastDist = v.distanceMm;

    this.drawBackground(v);
    this.drawGround();
    for (const o of v.obstacles || []) this.drawObstacle(o);
    this.drawRunner(v, phase);
  }

  drawBackground(v) {
    const ctx = this.ctx;
    const img = this.sprites.backgrounds;
    const W = this.viewW;
    if (!img) {
      // fallback: stars + skyline in arcade colors
      ctx.fillStyle = COLORS.dim;
      const off = (this.scrollPx * 0.3) % 48;
      for (let x = -off; x < W; x += 48) ctx.fillRect(Math.round(x), 110, 30, GROUND_Y - 110);
      ctx.fillStyle = COLORS.gold;
      for (let i = 0; i < 24; i++) ctx.fillRect(((i * 73 - this.scrollPx * 0.05) % W + W) % W, (i * 37) % 90 + 6, 1, 1);
      return;
    }
    const rows = Math.max(1, Math.floor(img.height / BG_H));
    const row = worldIndex(v.distanceMm, rows);
    const factors = [0.15, 0.4, 0.8];
    const s = GROUND_Y / BG_H; // layers fill the sky down to the ground line
    const dw = BG_W * s;
    for (let col = 0; col < 3; col++) {
      if ((col + 1) * BG_W > img.width) break;
      const off = (this.scrollPx * factors[col]) % dw;
      for (let x = -off; x < W; x += dw) {
        ctx.drawImage(img, col * BG_W, row * BG_H, BG_W, BG_H, Math.floor(x), 0, Math.ceil(dw) + 1, GROUND_Y);
      }
    }
  }

  drawGround() {
    const ctx = this.ctx;
    const W = this.viewW;
    ctx.fillStyle = COLORS.black;
    ctx.fillRect(0, GROUND_Y, W, VIEW_H - GROUND_Y);
    ctx.fillStyle = COLORS.green;
    ctx.fillRect(0, GROUND_Y, W, 2);
    ctx.fillStyle = COLORS.dim;
    const off = this.scrollPx % 16;
    for (let x = -off; x < W; x += 16) ctx.fillRect(Math.round(x), GROUND_Y + 6, 8, 2);
  }

  drawObstacle(o) {
    const ctx = this.ctx;
    const x = RUNNER_FRONT_X + o.xPx;
    const y = GROUND_Y - o.bottomPx - o.heightPx;
    if (x > this.viewW + 8 || x + o.widthPx < -8) return;
    const img = this.sprites.obstacles;
    if (img) {
      const row = o.bottomPx > 0 ? 1 : 0; // rows: ground, overhead
      const cols = Math.max(1, Math.floor(img.width / CELL));
      const col = hashKind(o.kind) % cols;
      // sprite is stretched over the exact hitbox: what you see is what collides
      ctx.drawImage(img, col * CELL, row * CELL, CELL, CELL, Math.round(x), Math.round(y), Math.round(o.widthPx), Math.round(o.heightPx));
    } else {
      ctx.fillStyle = o.bottomPx > 0 ? COLORS.gold : COLORS.red;
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(o.widthPx), Math.round(o.heightPx));
      ctx.fillStyle = COLORS.black;
      ctx.fillRect(Math.round(x) + 2, Math.round(y) + 2, Math.max(0, Math.round(o.widthPx) - 4), 2);
    }
  }

  drawRunner(v, phase) {
    const ctx = this.ctx;
    const vy = v.heightPx - this.lastHeight;
    if (Math.abs(vy) > 0.01) this.vy = vy;
    if (v.heightPx <= 0) this.vy = 0;
    this.lastHeight = v.heightPx;
    const frame = characterFrame({ heightPx: v.heightPx, ducking: v.ducking, vy: this.vy, tick: v.tick, speedMmPerSec: v.speedMmPerSec });
    const x = RUNNER_FRONT_X - FRONT_FOOT_IN_CELL;
    const y = GROUND_Y - v.heightPx - CELL;
    const dead = phase === 'dead' || !v.alive;
    const img = this.sprites.characters;
    if (dead && Math.floor(performance.now() / 120) % 2 === 0) ctx.globalAlpha = 0.45;
    if (img) {
      ctx.drawImage(img, frame * CELL, 0, CELL, CELL, Math.round(x), Math.round(y), CELL, CELL); // row 0 = Classic
    } else {
      ctx.fillStyle = COLORS.green;
      const h = v.ducking ? 26 : 44;
      ctx.fillRect(Math.round(x + 18), Math.round(GROUND_Y - v.heightPx - h), 26, h);
      ctx.fillStyle = COLORS.black;
      ctx.fillRect(Math.round(x + 34), Math.round(GROUND_Y - v.heightPx - h + 6), 4, 4);
    }
    ctx.globalAlpha = 1;
  }
}
