# PEPE RUN — free practice view (`web/`)

**RUN. SURVIVE. WIN.** This is the playable free-practice page. Nothing on it needs a wallet or IMD.
Paid play, skins and Royal are only placeholders here (a disabled "coming soon" panel) until the wallet and contract items wire them in.

## Files

| Path | Role |
| --- | --- |
| `web/index.html` | Entry point. Headline, slogan, HUD, playfield canvas, **Play practice**, touch pad, practice ranking |
| `web/css/practice.css` | Mobile-first black / neon green / gold pixel arcade styles |
| `web/js/main.mjs` | Boot: loads `../game/engine.mjs` (relative to the page), media, wires DOM, loop, pause |
| `web/js/session.mjs` | Fixed 60 Hz stepping (`createRun(seed,false)` / `stepRun(state,mask)`), interpolation, pause/countdown, death, replay |
| `web/js/controls.mjs` | Keyboard + pointer → mask (1 = jump, 2 = duck), with tap latching |
| `web/js/hud.mjs` | Pure HUD state: meters, m/s, time, overlays, live-region text |
| `web/js/storage.mjs` | Local personal best + top‑10 practice ranking (`localStorage`, key `peperun.practice.v1`) |
| `web/js/render.mjs` | Canvas renderer (no smoothing, DPR aware, parallax worlds, sprite sheets, vector fallback) |
| `web/js/audio.mjs` | Opt-in audio: `run.ogg` music, `cues.wav` sliced by `cues.json` |
| `web/js/perf.mjs` | Frame meter |
| `web/tests/` | `node:test` suite + a stand-in engine with the same contract (tests only) |

## Engine contract used

`createRun(seed, royal=false)` → state; `stepRun(state, buttons)` → next state, one 60 Hz tick.
State fields read: `tick, distanceMm, speedMmPerSec, heightPx (feet above ground), ducking, alive, obstacles[]`
with `{id, kind, xPx, widthPx, bottomPx, heightPx}`, `xPx` relative to the runner's front foot.
Practice always passes `royal=false`. The seed is a fresh `crypto.getRandomValues` uint32 and is shown in the footer.
The page works whether `stepRun` returns a new object or changes the state in place (each tick is snapshotted).

## Media used (paths relative to `web/index.html`)

- `../media/characters/characters.png`: 64 px cells. Row 0 is Classic. Columns 0–3 run, 4–5 duck, 6 rise, 7 fall.
- `../media/obstacles/obstacles.png`: 64 px cells. Row 0 ground, row 1 overhead (`bottomPx > 0`). The column comes from a hash of `kind`, and the sprite is stretched over the exact hitbox.
- `../media/backgrounds/backgrounds.png`: 320×128 cells. Each row is a world (changes every 500 m and wraps). Columns are far/mid/near parallax.
- `../media/logo/logo.png`, `../media/music/run.ogg`, `../media/sfx/cues.wav` + `cues.json` (`{"name":[startMs,endMs]}`). Cue aliases: jump, duck/slide, death/die/hit/crash, milestone/score, best/record, start/go.
- If an image is missing, the renderer draws blocks in the arcade colours, so the game stays playable. If audio is missing, the game stays silent.

## Serve the merged tree

The page imports `../game/engine.mjs` and `../media/…`, so serve the **repository root**, not `web/`:

```sh
cd <repo root>
python3 -m http.server 8080        # or: npx serve -l 8080 .
# open http://localhost:8080/web/
```

ES modules need http(s), so `file://` will not work. If the engine is missing, the page shows a red alert naming the URL it tried.

## Tests

```sh
node --test web/tests/*.test.mjs
```

The suite covers controls (key map, tap latching, holds, repeats, blur, touch pads, start-press swallowing) and HUD state for every phase. It also checks records, fixed-step timing, the frame cap, interpolation, the visibility pause and countdown, death → personal best/rank, the replay grace period, sprite frame choice, cue lookup, the frame meter and the page structure.
The last test runs a session against the real `game/engine.mjs` and is skipped until the merged tree has that file.

## Measure frames

- Open `http://localhost:8080/web/?perf=1` to get a live overlay: fps, average/p95 frame ms, frames over 20 ms, engine ticks per frame and dropped ms.
- In the console: `peperunPerf.reset()`, play for about 30 s, then `peperunPerf.stats()`. Target: `fps ≈ 60`, `p95Ms ≤ 17.5`, `longFrames` near 0, `ticksPerFrame ≈ 1` (on a 120 Hz screen it is ≈ 0.5, which is fine because the simulation stays at 60 Hz).
- To profile, record in DevTools → Performance with 4× CPU throttling. `droppedMs > 0` means a stall longer than 8 ticks. The game slows down in that case rather than teleporting obstacles.

## Exercise controls

**Desktop:** Space / ↑ / W jump, ↓ / S duck (hold), P or Esc pause/resume, Enter start/replay, M sound.
The key that starts a run is swallowed, so starting does not also jump. After death, jump only replays once 450 ms have passed, so a held key does not restart by accident. The **Run again** button works at once.

**Touch:** use the ▲ JUMP / ▼ DUCK pads (two fingers work: hold duck and tap jump). Tapping the playfield also jumps, starts and replays.
To test, use DevTools device mode (iPhone SE 375×667, Pixel 7) or a real phone on the LAN at `http://<lan-ip>:8080/web/`.
The headline, HUD, playfield, Play practice and the pads should all fit on the first screen with no scrolling.

**Fair pause:** switching tabs or apps (`visibilitychange`, `pagehide`) or blurring the window freezes the run. No ticks run while it is frozen, and held inputs are dropped. Resuming starts a 3‑second countdown before ticking again. Hidden time is never fast-forwarded.

**Accessibility:** a polite live region announces ready/paused/countdown/game-over text. The pads expose `aria-pressed`. Focus moves to the main button when an overlay opens. Focus rings are gold. Reduced motion is respected.
