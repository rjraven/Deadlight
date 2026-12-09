// Mini-boss: The Barrow Warden. Readable attack patterns, each announced by a red ground telegraph that fills up
// before the hit lands (dash through or step out). Phase 2 under 50% HP: faster wind-ups, extra shockwave, summons.
import * as THREE from 'three';
import { Undead, UNDEAD } from './undead.js';
import * as RIG from './rig.js';

UNDEAD.warden = { ...UNDEAD.revenant, hp: 1100, atk: 22, def: 26, mdef: 12, speed: 1.7, sight: 14, reach: 2.4, xp: 400, scale: 1.4, dmg: 16, eyes: '#ff3030', skin: '#5a5660', loot: 'revenant', heavy: true };

const MOVES = RIG.BOSS_MOVES || {};
const anim = (k, fb) => (MOVES[k]?.anim && RIG.Rig.DURATIONS[MOVES[k].anim] ? MOVES[k].anim : fb);

export class Boss extends Undead {
  constructor(base, seed, opts) {
    super(base, 'revenant', seed, { ...opts, hp: UNDEAD.warden.hp, outfit: ['warden_bascinet', 'rusted_cuirass', 'warden_gloves', 'rusted_greaves', 'warden_cloak', 'headsmans_blade'] });
    this.D = UNDEAD.warden; this.boss = true; this.name = 'The Barrow Warden'; this.maxhp = this.hp = this.D.hp;
    this.stats = { atk: this.D.atk, matk: 0, def: this.D.def, mdef: this.D.mdef, crit: 0.05, resist: {} };
    this.actor.group.scale.setScalar(this.D.scale); this.radius = 0.6; this.speed = this.D.speed;
    this.aggro = false; this.move = null; this.moveCd = 1.5; this.phase = 1; this.poise = 120; this.summoned = false;
  }

  onHurt(dmg) { this.aggro = true; this.poise -= dmg; if (this.poise <= 0 && !this.move) { this.poise = 160; this.actor.rig.play('stagger'); this.stagger = 0.9; } }

  // pick the next attack from range + cooldowns
  choose(d) {
    const opts = [];
    if (d < 3.2) opts.push('combo', 'sweep');
    if (d < 6) opts.push('slam');
    if (d > 4.5 && d < 13) opts.push('charge', 'charge');
    if (d < 4.5) opts.push('sweep');
    return opts.length ? opts[Math.floor(Math.random() * opts.length)] : null;
  }

  start(kind, g) {
    const p = g.player, cb = g.combat, a = this.actor, fast = this.phase === 2 ? 0.75 : 1, yaw = Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
    a.yaw = yaw; a.group.rotation.y = yaw; const hit = (mult = 1, kb = 3) => ({ base: this.D.dmg * mult, scale: 'atk', ratio: 0.35, element: 'neutral', knockback: kb });
    const strike = (h, at, r) => (inside) => { if (inside(p.pos)) g.enemyHits(this, p, h); g.shake = Math.max(g.shake || 0, 0.5);
      const c = at || this.pos; g.sfx.play('boss_slam', 0.8, 1, 0) || g.sfx.skill('slam'); if (g.vfx) { g.vfx.shockwave(c, r || 3, 'fire', 0.45); g.vfx.decal(c, (r || 3) * 0.8, 'fire'); g.vfx.burst(c, 'fire', 1.2, { up: 0.8, radius: (r || 3) * 0.4 }); } };
    if (kind !== 'roar') g.sfx.play('boss_warn', 0.75);
    this.move = { kind, t: 0 };
    if (kind === 'slam') {
      const at = p.pos.clone(), w = 1.15 * fast; a.rig.play(anim('slam', 'heavy'), w + 0.5, { force: true });
      cb.telegraph({ shape: 'circle', pos: at, radius: 3.2, dur: w, onHit: strike(hit(1.4, 4), at, 3.2) });
      if (this.phase === 2) cb.telegraph({ shape: 'ring', pos: at, radius: 6, inner: 3.6, dur: w + 0.5, onHit: strike(hit(0.7, 2), at, 6) });
      this.move.len = w + 0.9;
    } else if (kind === 'sweep') {
      const w = 0.95 * fast; a.rig.play(anim('sweep', 'spin'), w + 0.5, { force: true });
      cb.telegraph({ shape: 'circle', pos: this.pos.clone(), follow: this, radius: 4.2, dur: w, onHit: strike(hit(1.1, 5), null, 4.2) });
      this.move.len = w + 0.8;
    } else if (kind === 'combo') {
      const steps = 3, gap = 0.62 * fast; a.rig.play(anim('combo', 'heavy'), gap * steps + 0.5, { force: true });
      for (let k = 0; k < steps; k++) setTimeout(() => {
        if (this.dead) return; const y = Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z); a.yaw = y; a.group.rotation.y = y;
        cb.telegraph({ shape: 'cone', pos: this.pos.clone(), yaw: y, radius: 3.4, arc: k === 2 ? 160 : 110, dur: 0.5 * fast, onHit: strike(hit(k === 2 ? 1.3 : 0.8, k === 2 ? 4 : 1.5)) });
      }, k * gap * 1000);
      this.move.len = gap * steps + 0.7;
    } else if (kind === 'charge') {
      const w = 0.85 * fast, dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), len = 11;
      a.rig.play(anim('charge', 'z_lunge'), w + 0.8, { force: true });
      cb.telegraph({ shape: 'line', pos: this.pos.clone(), yaw, length: len, width: 1.8, dur: w, onHit: () => { this.move.rush = { dir, left: len, hitDone: false }; } });
      this.move.len = w + 1.4;
    } else if (kind === 'roar') {
      a.rig.play(anim('roar', 'parry'), 1.2, { force: true }); this.move.len = 1.3; g.sfx.groan(0.9, 'revenant'); g.hud.banner(this.phase === 2 ? 'THE WARDEN RAGES' : this.name.toUpperCase());
      if (this.phase === 2 && !this.summoned) { this.summoned = true; g.spawnAdds?.(this.pos, 2); }
    }
  }

  update(dt, g) {
    if (this.dead) return super.update(dt, g);
    const p = g.player, a = this.actor, cb = g.combat, d = this.pos.distanceTo(p.pos);
    cb.tickStatus(this, dt); a.group.visible = d < 40;
    if (!this.aggro && d < this.D.sight && !p.dead) { this.aggro = true; this.start('roar', g); }
    if (this.phase === 1 && this.hp < this.maxhp * 0.5) { this.phase = 2; this.move = null; this.start('roar', g); }
    this.stagger = Math.max(0, (this.stagger || 0) - dt);
    let mv = 0;
    if (this.move) {
      const m = this.move; m.t += dt;
      if (m.rush) { // charging along the telegraphed line
        const step = Math.min(m.rush.left, 13 * dt); a.move(m.rush.dir.x * step, m.rush.dir.z * step, g.area.colliders); m.rush.left -= step; mv = 13;
        if (!m.rush.hitDone && this.pos.distanceTo(p.pos) < 1.4) { m.rush.hitDone = true; g.enemyHits(this, p, { base: this.D.dmg * 1.2, scale: 'atk', ratio: 0.35, element: 'neutral', knockback: 6 }); }
        if (m.rush.left <= 0) m.rush = null;
      }
      if (m.t > m.len && !m.rush) { this.move = null; this.moveCd = (this.phase === 2 ? 0.5 : 1.1) + Math.random() * 0.6; }
    } else if (this.aggro && !p.dead && this.stagger <= 0 && cb.canAct(this)) {
      this.moveCd -= dt; a.face(Math.atan2(p.pos.x - this.pos.x, p.pos.z - this.pos.z), dt, 2.5);
      const k = this.moveCd <= 0 ? this.choose(d) : null;
      if (k) this.start(k, g);
      else if (d > 2.6) { const sp = this.speed * cb.speedMul(this) * (this.phase === 2 ? 1.25 : 1); a.move((p.pos.x - this.pos.x) / d * sp * dt, (p.pos.z - this.pos.z) / d * sp * dt, g.area.colliders); mv = sp; }
      if (d > 30) { this.aggro = false; this.hp = Math.min(this.maxhp, this.hp + this.maxhp * 0.5); } // reset if the player runs off
    }
    if (a.group.visible) a.animate(dt, mv, false, g.time);
  }
}
