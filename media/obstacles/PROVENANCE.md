# Obstacle atlas provenance
- Original artwork, procedurally drawn by `build_obstacles.py` (Python stdlib only; no third-party art, fonts, AI-generated images or samples).
- Regenerate: `cd media/obstacles && python3 build_obstacles.py` (deterministic; rewrites obstacles.png and obstacles.json).
- Layout: 256x128 RGBA, 64x64 cells, 4 frames x 2 rows (row 0 ground hazard = jump, row 1 hovering gate = duck).
- Silhouette: 1px near-white (#F4F1FF) outer outline + 1px dark (#140826) inner ring, so it separates from black, green and gold backdrops. Only interior accents animate; solid bounds are identical in all frames.
- Licence: original work contributed to the PEPE RUN project.
