# PEPE RUN sound effects

`cues.wav` is a 44.1 kHz, mono, signed 16-bit PCM sprite. `cues.json` maps
each cue to `[startMs, endMs]`; ends are exclusive. The 80 ms or longer gaps
between cues are intentional guard intervals for independent playback.

The editable, dependency-free synthesis source is `synthesize.js`. It uses
seeded noise and additive/swept oscillators, so regeneration is deterministic:

```sh
node media/sfx/synthesize.js
node media/sfx/check.js
```

The source is original procedural synthesis; no third-party samples are used.
