# Quests & exploring
- Content: `src/data/quests.json` (npcs + quests). Engine: `src/game/quests.js`.
- Main story (★) leads region by region: The Lantern's Call → The Cracked Seal (barrow) → Ash on the Wind (Ashen Fields) → What the Mire Keeps → Beneath the Pines → The Ashen Bishop → The Bottom of the Pale. Side quests from Marta, Pim, Wenna, Edda and Harl.
- Step types: talk, goto, examine, collect, kill (optional region), named (spawns a named elite; `boss` shows the boss bar), discover, discover_all, learn, have (item count), upgrade, warden.
- Positions are `[x,z]` or references into regions.json: `{region, landmark|chest|camp|boss|npc|gate}`.
- People with a quest show `!`, people waiting for you show `?`. Tracked quest: top-left text + distance, gold arrow around the player, gold map marker. J = quest log (click a quest to track it).
- Exploring pays: first visit to a region (banner + XP), each landmark (XP), hidden caches at regions.json chest spots (one-time loot).
- Quests give most XP; kill XP is reduced (x0.6, far less for enemies well below you).
