// Opt-in audio. Nothing is fetched or played until the player turns sound on.
// Music: ../media/music/run.ogg (looped). SFX: ../media/sfx/cues.wav sliced by cues.json
// ({ "name": [startMs, endMs], ... }).

export const AUDIO_MEDIA = {
  music: '../../media/music/run.ogg',
  sfx: '../../media/sfx/cues.wav',
  cues: '../../media/sfx/cues.json',
};

// Event → candidate cue names, first one present in cues.json wins.
export const CUE_ALIASES = {
  start: ['start', 'go', 'ready'],
  jump: ['jump'],
  duck: ['duck', 'slide'],
  milestone: ['milestone', 'score', 'checkpoint', 'point'],
  death: ['death', 'die', 'hit', 'crash', 'gameover', 'game_over'],
  best: ['best', 'record', 'highscore', 'win'],
  pause: ['pause'],
  resume: ['resume', 'unpause'],
};

export function resolveCue(cues, event) {
  if (!cues) return null;
  for (const name of CUE_ALIASES[event] || [event]) {
    const r = cues[name];
    if (Array.isArray(r) && r.length >= 2 && r[1] > r[0] && r[0] >= 0) return { name, startMs: r[0], endMs: r[1] };
  }
  return null;
}

export class GameAudio {
  constructor(base) {
    this.base = base;
    this.enabled = false;
    this.ctx = null;
    this.buffer = null;
    this.cues = null;
    this.music = null;
    this.loading = null;
  }

  url(k) { return new URL(AUDIO_MEDIA[k], this.base).href; }

  async enable() {
    this.enabled = true;
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!this.ctx && AC) this.ctx = new AC();
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
    if (!this.music) {
      this.music = new Audio(this.url('music'));
      this.music.loop = true;
      this.music.volume = 0.45;
      this.music.preload = 'auto';
    }
    if (!this.loading) this.loading = this.loadSfx();
    return this.loading;
  }

  async loadSfx() {
    try {
      const [cuesRes, wavRes] = await Promise.all([fetch(this.url('cues')), fetch(this.url('sfx'))]);
      if (cuesRes.ok) this.cues = await cuesRes.json();
      if (wavRes.ok && this.ctx) this.buffer = await this.ctx.decodeAudioData(await wavRes.arrayBuffer());
    } catch { /* missing media: stay silent */ }
  }

  disable() {
    this.enabled = false;
    if (this.music) this.music.pause();
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  playMusic() {
    if (this.enabled && this.music) this.music.play().catch(() => {});
  }

  stopMusic(rewind = false) {
    if (!this.music) return;
    this.music.pause();
    if (rewind) this.music.currentTime = 0;
  }

  cue(event) {
    if (!this.enabled || !this.ctx || !this.buffer) return;
    const c = resolveCue(this.cues, event);
    if (!c) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.8;
    src.connect(gain).connect(this.ctx.destination);
    src.start(0, c.startMs / 1000, (c.endMs - c.startMs) / 1000);
  }
}
