# Painted village
- The village look comes from Google Flow (Nano Banana Pro, 1:1, x1) paintings projected onto the 3D map. Walls, paths, collisions stay 3D.
- Grid: 8x8 tiles of ~23 m, each image padded 15% per side so neighbours overlap (no cut edges).
- Each new tile's guide gets its painted neighbours pasted into the overlap, so Flow continues the same strokes.
- `tools/paint_tiles.py`: next (pick tiles + composites), match/process (align, reject drift or invented water, colour-match), mosaic (preview).
- Guides: `art_src/guides/` · raw Flow downloads: `art_src/paint/raw/` · game tiles: `public/assets/paint/` + manifest.json
- Rejected downloads are named rejected_* and go to _TRASH with MOVE.bat option 1.
