// Grinding layer: enemy levels, champion modifiers, region camps that respawn, XP rules.
import * as THREE from 'three';
import { Undead } from '../actors/undead.js';
import { hash } from './items.js';

export const LEVEL_CAP = 40;

// regional looks for the same undead types
export const VARIANTS = {
  ashen: { skin: '#7a706a', eyes: '#ff8a3a' }, drowned: { skin: '#5a7a6a', eyes: '#6affd8', wet: true }, deep: { skin: '#4a5a4a', eyes: '#a8ff6a' },
  ash: { skin: '#9a9088', eyes: '#ffd86a' }, pale: { skin: '#d8d0c0', eyes: '#ff4a4a' },
};

// stats grow with level: about x5 hp and x3.6 damage between level 1 and 30
export function scaleEnemy(u, lvl) {
  lvl = Math.max(1, Math.round(lvl)); const k = lvl - 1, D = u.D;
  u.lvl = lvl; u.maxhp = u.hp = Math.round((u.baseHp ?? (u.baseHp = u.maxhp)) * (1 + 0.15 * k));
  u.stats.atk = Math.round(D.atk * (1 + 0.09 * k)); u.stats.matk = Math.round(D.matk * (1 + 0.09 * k));
  u.stats.def = Math.round(D.def * (1 + 0.08 * k)); u.stats.mdef = Math.round(D.mdef * (1 + 0.08 * k));
  u.dmgMul = 1 + 0.09 * k; u.xp = Math.round((u.xpBase || 15) * (1 + 0.14 * k)); return u;
}

export const AFFIXES = {
  vampiric: { name: 'Vampiric', color: '#c83a4a', apply: (u) => { u.lifesteal = 0.35; } },
  frenzied: { name: 'Frenzied', color: '#ff8a3a', apply: (u) => { u.speed *= 1.4; u.cdMul = 0.65; } },
  armored: { name: 'Armored', color: '#a8b8c8', apply: (u) => { u.stats.def = Math.round(u.stats.def * 1.6 + 10); u.heavy = true; } },
  burning: { name: 'Burning', color: '#ff6a1a', apply: (u) => { u.onHitStatus = { id: 'burning', chance: 0.6, duration: 4 }; } },
  frozen: { name: 'Frostbound', color: '#8ae0ff', apply: (u) => { u.onHitStatus = { id: 'chilled', chance: 0.7, duration: 3 }; } },
  warded: { name: 'Warded', color: '#d8c8ff', apply: (u) => { u.physResist = Math.min(0.7, (u.physResist || 0) + 0.4); } },
  giant: { name: 'Giant', color: '#e8c66a', apply: (u) => { u.maxhp = u.hp = Math.round(u.maxhp * 1.8); u.actor.group.scale.multiplyScalar(1.3); u.heavy = true; } },
  splitting: { name: 'Splitting', color: '#9ad86a', apply: (u) => { u.splits = 2; } },
};

export function makeChampion(u, seed, n = 2) {
  const keys = Object.keys(AFFIXES); const picks = []; let s = seed;
  for (let guard = 0; picks.length < Math.min(n, keys.length) && guard < 200; guard++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; const k = keys[(s >>> 16) % keys.length]; if (!picks.includes(k)) picks.push(k); }
  u.champion = picks; u.maxhp = u.hp = Math.round(u.maxhp * 3); u.dmgMul = (u.dmgMul || 1) * 1.35; u.xp = Math.round((u.xp || 15) * 4);
  for (const k of picks) AFFIXES[k].apply(u);
  u.title = picks.map((k) => AFFIXES[k].name).join(' ') + ' ' + cap(u.type);
  u.actor.group.traverse((o) => { if (o.isMesh && o.material?.emissive) { o.material = o.material.clone(); o.material.emissive.set(AFFIXES[picks[0]].color); o.material.emissiveIntensity = 0.18; } });
  return u;
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// XP for a kill: scaled by the enemy's level, cut hard for enemies far below the player so grinding moves outward
export function killXP(g, t) {
  let xp = t.xp ?? 15; const d = (g.skills.level || 1) - (t.lvl || 1);
  if (d > 8) xp *= 0.15; else if (d > 5) xp *= 0.4; else if (d < -3) xp *= 1.25;
  xp *= 0.6; // quests and exploring carry most of the levelling; killing is not the main road
  if (g.events?.bloodMoon) xp *= 2; return Math.max(1, Math.round(xp));
}

// Camps from regions.json: spawn a pack, respawn it once cleared and the player has moved away.
export class Camps {
  constructor(g) { this.g = g; this.list = []; }
  // camps are only populated while the player is near (big world: hundreds of undead would never all be alive at once)
  load(regions) { for (const R of regions || []) (R.camps || []).forEach((c, i) => this.list.push({ ...c, region: R.id, id: `${R.id}:${i}`, units: [], timer: 0, live: false, cleared: false })); }
  spawn(c) {
    const g = this.g, A = g.areas.village; const day = g.weather.day || 1; c.units = []; c.gen = (c.gen || 0) + 1; c.live = true; c.cleared = false;
    for (let k = 0; k < c.count; k++) {
      const seed = hash(`${c.id}:${k}:${c.gen}:${day}`), ang = (seed % 628) / 100, r = ((seed >>> 8) % 100) / 100 * c.r;
      const type = c.types[seed % c.types.length], lvl = c.lvl[0] + (seed % (c.lvl[1] - c.lvl[0] + 1));
      const u = new Undead(g.bases[seed % 3 ? 'male' : 'female'], type, seed, { x: c.x + Math.cos(ang) * r, z: c.z + Math.sin(ang) * r, nightOnly: !!c.night_only, spawnId: 'camp:' + c.id + ':' + k, tint: VARIANTS[c.variant] });
      u.xpBase = g.skillData.progression.xp_curve.enemy_xp?.[type] || 15; scaleEnemy(u, lvl); u.camp = c; u.region = c.region;
      if (VARIANTS[c.variant]?.wet) u.alwaysWet = true;
      const champChance = (g.events?.bloodMoon ? 0.18 : 0.07); if (((seed >>> 4) % 1000) / 1000 < champChance) makeChampion(u, seed);
      A.enemies.push(u); A.group.add(u.group); c.units.push(u);
    }
  }
  update(dt) {
    const p = this.g.player; if (!p || this.g.areaId !== 'village') return; let spawned = 0;
    for (const c of this.list) {
      const d = Math.hypot(p.pos.x - c.x, p.pos.z - c.z);
      if (c.live && c.units.every((u) => u.dead)) { c.live = false; c.cleared = true; c.timer = 0; }
      if (c.cleared) { c.timer += dt; if (c.timer >= Math.max(300, c.respawn || 0) && d > 45) { c.cleared = false; this.cull(c); } continue; }
      if (!c.live && d < 55 && spawned < 1) { this.cull(c); this.spawn(c); spawned++; } // one camp per frame: no hitch
      else if (c.live && d > 85 && c.units.every((u) => u.dead || u.state === 'idle')) { this.cull(c); c.live = false; } // walked away: despawn, it comes back fresh
    }
  }
  cull(c) { const A = this.g.areas.village; for (const u of c.units) { A.group.remove(u.group); const i = A.enemies.indexOf(u); if (i >= 0) A.enemies.splice(i, 1); } }
  // splitting champions etc. spawn helpers
  spawnAt(type, x, z, lvl, extra = {}) {
    const g = this.g, A = g.areas.village; const seed = hash(`x${x}:${z}:${g.time}`);
    const u = new Undead(g.bases[seed % 2 ? 'male' : 'female'], type, seed, { x, z, spawnId: 'tmp:' + seed, tint: extra.tint }); u.xpBase = g.skillData.progression.xp_curve.enemy_xp?.[type] || 15; scaleEnemy(u, lvl); Object.assign(u, extra.props || {});
    u.state = 'chase'; A.enemies.push(u); A.group.add(u.group); return u;
  }
}

// level for the original village spawns (no regions data): grows with distance from the village square
export function villageLevel(x, z) { const d = Math.hypot(x, z + 4); return Math.max(1, Math.min(8, Math.round(1 + (d - 20) / 9))); }
export const V3 = THREE.Vector3;
