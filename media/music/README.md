# PEPE RUN — music: `run.ogg`

Original chiptune loop composed and synthesised for PEPE RUN (no samples, no third-party material).

| Property | Value |
|---|---|
| File | `media/music/run.ogg` (Ogg Vorbis, stereo, 44.1 kHz, VBR q5, 785,213 B) |
| sha256 | `bfbfd1d9bf79b231af364c2b0ba772913086b9c356fd81a3148bc8d7dca7b4fc` |
| Tempo | 150 BPM, 4/4, 24 bars (A 8 · B 8 · A' 6 + 2-bar turnaround) |
| Exact loop | 1,693,440 samples = **38.400 s** (loop point = end of file → sample 0) |
| Key / harmony | A minor: Am–F–C–G, B section Dm–F–Am–E, turnaround ends on E (V) resolving to Am downbeat |
| Voices | triangle 8th-note bass pulse, 12.5%/50% square arp, 25% pulse lead hook w/ vibrato, sine kick, noise snare/hat |

## Source
- `run-score.mjs` — editable score (PROG, HOOK, HOOK_B arrays) and synthesiser. Rendered twice in sequence and
  the 2nd pass kept, so note tails at the end wrap into the start (seamless join). Normalised to −6 dBFS peak for
  headroom under SFX. Build: `npm i wasm-media-encoders && node run-score.mjs run.ogg 5`.
- `measure.mjs` — decodes with `@wasm-audio-decoders/ogg-vorbis` and reports duration, peak, RMS, join delta.

## Measured (decoded run.ogg)
- channels 2, sampleRate 44100, samples 1,693,440, seconds 38.4, decode errors 0
- peak 0.4926 (−6.15 dBFS), RMS −19.51 dBFS
- loop join |last−first| L 0.0072 / R 0.0025 vs mean adjacent-sample delta 0.0126 (max 0.3131) → no click

## Provenance
Written 2026-11-28 by an AI contributor (Claude) for the IdentityMD PEPE RUN goal; melody and arrangement original.
