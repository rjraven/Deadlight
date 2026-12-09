# Skill feel
- Aim indicator: `src/game/indicator.js` (Albion-style). Shapes: target circle clamped to cast range, line + arrow (projectile/thrust/dash/beam), cone (melee arc), self radius (aoe/trap).
- Effects: `src/game/vfx.js` — pooled additive particles + slash crescents, shockwaves, ground decals, light columns, glyphs, dash afterimages.
- Each skill tree has an element look (`skills.fxEl`): blade/shot steel, martial/battle fire, faith/guard holy, shadow/conjury shadow, hunter nature, arcana storm. A skill's own damage element wins.
- Impact weight: hit-stop (`game.hitStop`), camera shake, flash light. Basic attacks spark + freeze briefly on contact, harder on combo finishers.
- Sounds: `sfx.skill(kind, element)` picks element-specific files (see sfx.md). Bass-heavy files get extra gain.
- Audio safety: master limiter, 28-voice cap, same-sound throttle — stops the "bad radio" crackle when many skills fire.
