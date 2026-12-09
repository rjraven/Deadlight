# Item icons
- Every item has its own painted icon: public/assets/icons/<item id>.png (96 px, transparent), listed in src/data/icon_files.json. Items without one fall back to the old pixel icons.
- Made in Google Flow (Nano Banana Pro, 1:1) as 4x4 sheets of 16 items; prompts in tools/icon_sheets.json, cut with tools/slice_icons.py.
- New item: add it to a sheet prompt (or a new sheet), generate, run the slicer, copy the PNG, add the id to icon_files.json.
