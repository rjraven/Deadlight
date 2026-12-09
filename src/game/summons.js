// Player summons (wisp, skeleton squire, spirit wolf, totem ward) and traps.
import * as THREE from 'three';
import { Actor } from '../actors/actor.js';
import { Horse } from '../actors/horse.js';

const glow = (c, k = 3) => new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color(c), emissiveIntensity: k });

export class Summon {
  constructor(g, kind, dur) {
    this.g = g; this.kind = kind; this.t = dur; this.team = 'player'; this.atkCd = 1; this.status = {}; this.radius = 0.4;
    const p = g.player, matk = p.stats.matk, hpMul = 1 + (p.stats.mods.summon_hp_pct || 0) / 100;
    const D = { familiar_wisp: { hp: 40 }, skeleton_squire: { hp: 110 }, spirit_wolf: { hp: 70 }, totem_ward: { hp: 80 } }[kind];
    this.maxhp = this.hp = D.hp * hpMul; this.stats = { atk: Math.max(p.stats.atk, matk) * 0.6, matk: matk * 0.5, def: 8, mdef: 8, mods: {}, resist: {} };
    const start = p.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2));
    if (kind === 'familiar_wisp') {
      this.group = new THREE.Group(); const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 1), glow('#ffe8a0', 3)); orb.position.y = 1.8; this.group.add(orb);
      this.light = g.fxLight(start, '#ffe0a0', 5, 6, true); this.fly = true;
    } else if (kind === 'skeleton_squire') {
      this.actor = new Actor(g.bases.male, { kind: 'revenant', tint: { skin: '#d8d0bc', eyes: '#7ad8ff' }, mask: 3, hair: '#d8d0bc' });
      this.actor.dress({ main: { id: 'rusty_sword' }, sub: { id: 'wooden_buckler' } }); this.group = this.actor.group; this.actor.rig.zombie = false;
    } else if (kind === 'spirit_wolf') {
      const h = new Horse('#8ab8ff', '#c8e0ff'); h.group.scale.setScalar(0.45); h.group.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.65; o.material.emissive = new THREE.Color('#4a7aff'); o.material.emissiveIntensity = 0.8; } });
      this.horse = h; this.group = h.group;
    } else {
      this.group = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.4, 0.35), new THREE.MeshStandardMaterial({ color: '#5a4a3a' })); m.position.y = 0.7; this.group.add(m);
      const top = new THREE.Mesh(new THREE.OctahedronGeometry(0.25), glow('#7ad8ff', 2.5)); top.position.y = 1.6; this.group.add(top); this.static = true;
    }
    this.group.position.copy(start); g.scene.add(this.group);
    this.group.traverse((o) => { if (o.isMesh) o.layers.enable(3); });
  }
  get pos() { return this.group.position; }
  remove() { this.g.scene.remove(this.group); if (this.light) this.light.userData.free = true; this.dead = true; }
  update(dt) {
    const g = this.g, p = g.player, cb = g.combat; this.t -= dt; cb.tickStatus(this, dt);
    if (this.t <= 0 || this.hp <= 0) { cb.ring(this.pos, 0.8, '#c8e0ff', 0.4); this.remove(); return; }
    this.atkCd -= dt;
    const foe = g.targetsFor('player').filter((e) => e.pos.distanceTo(p.pos) < 14).sort((a, b) => a.pos.distanceTo(this.pos) - b.pos.distanceTo(this.pos))[0];
    if (this.kind === 'totem_ward') {
      if (this.atkCd <= 0) { this.atkCd = 2; cb.ring(this.pos, 5, '#7ad8ff', 0.5); for (const e of g.targetsFor('player')) if (e.pos.distanceTo(this.pos) < 5) cb.apply(e, 'slowed', 2.5); p.mp = Math.min(p.stats.maxmp, p.mp + 2); }
      return;
    }
    let goal, speed;
    if (this.fly) { goal = p.pos.clone().add(new THREE.Vector3(Math.sin(g.time) * 1.2, 0, Math.cos(g.time) * 1.2)); speed = 6; }
    else if (foe && foe.pos.distanceTo(this.pos) < 12) { goal = foe.pos; speed = this.kind === 'spirit_wolf' ? 6.5 : 2.8; }
    else { goal = p.pos.clone().add(new THREE.Vector3(1.5, 0, 1.5)); speed = this.kind === 'spirit_wolf' ? 6 : 3; }
    const v = goal.clone().sub(this.pos).setY(0); const d = v.length(); let mv = 0;
    const reach = this.kind === 'spirit_wolf' ? 1.3 : 1.4;
    if (d > (foe && !this.fly ? reach * 0.8 : 1.2)) { v.normalize(); const sp = Math.min(speed, d * 3) * cb.speedMul(this); this.pos.addScaledVector(v, sp * dt); mv = sp; if (!this.fly) g.collide(this.pos, 0.35); this.yaw = Math.atan2(v.x, v.z); }
    else if (foe) this.yaw = Math.atan2(foe.pos.x - this.pos.x, foe.pos.z - this.pos.z);
    this.group.rotation.y = this.yaw || 0;
    if (this.light) this.light.position.copy(this.pos).setY(1.8);
    if (foe && this.atkCd <= 0) {
      const fd = foe.pos.distanceTo(this.pos);
      if (this.kind === 'familiar_wisp' && fd < 12) { this.atkCd = 1.2; cb.projectile(this, this.pos.clone(), foe.pos.clone().sub(this.pos), { speed: 14, range: 13, homing: 1 }, { base: 5, scale: 'matk', ratio: 0.5 * 2, element: 'holy', summon: true }, 'player'); }
      else if (this.kind === 'skeleton_squire' && fd < reach + 0.4) { this.atkCd = 1.4; this.actor.rig.play('slash1'); setTimeout(() => cb.arc(this, this.pos, this.yaw, 1.6, 100, { base: 6, scale: 'matk', ratio: 1.0, summon: true }, 'player'), 250); }
      else if (this.kind === 'spirit_wolf' && fd < reach + 0.4) { this.atkCd = 0.8; cb.arc(this, this.pos, this.yaw, 1.5, 90, { base: 7, scale: 'atk', ratio: 1.0, summon: true, statuses: [{ id: 'bleeding', chance: 0.3, duration: 4 }] }, 'player'); }
    }
    if (this.kind === 'skeleton_squire' && (this.taunt = (this.taunt ?? 0) - dt) <= 0) { this.taunt = 6; for (const e of g.targetsFor('player')) if (e.pos.distanceTo(this.pos) < 5) e.tauntBy = { s: this, t: 4 }; }
    if (this.actor) this.actor.animate(dt, mv, false, g.time); else if (this.horse) this.horse.update(dt, mv); else this.group.children[0].position.y = 1.8 + Math.sin(g.time * 3) * 0.12;
  }
}

export class Trap {
  constructor(g, pos, sh, hit, statuses) {
    this.g = g; this.pos = pos.clone(); this.sh = sh; this.hit = hit ? { ...hit, trap: true } : null; this.statuses = statuses || []; this.arm = sh.arm_time || 0.8; this.t = sh.duration || 30;
    this.m = new THREE.Mesh(new THREE.RingGeometry(0.2, (sh.radius || 1.2) * 0.5, 8), new THREE.MeshBasicMaterial({ color: '#c8a84a', side: THREE.DoubleSide, transparent: true, opacity: 0.8 }));
    this.m.rotation.x = -Math.PI / 2; this.m.position.copy(this.pos).setY(0.07); g.scene.add(this.m);
  }
  update(dt) {
    this.t -= dt; this.arm -= dt; if (this.t <= 0) return this.remove();
    if (this.arm > 0) return;
    const e = this.g.targetsFor('player').find((e) => e.pos.distanceTo(this.pos) < (this.sh.radius || 1.2));
    if (e) { const cb = this.g.combat; if (this.hit) cb.burst(this.pos, this.sh.radius || 1.2, { ...this.hit, statuses: this.statuses }, 'player', this.hit.element, this.g.player); else for (const s of this.statuses) cb.apply(e, s.id, s.duration); this.g.sfx.hit(); this.remove(); }
  }
  remove() { this.g.scene.remove(this.m); this.dead = true; }
}
