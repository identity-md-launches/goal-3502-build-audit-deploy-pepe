import { OggVorbisDecoder } from '@wasm-audio-decoders/ogg-vorbis'; import fs from 'node:fs';
const d = new OggVorbisDecoder(); await d.ready;
const o = await d.decodeFile(new Uint8Array(fs.readFileSync(process.argv[2])));
const [l, r] = o.channelData, n = l.length; let pk = 0, ss = 0;
for (const c of [l, r]) for (const v of c) { pk = Math.max(pk, Math.abs(v)); ss += v * v; }
const db = (x) => (20 * Math.log10(x)).toFixed(2);
// loop join: jump from last sample to first vs typical adjacent-sample delta
let md = 0, mean = 0; for (let i = 1; i < n; i++) { const a = Math.abs(l[i] - l[i - 1]); md = Math.max(md, a); mean += a; }
console.log(JSON.stringify({ channels: o.channelData.length, sampleRate: o.sampleRate, samples: n, seconds: n / o.sampleRate,
  peak: pk.toFixed(4), peakDBFS: db(pk), rmsDBFS: db(Math.sqrt(ss / (2 * n))), errors: o.errors.length,
  joinDeltaL: Math.abs(l[0] - l[n - 1]).toFixed(4), joinDeltaR: Math.abs(r[0] - r[n - 1]).toFixed(4),
  meanAdjDelta: (mean / n).toFixed(4), maxAdjDelta: md.toFixed(4) }));
