# Levels & enemies
- Level cap 40 (`LEVEL_CAP` in src/game/progression.js). Enemies have levels: village 1-8 by distance from the square, regions from their camps (regions.json).
- Enemy stats scale per level (hp +15%, damage +9%, defence +8%). Nameplates show level (red = 5+ above you, grey = far below).
- Camps spawn only within ~55 m of the player and despawn when you walk away; a cleared camp returns after 5+ minutes.
