// Medieval undead: ghoul (fast), revenant (armored, heavy), wraith (floating spirit, ranged).
import * as THREE from 'three';
import { Actor } from './actor.js';
import { ITEMS, ENEMY_OUTFITS } from '../game/items.js';

export const UNDEAD = {
  ghoul: { hp: 60, atk: 14, matk: 0, def: 4, mdef: 2, speed: 2.7, sight: 10, reach: 1.15, wind: 0.45, cd: 1.1, xp: 18, skin: '#8a9a7e', eyes: '#ff5a3a', scale: 0.97, dmg: 9, loot: 'ghoul' },
  revenant: { hp: 220, atk: 26, matk: 0, def: 22, mdef: 8, speed: 1.35, sight: 9, reach: 1.6, wind: 0.85, cd: 2.0, xp: 70, skin: '#6a6a72', eyes: '#7ad8ff', scale: 1.08, dmg: 22, heavy: true, loot: 'revenant' },
  wraith: { hp: 90, atk: 10, matk: 18, def: 6, mdef: 14, speed: 2.0, sight: 13, reach: 7, wind: 0.6, cd: 2.4, xp: 35, skin: '#b8c8e0', eyes: '#c8a8ff', scale: 1.0, dmg: 12, ranged: true, float: true, opacity: 0.55, physResist: 0.45, loot: 'wraith' },
};

export class Undead {
  constructor(base, type, seed, opts = {}) {
    const D = UNDEAD[type]; this.type = type; this.D = D; this.seed = seed; this.team = 'enemy'; this.undead = true;
    this.actor = new Actor(base, { kind: type, tint: { skin: opts.tint?.skin || D.skin, eyes: opts.tint?.eyes || D.eyes, opacity: D.opacity }, mask: 2, hair: '#2a2622' });
    const outfits = ENEMY_OUTFITS[type] || []; this.outfit = opts.outfit || outfits[seed % Math.max(1, outfits.length)] || [];
    const eq = {}; for (const id of this.outfit) { const it = ITEMS[id]; if (it?.slot) eq[it.slot] = { id, qty: 1 }; }
    this.actor.dress(eq); this.actor.group.scale.setScalar(D.scale);
    this.maxhp = this.hp = opts.hp ?? D.hp; this.stats = { atk: D.atk, matk: D.matk, def: D.def, mdef: D.mdef, crit: 0.05, resist: {} };
    this.weak = type === 'wraith' ? { holy: 2.0, fire: 1.2 } : { holy: 1.4, fire: 1.25 };
    this.physResist = D.physResist || 0; this.heavy = !!D.heavy; this.radius = 0.35;
    this.state = 'idle'; this.windup = -1; this.home = new THREE.Vector3(opts.x, 0, opts.z); this.pos.set(opts.x, 0, opts.z);
    this.speed = D.speed * (0.9 + (seed % 5) * 0.05); this.atkCd = 1 + (seed % 10) / 10; this.t = 0; this.lostT = 0; this.status = {};
    this.actor.yaw = (seed % 628) / 100; this.actor.group.rotation.y = this.actor.yaw;
    this.dead = !!opts.dead; this.nightOnly = !!opts.nightOnly; this.spawnId = opts.spawnId;
    if (this.dead) { this.actor.rig.play('die', 0.01); }
  }
  get pos() { return this.actor.pos; }
  get group() { return this.actor.group; }

  onHurt(dmg, src) { this.state = 'chase'; if (!this.heavy || dmg > 30) { this.actor.rig.play(dmg > this.maxhp * 0.3 ? 'stagger' : 'hit'); this.stagger = this.heavy ? 0.2 : 0.4; this.windup = -1; } }

  // Corpses stay while the player is close, then slowly fade once the player has walked away.
  updateCorpse(dt, g) {
    if (!this.group.visible) return;
    this.corpseT = (this.corpseT || 0) + dt;
    const away = this.pos.distanceTo(g.player.pos) > 9;
    this.awayT = away ? (this.awayT || 0) + dt : 0;
    if (!this.fading && this.corpseT > 5 && this.awayT > 3) {
      this.fading = 1; this.setMask?.(0); this.actor.setMask(0);
      this.group.traverse((o) => { if (o.isMesh) { const m = (o.material = o.material.clone()); m.transparent = true; m.depthWrite = false; m.userData.baseOpacity = m.opacity ?? 1; } });
    }
    if (this.fading) {
      this.fading = Math.max(0, this.fading - dt / 4);
      this.group.traverse((o) => { if (o.isMesh) o.material.opacity = o.material.userData.baseOpacity * this.fading; });
      this.group.position.y = -(1 - this.fading) * 0.25; // sinks into the ground a little
      if (this.fading <= 0) { this.group.visible = false; this.gone = true; }
    }
  }

  update(dt, g) {
    if (this.tauntBy) { this.tauntBy.t -= dt; if (this.tauntBy.t <= 0 || this.tauntBy.s.dead) this.tauntBy = null; }
    const p = this.tauntBy ? this.tauntBy.s : g.player, D = this.D, a = this.actor, cb = g.combat;
    cb.tickStatus(this, dt);
    if (this.dead) { a.animate(dt, 0, false, g.time); this.updateCorpse(dt, g); return; }
    const d = this.pos.distanceTo(p.pos); a.group.visible = d < 32;
    if (this.alwaysWet && !(this.status.wet)) this.status.wet = { t: 99, stacks: 1 };
    if (d > 42 && this.state === 'idle' && !this.knock) return; // far away and calm: skip the AI (big world)
    const sm = cb.speedMul(this); const act = cb.canAct(this);
    this.atkCd -= dt; this.stagger = Math.max(0, (this.stagger || 0) - dt); this.t -= dt;
    if (this.knock) { a.move(this.knock.x * dt * 6, this.knock.z * dt * 6, g.area.colliders); this.knock.multiplyScalar(Math.max(0, 1 - dt * 6)); if (this.knock.length() < 0.05) this.knock = null; }
    // perception (lanterns repel: the dead avoid strong light unless provoked)
    const night = g.weather.grade?.night ?? 1;
    const sight = D.sight * (0.65 + night * 0.35) * (p.sneak ? 0.6 : 1);
    V.subVectors(p.pos, this.pos).normalize(); const facing = Math.sin(a.yaw) * V.x + Math.cos(a.yaw) * V.z;
    const sees = !p.dead && !p.hidden && d < sight && (facing > -0.2 || d < 3);
    if (sees) { this.state = 'chase'; this.last = p.pos.clone(); this.lostT = 0; }
    else if (g.lastNoise && this.pos.distanceTo(g.lastNoise.pos) < g.lastNoise.r && this.state !== 'chase') { this.state = 'investigate'; this.last = g.lastNoise.pos.clone(); }
    let goal = null, speed = 0;
    if (this.state === 'chase') { goal = sees ? p.pos : this.last; speed = this.speed; if (!sees && (this.lostT += dt) > 7) this.state = 'idle'; }
    else if (this.state === 'investigate') { goal = this.last; speed = this.speed * 0.55; if (this.pos.distanceTo(this.last) < 1) this.state = 'idle'; }
    else { if (!this.wander || this.t < 0) { this.t = 3 + Math.random() * 5; this.wander = Math.random() < 0.45 ? null : this.home.clone().add(new THREE.Vector3(Math.random() * 8 - 4, 0, Math.random() * 8 - 4)); } goal = this.wander; speed = D.speed * 0.25; }
    // attack windup
    if (this.windup >= 0) {
      this.windup += dt; speed = 0; a.face(Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z), dt, D.heavy ? 2 : 5);
      if (!this.fired && this.windup > D.wind) {
        this.fired = true;
        if (D.ranged) cb.projectile(this, this.pos.clone(), new THREE.Vector3().subVectors(p.pos, this.pos), { speed: 9, range: 12 }, { base: D.dmg * (this.dmgMul || 1), scale: 'matk', ratio: 0.4, element: 'shadow', status: this.onHitStatus || { id: 'cursed', chance: 0.25, duration: 6 } }, 'enemy');
        else if (d < D.reach + 0.35) g.enemyHits(this, p, { base: D.dmg * (this.dmgMul || 1), scale: 'atk', ratio: 0.3, element: 'neutral', knockback: D.heavy ? 3 : 1, status: this.onHitStatus || (D.heavy ? null : { id: 'bleeding', chance: 0.2, duration: 5 }) });
      }
      if (this.windup > D.wind + 0.45) this.windup = -1;
    } else if (this.state === 'chase' && act && this.stagger <= 0 && this.atkCd <= 0 && d < D.reach && (!D.ranged || sees)) {
      this.windup = 0; this.fired = false; this.atkCd = D.cd * (this.cdMul || 1); a.rig.play(D.ranged ? 'cast' : D.heavy ? 'heavy' : (this.seed % 2 ? 'z_attack' : 'z_lunge'), D.wind + 0.45);
    }
    if (this.stagger > 0 || !act) speed = 0;
    if (D.ranged && this.state === 'chase' && d < 4) { goal = this.pos.clone().sub(V.clone().multiplyScalar(3)); speed = this.speed; } // keep distance
    let mv = 0;
    if (goal && speed > 0) {
      const gx = goal.x - this.pos.x, gz = goal.z - this.pos.z, gd = Math.hypot(gx, gz);
      if (gd > (this.state === 'chase' ? D.reach * 0.75 : 0.3)) {
        let vx = gx / gd, vz = gz / gd;
        for (const o of g.area.enemies) if (o !== this && !o.dead) { const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z, od = Math.hypot(ox, oz); if (od < 0.9 && od > 0.01) { vx += ox / od * 0.8; vz += oz / od * 0.8; } }
        const vm = Math.hypot(vx, vz) || 1; vx /= vm; vz /= vm; const sp = speed * sm;
        a.move(vx * sp * dt, vz * sp * dt, g.area.colliders, !!D.float); mv = sp; a.face(Math.atan2(vx, vz), dt, 6);
      }
    }
    if (D.float) a.root.position.y = 0.35 + Math.sin(g.time * 2 + this.seed) * 0.1;
    if (this.air) { const A = this.air; A.t += dt; const k = Math.min(1, A.t / A.dur); a.root.position.y = (D.float ? 0.35 : 0) + A.h * 4 * k * (1 - k); this.stagger = Math.max(this.stagger, 0.1); if (k >= 1) { this.air = null; if (!D.float) a.root.position.y = 0; } }
    if (a.group.visible) a.animate(dt, mv, false, g.time);
    if ((this.groan = (this.groan ?? 4 + this.seed % 7) - dt) < 0 && d < 14) { this.groan = 6 + Math.random() * 9; g.sfx.groan(0.15 * (1 - d / 14), this.type);
    if (this.stagger <= 0 && this.windup < 0 && a.rig.action === null) {} }
  }
}
const V = new THREE.Vector3();
