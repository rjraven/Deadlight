# Performance
- Big world, small view: src/world/stream.js hides scenery whose bounding sphere is ~55-75 m from the player (per child of the area group, two levels deep for big groups), NPCs/horses beyond 34 m, enemies beyond 32 m (undead.js). Hidden NPCs are not animated.
- Only characters within 13 m cast real shadows (each VRM shadow pass costs as much as drawing it).
- Enemy camps exist only within ~55 m (progression.js); far idle enemies skip their AI.
- Collisions use a uniform 8 m grid over the collider list (actor.js collidersNear).
- Measured headless: village 685 → ~420 draw calls, ~920k → ~400k triangles per frame.
- Places: build each building / set piece as its own child group so the streamer can cull it.
