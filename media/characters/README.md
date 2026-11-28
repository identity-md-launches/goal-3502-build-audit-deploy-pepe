# PEPE RUN — character atlas

| File | What it is |
| --- | --- |
| `characters.png` | The production atlas: 512×1408 RGBA PNG, transparent, 8 columns × 22 rows of 64×64 cells. |
| `characters.json` | Atlas metadata: skin ids/names/rows/tiers, per-frame rectangles, column names, animation timing, foot anchor, hitboxes, cosmetic rules, sha256 of the PNG, license and provenance. |
| `characters-preview.png` | A 2× review sheet on a dark background with the cell grid and ground line. Not for the game. |
| `source/` | Editable source. Every pixel is generated from it (`rig.mjs`, `render.mjs`, `skins.mjs`, `build.mjs`, `png.mjs`). |
| `check.mjs` | Verifier. Exits 0 only if every check below passes. |

```sh
node media/characters/source/build.mjs   # regenerate png + json + preview (Node >= 18, no dependencies)
node media/characters/check.mjs          # verify (exit 0 = pass)
```

## Layout

- **Columns:** 0–3 `run-1..run-4` (strike / pass / strike / pass), 4–5 `duck-1, duck-2`, 6 `jump-rise`, 7 `jump-fall`.
- **Rows** are indexed by `skins[].id`:
  - 0 `classic` (free)
  - 1 `ninja`, 2 `cyber`, 3 `illuminati`, 4 `dragon`
  - 5 `pirate`, 6 `astronaut`, 7 `viking`, 8 `wizard`, 9 `punk`, 10 `zombie`, 11 `pharaoh`, 12 `knight`, 13 `robot`, 14 `skater`, 15 `magma`, 16 `frost`, 17 `phantom`, 18 `diamond`, 19 `tycoon`, 20 `samurai` (permanent)
  - 21 `royal` (weekly, gold crown and cape; `perk` in the JSON states the extra-life advantage and the weekly expiry).
- **Foot anchor:** `(32, 60)` in every cell, which is the ground line. Grounded frames end on row 59. Draw the cell at `playerX - 32, playerY - 60`. Jump frames use the same anchor.
- **Timing:** run 4 × 90 ms at base speed. Divide by `speed / baseSpeed` and clamp to at least 45 ms. Duck is 2 × 110 ms. Jump rise and jump fall are each held while `vy < 0` / `vy >= 0`.
- **Hitboxes** (`hitboxes` in the JSON) are the same for every skin: one rectangle per animation, inset from the shared body silhouette. Capes, crowns, hats, tails, wings and wisps are cosmetic and never collide.

## Art rules the source enforces

- Every skin uses the same body rig and silhouette, so scale, contact poses, physics and hitboxes are identical. A skin can only recolour the body, paint details clipped to it, or add cosmetic layers behind or in front of it.
- Cosmetics never extend ahead of the hitbox's leading edge. They never come within 5 px of the ground line and rise at most 9 px above the hitbox, so players don't read them as collision geometry.
- Nothing covers the eye. Faces are drawn in side view, facing right.
- Palette: ink-green outlines and shadows (`#0b120c`), frog green/lime, restrained gold (`#d9aa2e`). Alpha is only 0 or 255. Each cell keeps a 1 px empty gutter.

## Editing

- To add or retune a skin, edit its entry in `source/skins.mjs`: `pal`, `detail(k)`, `back(k)`, `front(k)`.
- To change a pose, edit `source/rig.mjs`. Pose changes apply to all skins.
- Rebuild, then run the check. The check re-renders the source and compares it pixel-for-pixel with the PNG, so a hand-edited PNG fails.

## License / provenance

This is original procedural pixel art written for PEPE RUN. It uses no external images, sprite sheets, fonts or AI-generated images. The mascot is an original frog character drawn for this game; it does not copy any existing character artwork. The license field (`LicenseRef-PEPE-RUN-Project-Asset`) is for the project owner to set. Clearing the "Pepe" name belongs to the legal/eligibility review the project brief already requires.
