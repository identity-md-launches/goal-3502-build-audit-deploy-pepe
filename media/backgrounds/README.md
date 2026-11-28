# PEPE RUN parallax backgrounds

Load `backgrounds.png` with the cell rectangles in `backgrounds.json`. Stack far, mid, and near in that order behind gameplay sprites. Position the shared ground line at cell-local y=104. Each scroll ratio multiplies the world's camera displacement in source pixels. Wrap each layer at 320 source pixels, drawing enough repeats to fill the viewport. Sample the cell rectangles with nearest-neighbor filtering and clamp samples to the cell bounds to avoid sampling adjacent atlas cells.

The map suggests entering Lily Marsh at 0 m, Neon Rooftops at 400 m, and Ruined Observatory at 1,000 m. Continue looping the observatory after the final transition.

## Source and provenance

The artwork was created for this item with original pixel shapes, authored palettes, and fixed-seed detail placement. All geometry and colors are editable in `atlas_source.py`. The atlas contains no imported artwork, fonts, textures, or external dependencies.

From the repository root, regenerate and check with Python 3.

```sh
python3 media/backgrounds/atlas_source.py
python3 media/backgrounds/check_atlas.py
```
