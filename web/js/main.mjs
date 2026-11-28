// PEPE RUN free practice — browser entry point (loaded by web/index.html).
// Engine: ../game/engine.mjs relative to the page (../../game/engine.mjs from this module).

import { ControlState, bindControls } from './controls.mjs';
import { hudState, formatMeters, formatTime } from './hud.mjs';
import { PracticeRecords } from './storage.mjs';
import { PracticeSession } from './session.mjs';
import { Renderer, loadSprites } from './render.mjs';
import { GameAudio } from './audio.mjs';
import { FrameMeter } from './perf.mjs';

export const ENGINE_URL = new URL('../../game/engine.mjs', import.meta.url).href;

const $ = (id) => document.getElementById(id);

async function boot() {
  const el = {
    stage: $('stage'), canvas: $('playfield'), overlay: $('overlay'), ovTitle: $('ov-title'), ovBody: $('ov-body'),
    primary: $('primary'), pause: $('pause'), jump: $('btn-jump'), duck: $('btn-duck'), sound: $('sound'),
    distance: $('hud-distance'), speed: $('hud-speed'), time: $('hud-time'), best: $('hud-best'),
    status: $('status'), error: $('engine-error'), ranking: $('ranking'), rankEmpty: $('rank-empty'),
    plays: $('plays'), reset: $('reset'), seed: $('seed-label'), perf: $('perf'),
  };
  document.querySelectorAll('img.logo').forEach((img) => {
    img.addEventListener('error', () => { img.hidden = true; });
  });

  let engine;
  try {
    engine = await import(ENGINE_URL);
    if (typeof engine.createRun !== 'function' || typeof engine.stepRun !== 'function') throw new Error('engine exports missing');
  } catch (err) {
    el.error.hidden = false;
    el.error.textContent = 'Game engine could not load (' + ENGINE_URL + '): ' + err.message;
    el.primary.disabled = true;
    return;
  }

  const controls = new ControlState();
  const records = new PracticeRecords();
  const audio = new GameAudio(import.meta.url);
  const meter = new FrameMeter();
  const showPerf = new URLSearchParams(location.search).has('perf');
  el.perf.hidden = !showPerf;

  const session = new PracticeSession({
    engine, controls, records,
    onEvent(type, d) {
      if (type === 'start') {
        el.seed.textContent = 'Seed: ' + d.seed;
        audio.stopMusic(true); audio.playMusic(); audio.cue('start');
        meter.reset();
      } else if (type === 'death') {
        audio.stopMusic(); audio.cue(d.newBest ? 'best' : 'death');
        renderRanking(d.rank);
        if (navigator.vibrate) try { navigator.vibrate(60); } catch { /* ignore */ }
      } else if (type === 'pause') audio.stopMusic();
      else if (type === 'resume') audio.playMusic();
      else audio.cue(type);
      lastHudKey = '';
    },
  });
  const sprites = await loadSprites(import.meta.url);
  const renderer = new Renderer(el.canvas, sprites);

  // ---- HUD (only touches the DOM when something visible changed) ----
  let lastHudKey = '';
  function updateHud() {
    const s = hudState({
      phase: session.phase, run: session.cur, best: records.best, countdown: session.countdownSeconds,
      rankOfLast: session.result ? session.result.rank : 0, newBest: session.result ? session.result.newBest : false,
    });
    const key = [s.phase, s.distance, s.speed, s.time, s.best, s.overlay && s.overlay.title].join('|');
    if (key === lastHudKey) return;
    lastHudKey = key;
    el.distance.textContent = s.distance;
    el.speed.textContent = s.speed;
    el.time.textContent = s.time;
    el.best.textContent = s.best;
    el.stage.dataset.phase = s.phase;
    el.stage.dataset.ducking = String(s.ducking);
    if (s.overlay) {
      el.ovTitle.textContent = s.overlay.title;
      el.ovBody.textContent = s.overlay.body;
      el.primary.hidden = !s.overlay.action;
      if (s.overlay.action) el.primary.textContent = s.overlay.action;
    }
    if (s.status && el.status.textContent !== s.status) el.status.textContent = s.status;
    if (s.phase === 'dead' || s.phase === 'ready' || s.phase === 'paused') {
      if (document.activeElement === document.body || document.activeElement === el.pause) el.primary.focus({ preventScroll: true });
    }
  }

  function renderRanking(latestRank = 0) {
    const runs = records.ranking;
    el.ranking.replaceChildren(...runs.map((r, i) => {
      const li = document.createElement('li');
      li.textContent = formatMeters(r.distanceMm) + ' · ' + formatTime(r.tick) + ' · ' + new Date(r.at).toLocaleDateString();
      if (i + 1 === latestRank) { li.className = 'latest'; li.setAttribute('aria-current', 'true'); }
      return li;
    }));
    el.rankEmpty.hidden = runs.length > 0;
    el.plays.textContent = String(records.plays);
  }

  // ---- input ----
  const now = () => performance.now();
  bindControls({
    target: window, controls, jumpEl: el.jump, duckEl: el.duck,
    isTyping: (e) => e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName),
    onAction(action) {
      if (action === 'input') return session.input(now());
      else if (action === 'start') session.primary(now());
      else if (action === 'pause') session.togglePause(now());
      else if (action === 'mute') toggleSound();
    },
  });
  el.primary.addEventListener('click', () => session.primary(now()));
  el.pause.addEventListener('click', () => session.pause('user'));
  // tapping the playfield itself also jumps (and starts/replays)
  el.canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (session.input(now())) return;
    controls.press('canvas:' + e.pointerId, 1);
    controls.release('canvas:' + e.pointerId);
  });
  el.reset.addEventListener('click', () => {
    if (confirm('Delete your local practice best and ranking?')) { records.reset(); session.result = null; renderRanking(); lastHudKey = ''; }
  });

  async function toggleSound() {
    if (audio.enabled) { audio.disable(); }
    else { await audio.enable(); if (session.phase === 'running') audio.playMusic(); }
    el.sound.setAttribute('aria-pressed', String(audio.enabled));
    el.sound.textContent = 'Sound: ' + (audio.enabled ? 'on' : 'off');
  }
  el.sound.addEventListener('click', toggleSound);

  // ---- fair pause: hidden tab, app switch, window blur ----
  document.addEventListener('visibilitychange', () => { if (document.hidden) session.pause('hidden'); });
  window.addEventListener('pagehide', () => session.pause('hidden'));
  window.addEventListener('blur', () => session.pause('blur'));

  // ---- resize ----
  const ro = new ResizeObserver(() => renderer.resize());
  ro.observe(el.canvas);
  renderer.resize();

  // ---- loop ----
  function frame(t) {
    const ticks = session.frame(t);
    renderer.draw(session.view(), { phase: session.phase, pxPerMm: session.pxPerMm });
    updateHud();
    if (session.phase === 'running') meter.sample(t, ticks); else meter.last = null;
    if (showPerf && (session.cur ? session.cur.tick : 0) % 30 === 0) {
      const s = meter.stats();
      el.perf.textContent = `fps ${s.fps}  avg ${s.avgMs}ms  p95 ${s.p95Ms}ms\nlong ${s.longFrames}/${s.frames}  tpf ${s.ticksPerFrame}  dropped ${Math.round(session.droppedMs)}ms`;
    }
    requestAnimationFrame(frame);
  }
  renderRanking();
  updateHud();
  requestAnimationFrame(frame);

  globalThis.peperunPerf = {
    stats: () => ({ ...meter.stats(), droppedMs: Math.round(session.droppedMs) }),
    reset: () => { meter.reset(); session.droppedMs = 0; },
  };
  globalThis.peperunPractice = { session, records };
}

boot();
