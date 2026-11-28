// PEPE RUN — "Run Loop" original chiptune. Editable score + synthesis source.
// Pure JS, deterministic, no samples. Usage: node run-score.mjs out.ogg [quality]
// Encoding needs npm package "wasm-media-encoders" (Ogg Vorbis) resolvable from cwd.
export const SR = 44100, BPM = 150, BARS = 24, BEATS_PER_BAR = 4;
export const STEP = 60 / BPM / 4;                  // 16th note = 0.1 s
export const LOOP_SAMPLES = Math.round(BARS * 16 * STEP * SR); // 1,693,440 = 38.4 s exactly
const N = (n) => 440 * Math.pow(2, (n - 69) / 12);
// Chords per bar (root MIDI, minor?) : Am F C G  x2, then Dm F Am E, then Am F C G (+ turnaround)
const PROG = [[57,1],[53,0],[48,0],[55,0], [57,1],[53,0],[48,0],[55,0],
              [50,1],[53,0],[57,1],[52,0], [50,1],[53,0],[55,0],[52,0],
              [57,1],[53,0],[48,0],[55,0], [57,1],[53,0],[55,0],[52,0]];
// Hook: 2-bar motif in 16th steps (MIDI or null), '-' handled as hold via length
const HOOK = [[0,81,2],[2,79,1],[3,76,1],[4,81,2],[6,84,2],[8,83,3],[11,79,1],[12,76,4],
              [16,81,2],[18,79,1],[19,76,1],[20,74,2],[22,76,2],[24,72,6],[30,74,2]];
const HOOK_B = [[0,74,2],[2,77,2],[4,81,4],[8,79,2],[10,77,2],[12,76,4],
                [16,74,2],[18,77,2],[20,81,2],[22,84,2],[24,83,4],[28,80,4]];
function events() {
  const ev = []; // {t,step len,midi,inst,vel}
  for (let b = 0; b < BARS; b++) {
    const s0 = b * 16, [root, minor] = PROG[b];
    for (let i = 0; i < 16; i += 2) ev.push({ s: s0 + i, len: 1.6, m: root - 12 + (i % 8 === 6 ? 12 : 0), inst: 'bass', v: 0.5 });
    const tri = [0, minor ? 3 : 4, 7, 12];
    for (let i = 0; i < 16; i++) ev.push({ s: s0 + i, len: 0.9, m: root + 12 + tri[i % 4], inst: 'arp', v: 0.12 });
    for (let i = 0; i < 16; i++) {
      if (i % 4 === 0) ev.push({ s: s0 + i, inst: 'kick', v: 0.7 });
      if (i % 8 === 4) ev.push({ s: s0 + i, inst: 'snare', v: 0.35 });
      if (i % 2 === 1 || (b % 4 === 3 && i >= 12)) ev.push({ s: s0 + i, inst: 'hat', v: 0.12 });
    }
  }
  const lead = (motif, startBar, reps) => { for (let r = 0; r < reps; r++) for (const [s, m, l] of motif)
    ev.push({ s: (startBar + r * 2) * 16 + s, len: l * 0.95, m, inst: 'lead', v: 0.2 }); };
  lead(HOOK, 0, 4); lead(HOOK_B, 8, 4); lead(HOOK, 16, 3);
  // final 2 bars: turnaround that resolves back to bar 0 downbeat (A)
  for (const [s, m, l] of [[0,76,2],[2,79,2],[4,81,2],[6,83,2],[8,80,2],[10,83,2],[12,88,2],[14,80,2]])
    ev.push({ s: 22 * 16 + s, len: l * 0.95, m, inst: 'lead', v: 0.2 });
  for (const [s, m, l] of [[16,81,2],[18,79,2],[20,77,2],[22,76,2],[24,74,2],[26,71,2],[28,68,4]])
    ev.push({ s: 22 * 16 + s, len: l * 0.95, m, inst: 'lead', v: 0.18 });
  return ev;
}
let seed = 0x9e3779b9; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
export function render() {
  // render the loop twice, keep the 2nd pass so tails from the end wrap into the start (seamless join)
  const L = LOOP_SAMPLES, buf = [new Float32Array(2 * L + SR), new Float32Array(2 * L + SR)];
  const PAN = { bass: 0, arp: 0.35, lead: -0.15, kick: 0, snare: 0.05, hat: -0.3 };
  for (const pass of [0, 1]) for (const e of events()) {
    const t0 = Math.round((pass * BARS * 16 + e.s) * STEP * SR);
    const pl = Math.sqrt(0.5 - PAN[e.inst] / 2), pr = Math.sqrt(0.5 + PAN[e.inst] / 2);
    let n, f = e.m ? N(e.m) : 0, ph = 0;
    if (e.inst === 'kick' || e.inst === 'snare' || e.inst === 'hat') n = Math.round((e.inst === 'kick' ? 0.18 : e.inst === 'snare' ? 0.15 : 0.04) * SR);
    else n = Math.round(e.len * STEP * SR);
    const rel = Math.round(0.03 * SR);
    for (let i = 0; i < n + rel; i++) {
      const t = i / SR; let x;
      const env = i < 40 ? i / 40 : i < n ? 1 : 1 - (i - n) / rel;
      if (e.inst === 'bass') { ph = (ph + f / SR) % 1; x = (ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph) * env; }
      else if (e.inst === 'arp') { ph = (ph + f / SR) % 1; x = (ph < 0.5 ? 1 : -1) * env * Math.exp(-t * 18); }
      else if (e.inst === 'lead') { const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * Math.max(0, t - 0.12));
        ph = (ph + f * vib / SR) % 1; x = (ph < 0.25 ? 1 : -1) * env * (0.75 + 0.25 * Math.exp(-t * 6)); }
      else if (e.inst === 'kick') { if (i >= n) break; ph = (ph + (50 + 110 * Math.exp(-t * 35)) / SR) % 1; x = Math.sin(2 * Math.PI * ph) * Math.exp(-t * 18); }
      else { if (i >= n) break; x = rnd() * Math.exp(-t * (e.inst === 'hat' ? 90 : 22)); }
      const k = t0 + i; if (k >= buf[0].length) break;
      buf[0][k] += x * e.v * pl; buf[1][k] += x * e.v * pr;
    }
  }
  return [buf[0].slice(L, 2 * L), buf[1].slice(L, 2 * L)];
}
if (process.argv[1] && process.argv[1].endsWith('run-score.mjs') && process.argv[2]) {
  const [l, r] = render();
  let pk = 0; for (const c of [l, r]) for (const v of c) pk = Math.max(pk, Math.abs(v));
  const g = Math.pow(10, -6 / 20) / pk; for (const c of [l, r]) for (let i = 0; i < c.length; i++) c[i] *= g; // normalise to -6 dBFS
  const { createOggEncoder } = await import('wasm-media-encoders');
  const enc = await createOggEncoder(); enc.configure({ channels: 2, sampleRate: SR, vbrQuality: Number(process.argv[3] ?? 5) });
  const parts = []; for (let i = 0; i < l.length; i += 4096) parts.push(enc.encode([l.subarray(i, i + 4096), r.subarray(i, i + 4096)]).slice());
  parts.push(enc.finalize().slice());
  (await import('node:fs')).writeFileSync(process.argv[2], Buffer.concat(parts.map((p) => Buffer.from(p))));
  console.log(`wrote ${process.argv[2]} samples=${l.length} seconds=${l.length / SR} prePeak=${pk.toFixed(3)}`);
}
