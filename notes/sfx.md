# Sound
- Drop .ogg/.wav files in `public/assets/sfx/` named like `rain_loop.ogg`, `swing_1.ogg`, `swing_2.ogg`
- Run BUILD.bat (it writes manifest.json), then PLAY.bat
- Names the game looks for: see `SFX_NAMES` in `src/core/audio.js`
- Missing sounds fall back to built-in synthesized ones

## Skill sounds (generated: `python3 tools/gen_skill_sfx.py`, names in manifest.json)
- whoosh_light, whoosh_heavy, dash_burst, impact_heavy, impact_magic, slam_earth, boss_warn, boss_slam, chain_finisher, counter_parry, charge_up, beam_loop (1.5 s seamless loop)
- fire_cast, fire_impact, frost_cast, frost_shatter, storm_cast, lightning_strike, holy_cast, holy_impact, shadow_cast, shadow_impact, nature_cast, buff_up, heal_glow, summon_rise, trap_set, arrow_volley
- 2-3 variations each (`name_1.ogg` ...), mono 44.1 kHz, peak about -3 dBFS; add the names to `SFX_NAMES` in `src/core/audio.js` to play them.
