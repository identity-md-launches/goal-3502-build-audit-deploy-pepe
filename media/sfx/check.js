/* Independent validation for the generated PCM WAV and cue map. */
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const wav = fs.readFileSync(path.join(dir, 'cues.wav'));
const map = JSON.parse(fs.readFileSync(path.join(dir, 'cues.json'), 'utf8'));
if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw Error('not WAV');
if (wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt16LE(34) !== 16) throw Error('not mono PCM16');
const rate = wav.readUInt32LE(24), data = wav.readUInt32LE(40), frames = data / 2, duration = frames * 1000 / rate;
let peak = 0, audible = 0;
for (let i = 0; i < frames; i++) { const x = wav.readInt16LE(44 + i * 2); peak = Math.max(peak, Math.abs(x)); if (x) audible++; }
const names = ['jump', 'duck', 'landing', 'milestone', 'revive', 'death', 'menu'];
for (const name of names) {
  const slice = map[name];
  if (!Array.isArray(slice) || slice.length !== 2 || slice[1] <= slice[0] || slice[0] < 0 || slice[1] > duration) throw Error(`${name}: invalid bounds`);
  let count = 0;
  const a = Math.floor(slice[0] * rate / 1000), b = Math.min(frames, Math.ceil(slice[1] * rate / 1000));
  for (let i = a; i < b; i++) if (wav.readInt16LE(44 + i * 2) !== 0) count++;
  if (!count) throw Error(`${name}: silent`);
  console.log(`${name}: ${slice[0]}-${slice[1]} ms, ${count} audible samples`);
}
const ordered = Object.values(map).sort((a, b) => a[0] - b[0]);
let minGuard = Infinity;
let guardNonzero = 0;
for (let i = 1; i < ordered.length; i++) {
  minGuard = Math.min(minGuard, ordered[i][0] - ordered[i - 1][1]);
  const a = Math.ceil(ordered[i - 1][1] * rate / 1000), b = Math.floor(ordered[i][0] * rate / 1000);
  for (let j = a; j < b; j++) if (wav.readInt16LE(44 + j * 2) !== 0) guardNonzero++;
}
if (minGuard < 80) throw Error(`guard interval ${minGuard} ms is below 80 ms`);
if (guardNonzero) throw Error(`guard intervals contain ${guardNonzero} nonzero samples`);
if (peak >= 32767) throw Error(`clipping peak ${peak}`);
console.log(`PASS: ${rate} Hz mono PCM16, ${duration.toFixed(2)} ms, peak ${peak}/32767, ${audible} audible samples, minimum guard ${minGuard} ms, guard nonzero samples ${guardNonzero}`);
