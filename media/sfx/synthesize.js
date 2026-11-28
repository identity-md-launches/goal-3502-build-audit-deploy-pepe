/*
 * PEPE RUN cue sheet synthesizer.  Run with Node 18+:
 *   node media/sfx/synthesize.js
 *
 * No external samples or packages are used.  The intentionally simple
 * oscillators keep this asset editable and reproducible (seeded noise).
 */
const fs = require('fs');
const path = require('path');

const RATE = 44100;
const cues = {
  menu: [0, 220],
  jump: [300, 570],
  duck: [650, 860],
  landing: [940, 1160],
  milestone: [1240, 1700],
  revive: [1780, 2180],
  death: [2260, 2800],
};
const totalMs = 2880;
const samples = new Float32Array(Math.ceil(totalMs * RATE / 1000));
let noiseState = 0x12345678;
const rand = () => {
  noiseState = (1664525 * noiseState + 1013904223) >>> 0;
  return (noiseState / 0x100000000) * 2 - 1;
};
const hz = (t, f) => Math.sin(2 * Math.PI * f * t);
const env = (t, length, attack = 0.008, release = 0.08) => {
  if (t < 0 || t >= length) return 0;
  return Math.min(1, t / attack, (length - t) / release);
};
function add(startMs, lengthMs, fn, gain = 1) {
  const start = Math.round(startMs * RATE / 1000);
  const length = Math.round(lengthMs * RATE / 1000);
  for (let i = 0; i < length && start + i < samples.length; i++) {
    const t = i / RATE;
    samples[start + i] += fn(t, lengthMs / 1000) * gain;
  }
}
function tone(start, length, f0, f1, gain = 0.2, attack = 0.008, release = 0.08) {
  add(start, length, (t, d) => {
    const f = f0 + (f1 - f0) * Math.min(1, t / d);
    const e = env(t, d, attack, release);
    return (0.72 * hz(t, f) + 0.2 * hz(t, f * 2.01) + 0.08 * hz(t, f * 3.97)) * e;
  }, gain);
}
function noise(start, length, gain, attack = 0.004, release = 0.05, color = 0.0) {
  let last = 0;
  add(start, length, (t, d) => {
    const n = rand();
    last = last * color + n * (1 - color);
    return last * env(t, d, attack, release);
  }, gain);
}

// menu: bright two-note UI chirp.
tone(18, 82, 660, 820, 0.22, 0.006, 0.035);
tone(98, 92, 880, 1180, 0.19, 0.006, 0.045);
// jump: rising arcade spring with a small snap at its attack.
noise(300, 30, 0.13, 0.002, 0.018, 0.15);
tone(310, 245, 270, 780, 0.25, 0.008, 0.09);
// duck: short downward whoosh.
noise(650, 180, 0.14, 0.012, 0.06, 0.78);
tone(654, 150, 360, 115, 0.11, 0.01, 0.06);
// landing: soft impact followed by a low rubbery body.
noise(940, 42, 0.2, 0.002, 0.028, 0.25);
tone(942, 150, 145, 68, 0.24, 0.004, 0.09);
// milestone: three-note ascending fanfare, unmistakable but compact.
tone(1240, 130, 523, 620, 0.2, 0.008, 0.04);
tone(1368, 140, 659, 784, 0.2, 0.008, 0.045);
tone(1506, 170, 784, 1047, 0.23, 0.008, 0.09);
// revive: clean upward arpeggio with a positive sustained shimmer.
tone(1780, 115, 330, 494, 0.2, 0.008, 0.035);
tone(1888, 125, 494, 659, 0.2, 0.008, 0.04);
tone(2000, 165, 659, 988, 0.22, 0.008, 0.09);
// death: descending minor-ish alarm with noise tail; deliberately unlike revive.
noise(2260, 45, 0.19, 0.002, 0.028, 0.2);
tone(2270, 190, 440, 260, 0.24, 0.006, 0.045);
tone(2455, 210, 330, 165, 0.24, 0.006, 0.07);
noise(2660, 112, 0.1, 0.004, 0.1, 0.55);

// Fixed global headroom protects independent playback and makes clipping testable.
let peak = 0;
for (const x of samples) peak = Math.max(peak, Math.abs(x));
const scale = peak > 0.82 ? 0.82 / peak : 1;
const pcm = Buffer.alloc(44 + samples.length * 2);
pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + samples.length * 2, 4);
pcm.write('WAVE', 8); pcm.write('fmt ', 12); pcm.writeUInt32LE(16, 16);
pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(RATE, 24);
pcm.writeUInt32LE(RATE * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34);
pcm.write('data', 36); pcm.writeUInt32LE(samples.length * 2, 40);
for (let i = 0; i < samples.length; i++) {
  const v = Math.max(-1, Math.min(1, samples[i] * scale));
  pcm.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
}
const out = path.join(__dirname, 'cues.wav');
fs.writeFileSync(out, pcm);
fs.writeFileSync(path.join(__dirname, 'cues.json'), JSON.stringify(cues, null, 2) + '\n');
console.log(`wrote ${out}: ${samples.length} samples, ${pcm.length} bytes, peak ${(peak * scale).toFixed(4)}`);
