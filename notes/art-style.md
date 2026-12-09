# Art style
- 3D rendered at ~270 px tall, upscaled with hard pixels
- Fixed camera 52° pitch, from the south-east
- Warm point lights vs cool purple ambient; bloom, haze, grain, 40-level dither
- Wet ground = planar reflections masked to roads, sidewalks, puddles
- Tuning: `src/core/pixel.js` (grade), `src/world/weather.js` (time-of-day keys)
