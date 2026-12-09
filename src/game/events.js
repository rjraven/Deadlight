// World events: Blood Moon nights, Grave Breaches (wave survival + reward chest), wandering champions, daily bounties.
import * as THREE from 'three';
import { hash, ITEMS } from './items.js';
import { makeChampion, VARIANTS, villageLevel } from './progression.js';
import { dropGear } from './loot.js';

const V = (x, z) => new THREE.Vector3(x, 0, z);
const NAMES = ['Gorrath the Unburied', 'Saint Velka, Twice-Dead', 'The Lantern Thief', 'Old Marrow', 'Hask the Hollow', 'The Weeping Reeve', 'Mother Cinder', 'Brannoc Ninefingers'];
// fallback anchors around the original village (used until regions.json adds its own)
const BASE_BREACH = [[-42, -30], [48, 6], [6, 44], [-10, -50], [-52, -12]], BASE_CHAMP = [[-38, -38], [52, -20], [-20, 46]];

function inRegion(R, x, z) {
  const a = R.area; if (!a) return false; if (a.type === 'circle') return Math.hypot(x - a.x, z - a.z) < a.r;
  let ins = false; const P = a.pts; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins; } return ins;
}

export class Events {
  constructor(g, regions = []) {
    this.g = g; this.regions = regions; this.bloodMoon = false; this.breach = null; this.champ = null;
    this.breachT = 150; this.champT = 240; this.bounties = null; this.bDay = 0;
  }
  regionAt(x, z) { return this.regions.find((R) => inRegion(R, x, z)) || null; }
  levelAt(x, z) { const R = this.regionAt(x, z); if (R) return Math.round((R.lvl[0] + R.lvl[1]) / 2); return villageLevel(x, z) + 1; }
  anchors(kind) { const out = []; for (const R of this.regions) for (const a of R.anchors?.[kind] || []) out.push(a); return out.length ? out : kind === 'breach' ? BASE_BREACH : BASE_CHAMP; }
  pick(list, salt) { return list[hash(salt + ':' + this.g.weather.day + ':' + Math.floor(this.g.time)) % list.length]; }
  zoneName(x, z) { return this.regionAt(x, z)?.name || this.g.zoneAt(x, z)?.name || 'the wilds'; }

  update(dt) {
    const g = this.g, w = g.weather; if (!g.player || g.mode !== 'play') return;
    // ---- Blood Moon: every third night
    const bm = w.isNight && w.day % 3 === 0;
    if (bm !== this.bloodMoon) {
      this.bloodMoon = bm;
      if (bm) { g.hud.banner('THE BLOOD MOON RISES'); g.hud.toast('Blood Moon: enemies hit harder · double XP · better loot · more champions'); g.sfx.play('boss_warn', 0.6); for (const e of g.area.enemies) if (!e.dead) { e.dmgMul = (e.dmgMul || 1) * 1.25; e.bmBoost = true; } }
      else { g.hud.toast('The Blood Moon sets'); for (const e of g.areas.village.enemies) if (e.bmBoost) { e.dmgMul /= 1.25; e.bmBoost = false; } }
    }
    w.bloodK = THREE.MathUtils.lerp(w.bloodK || 0, bm && !w.indoor ? 1 : 0, Math.min(1, dt * 0.5));
    // ---- Grave Breach
    if (!this.breach && (this.breachT -= dt) <= 0) this.openBreach();
    if (this.breach) this.tickBreach(dt);
    // ---- Wandering champion
    if ((!this.champ || this.champ.u.dead) && (this.champT -= dt) <= 0) this.spawnChampion();
    if (this.champ && !this.champ.u.dead) this.tickChampion(dt);
    // ---- bounties roll over each day
    if (this.bDay !== w.day) this.rollBounties();
  }

  // ---------------- Grave Breach ----------------
  openBreach() {
    const g = this.g, [x, z] = this.pick(this.anchors('breach'), 'breach'); const pos = V(x, z), lvl = this.levelAt(x, z);
    const grp = new THREE.Group(); grp.position.copy(pos);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.12, 8, 32), new THREE.MeshBasicMaterial({ color: '#b84aff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    const core = new THREE.Mesh(new THREE.CircleGeometry(1.32, 32), new THREE.MeshBasicMaterial({ color: '#2a0a3a', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    ring.position.y = core.position.y = 1.7; grp.add(ring, core); g.areas.village.group.add(grp);
    const light = g.fxLight ? g.fxLight(pos.clone().setY(1.7), '#b84aff', 8, 10) : null;
    this.breach = { pos, lvl, grp, ring, core, light, state: 'open', wave: 0, units: [], t: 240, zone: this.zoneName(x, z) };
    g.hud.banner('A GRAVE BREACH TEARS OPEN'); g.hud.toast(`Grave Breach in ${this.breach.zone} (Lv ${lvl}) — check the map (M)`); g.sfx.play('summon_rise', 0.6);
  }
  tickBreach(dt) {
    const g = this.g, B = this.breach, p = g.player; B.ring.rotation.z += dt * 1.5; B.ring.lookAt(g.px.cam.position.x, 1.7, g.px.cam.position.z); B.core.quaternion.copy(B.ring.quaternion);
    if (Math.random() < dt * 20) g.vfx?.emit(B.pos.clone(), { count: 2, color: '#b84aff', core: '#f0d8ff', speed: 0.6, up: 0.4, rise: 1.4, radius: 1.2, life: 0.9, size: 6, grav: 0, y: 1.7 });
    const near = p.pos.distanceTo(B.pos) < 14;
    if (B.state === 'open') { if (near) { B.state = 'fight'; this.nextWave(); g.hud.banner('SURVIVE THE BREACH'); } else if ((B.t -= dt) <= 0) this.closeBreach(false); return; }
    if (B.state === 'fight') {
      if (p.pos.distanceTo(B.pos) > 40) { g.hud.toast('You fled the breach — it collapses'); return this.closeBreach(false); }
      if (B.units.every((u) => u.dead)) { if (B.wave >= 3) this.closeBreach(true); else this.nextWave(); }
    }
  }
  nextWave() {
    const g = this.g, B = this.breach; B.wave++; const n = 2 + B.wave * 2; B.units = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.28 + B.wave, r = 2.5 + (i % 3);
      const type = B.wave === 3 && i === 0 ? 'revenant' : ['ghoul', 'ghoul', 'wraith'][i % 3];
      const u = g.camps.spawnAt(type, B.pos.x + Math.cos(a) * r, B.pos.z + Math.sin(a) * r, B.lvl + (B.wave === 3 ? 1 : 0), { tint: VARIANTS.pale });
      if (B.wave === 3 && i === 0) makeChampion(u, hash('breach' + g.time));
      u.breach = true; B.units.push(u); g.vfx?.burst(u.pos.clone().setY(1), 'shadow', 0.8); }
    g.hud.toast(`Wave ${B.wave} / 3`); g.sfx.play('boss_warn', 0.4, 1.2); g.vfx?.shockwave(B.pos, 4, 'shadow', 0.5);
  }
  closeBreach(won) {
    const g = this.g, B = this.breach; this.breach = null; this.breachT = 240 + Math.random() * 180;
    g.areas.village.group.remove(B.grp); if (B.light) B.light.userData.free = true;
    if (!won) return;
    g.hud.banner('BREACH SEALED'); this.progress('breach'); g.skills.gainXP(Math.round(60 * (1 + B.lvl * 0.25)));
    const seed = hash('chest' + g.time), items = [dropGear(B.lvl + 1, seed, { minTier: 2, luck: 1 }), dropGear(B.lvl, seed + 3, { minTier: 1, luck: 0.6 }), { id: 'scrap_iron', qty: 4 + B.lvl }, { id: 'arcane_dust', qty: 1 + Math.floor(B.lvl / 8) }];
    if (hash('leg' + seed) % 100 < 12) items.push(dropGear(B.lvl + 2, seed + 9, { rarity: 'legendary' }));
    this.chest(B.pos.clone(), items, 'Breach Chest', 30 + B.lvl * 6);
  }
  chest(pos, items, label, coins = 0) {
    const g = this.g, id = 'chest:' + hash(label + g.time); const c = { id, label, items, area: 'village', pos: [pos.x, pos.z] }; g.containers.set(id, c); g.inv.coins += coins; if (coins) g.hud.toast(`+${coins} coins`);
    const A = g.areas.village; A.interact.push({ kind: 'loot', pos: pos.clone(), radius: 1.3, label, id });
    const box = new THREE.Group(); const wood = new THREE.MeshStandardMaterial({ color: '#5a3a22', roughness: 0.8 }), gold = new THREE.MeshStandardMaterial({ color: '#e8c66a', metalness: 0.7, roughness: 0.35, emissive: '#5a3a0a', emissiveIntensity: 0.4 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 0.6), wood); body.position.y = 0.25; const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10, 1, false, 0, Math.PI), wood); lid.rotation.z = Math.PI / 2; lid.position.y = 0.5;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.08, 0.64), gold); band.position.y = 0.42; box.add(body, lid, band); box.position.copy(pos); A.group.add(box);
    g.vfx?.column(pos, 'holy', 4, 0.6, 1.2); g.vfx?.burst(pos.clone().setY(0.6), 'holy', 1.4); g.sfx.play('level_up', 0.5);
  }

  // ---------------- wandering champion ----------------
  spawnChampion() {
    const g = this.g, list = this.anchors('champion'), [x, z] = this.pick(list, 'champ'), lvl = this.levelAt(x, z) + 2; const seed = hash('champ' + g.time);
    const u = g.camps.spawnAt(['revenant', 'ghoul', 'revenant'][seed % 3], x, z, lvl, {}); makeChampion(u, seed, 3); u.title = NAMES[seed % NAMES.length]; u.named = true; u.state = 'idle';
    u.maxhp = u.hp = Math.round(u.maxhp * 1.5); const escorts = [0, 1].map((i) => { const e = g.camps.spawnAt('ghoul', x + (i ? 1.5 : -1.5), z + 1, lvl - 1, {}); e.state = 'idle'; return e; });
    this.champ = { u, escorts, route: list, leg: 0, zone: this.zoneName(x, z) }; this.champT = 300 + Math.random() * 200;
    g.hud.toast(`${u.title} (Lv ${lvl}) roams ${this.champ.zone}`); g.sfx.play('revenant_groan', 0.5, 0.8);
  }
  tickChampion(dt) {
    const C = this.champ, u = C.u; if (u.state !== 'idle') return; // fighting
    const [tx, tz] = C.route[C.leg % C.route.length]; if (Math.hypot(u.pos.x - tx, u.pos.z - tz) < 3) { C.leg++; }
    // drift the home point along the route so the idle wander walks it
    u.home.lerp(V(tx, tz), Math.min(1, dt * 0.05)); for (const e of C.escorts) if (!e.dead && e.state === 'idle') e.home.copy(u.home);
  }

  // ---------------- bounties ----------------
  rollBounties() {
    const g = this.g, d = g.weather.day; this.bDay = d; const L = g.skills.level, types = ['ghoul', 'wraith', 'revenant'];
    const zones = this.regions.length ? this.regions : [{ id: 'graveyard', name: 'Old Graveyard Fields' }, { id: 'pinewood', name: 'Northern Pinewood' }, { id: 'eastwatch', name: 'East Watch' }];
    const z = zones[hash('bz' + d) % zones.length], t = types[hash('bt' + d) % 3];
    this.bounties = [
      { id: 'kill', text: `Destroy 15 ${t}s`, type: t, need: 15, have: 0, reward: { coins: 60 + L * 8, xp: 80 + L * 20, mats: [{ id: 'scrap_iron', qty: 6 }] } },
      { id: 'zone', text: `Slay 20 undead in ${z.name}`, zone: z.id, need: 20, have: 0, reward: { coins: 80 + L * 10, xp: 120 + L * 25, mats: [{ id: 'arcane_dust', qty: 2 }] } },
      { id: 'champ', text: 'Kill 2 champions (gold nameplates)', need: 2, have: 0, reward: { coins: 120 + L * 12, xp: 160 + L * 30, gear: true } },
      { id: 'breach', text: 'Seal a Grave Breach', need: 1, have: 0, reward: { coins: 150 + L * 15, xp: 200 + L * 35, mats: [{ id: 'ember_core', qty: 1 }] } },
    ];
  }
  progress(kind, e) {
    for (const b of this.bounties || []) {
      if (b.done) continue;
      if (kind === 'kill' && ((b.id === 'kill' && e.type === b.type) || (b.id === 'zone' && (e.region === b.zone || this.g.zoneAt(e.pos.x, e.pos.z)?.id === b.zone)) || (b.id === 'champ' && e.champion))) b.have++;
      if (kind === 'breach' && b.id === 'breach') b.have++;
      if (b.have >= b.need) this.complete(b);
    }
  }
  complete(b) {
    const g = this.g, R = b.reward; b.done = true; g.inv.coins += R.coins; g.skills.gainXP(R.xp); for (const m of R.mats || []) g.inv.add({ ...m });
    if (R.gear) g.inv.add(dropGear(g.skills.level, hash('bounty' + g.time), { minTier: 2, luck: 0.5 }));
    g.hud.banner('BOUNTY COMPLETE'); g.hud.toast(`${b.text} — +${R.coins} coins, +${R.xp} XP`); g.sfx.play('level_up', 0.5);
  }
  onKill(e) { this.progress('kill', e); }
  boardText() {
    const lines = (this.bounties || []).map((b) => `${b.done ? '✔' : '◇'} ${b.text}  (${Math.min(b.have, b.need)}/${b.need})  — ${b.reward.coins} coins${b.reward.gear ? ' + rare gear' : ''}`);
    return lines.join('\n') + `\n\nNew bounties every day.${this.bloodMoon ? ' The Blood Moon is up: double XP tonight.' : ''}`;
  }
  markers() {
    const out = []; if (this.breach) out.push({ x: this.breach.pos.x, z: this.breach.pos.z, col: '#b84aff', label: 'Breach' });
    if (this.champ && !this.champ.u.dead) out.push({ x: this.champ.u.pos.x, z: this.champ.u.pos.z, col: '#ffd86a', label: this.champ.u.title });
    return out;
  }
}
export { ITEMS };
