// Combat core: damage, elements, statuses + reactions, projectiles, area effects, floating numbers.
import * as THREE from 'three';
import { elemOf } from './vfx.js';

export const STATUS_FX = {
  burning: { dot: 5, color: '#ff7a2a' }, bleeding: { dot: 3, color: '#c83030' }, chilled: { slow: 0.35, color: '#9ad8ff' },
  frozen: { stop: true, color: '#c8f0ff' }, shocked: { stop: true, color: '#d8b8ff' }, stunned: { stop: true, color: '#ffe08a' },
  slowed: { slow: 0.4, color: '#9a9ab8' }, weakened: { dmgOut: 0.7, color: '#8a7a6a' }, blinded: { miss: 0.5, color: '#3a3a3a' },
  blessed: { dmgOut: 1.2, regen: 2, color: '#ffe8a0' }, cursed: { defMul: 0.6, color: '#7a3aaa' }, wet: { color: '#6aa8ff' }, oiled: { color: '#8a7a3a' },
  rooted: { color: '#7a5a3a' }, marked: { color: '#ff4a4a' },
};
const ELEM_COLOR = { fire: '#ff7a2a', frost: '#8ae0ff', storm: '#c8a8ff', holy: '#ffe08a', shadow: '#a86aff', neutral: '#f2ead8' };

// shared projectile geometry (created once) + the comet-tail shader
const PG = { tail: (() => { const g = new THREE.PlaneGeometry(1, 1); g.translate(0, -0.5, 0); g.rotateX(Math.PI / 2); return g; })(), shaft: new THREE.BoxGeometry(0.05, 0.05, 0.7), head: (() => { const g = new THREE.ConeGeometry(0.07, 0.2, 4); g.rotateX(Math.PI / 2); return g; })(), fletch: new THREE.BoxGeometry(0.14, 0.01, 0.16),
  blade: new THREE.ConeGeometry(0.05, 0.38, 4), hilt: new THREE.BoxGeometry(0.05, 0.05, 0.12), disc: new THREE.CircleGeometry(0.24, 12), orb: new THREE.SphereGeometry(0.2, 12, 8), halo: new THREE.SphereGeometry(0.6, 12, 8), stone: new THREE.DodecahedronGeometry(0.14, 0), bolt: new THREE.IcosahedronGeometry(0.15, 0) };
const TAIL_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const TAIL_FS = 'uniform vec3 uC; uniform float uO; varying vec2 vUv; void main(){ float x = abs(vUv.x - 0.5) * 2.0, y = vUv.y; float w = y * y; if (x > w) discard; float c = 1.0 - x / max(w, 1e-3); gl_FragColor = vec4(mix(uC, vec3(1.0), c * c * y) * 1.5, c * y * uO); }';

export class Combat {
  constructor(game) {
    this.g = game; this.projectiles = []; this.zones = []; this.fx = [];
    this.numbers = document.createElement('div'); this.numbers.id = 'dmgnums'; document.getElementById('ui').appendChild(this.numbers);
    this.reactions = game.skillData?.reactions || [];
  }

  // ---------- statuses ----------
  apply(t, id, dur = 4, stacks = 1) {
    if (!t || t.dead || !STATUS_FX[id]) return;
    const s = t.status || (t.status = {});
    // reactions
    if (id === 'burning' && s.oiled) { delete s.oiled; this.burst(t.pos, 2.5, { base: 25, element: 'fire' }, t.team, 'fire'); dur *= 2; this.text(t, 'IGNITE', '#ff9a3a'); }
    if (id === 'burning' && (s.wet || s.frozen || s.chilled)) { delete s.wet; delete s.chilled; this.text(t, 'STEAM', '#d8e0e8'); return; }
    if (id === 'frozen' && s.burning) { delete s.burning; this.text(t, 'THAW', '#c8f0ff'); return; }
    if (id === 'chilled' && s.wet) { id = 'frozen'; dur = Math.min(dur, 2.5); this.text(t, 'FROZEN', '#c8f0ff'); }
    if (id === 'shocked') dur = Math.min(dur, 0.8);
    s[id] = { t: dur, stacks: Math.min(5, (s[id]?.stacks || 0) + stacks) };
  }
  has(t, id) { return !!t.status?.[id]; }
  tickStatus(t, dt) {
    const s = t.status; if (!s) return;
    for (const [id, v] of Object.entries(s)) {
      v.t -= dt; const fx = STATUS_FX[id];
      if (fx?.dot && !t.dead) { v.acc = (v.acc || 0) + dt; if (v.acc >= 1) { v.acc = 0; this.hurt(t, fx.dot * v.stacks, 'neutral', null, true); } }
      if (fx?.regen && t.hp != null) t.hp = Math.min(t.maxhp, t.hp + fx.regen * dt);
      if (v.t <= 0) delete s[id];
    }
  }
  speedMul(t) { const s = t.status || {}; if (s.frozen || s.shocked || s.stunned || s.rooted) return 0; return (s.chilled ? 0.65 : 1) * (s.slowed ? 0.6 : 1); }
  canAct(t) { const s = t.status || {}; return !(s.frozen || s.shocked || s.stunned); }

  // ---------- damage ----------
  // hit: { base, scale:'atk'|'matk'|'both', ratio, element, status:{id,chance,duration}, knockback, crit }
  calc(src, t, hit) {
    const atk = src?.stats?.atk || 0, matk = src?.stats?.matk || 0;
    const sc = hit.scale === 'matk' ? matk : hit.scale === 'both' ? 0.6 * atk + 0.6 * matk : atk;
    let raw = ((hit.base || 0) + sc * (hit.ratio ?? 1)) * (hit.mult ?? 1);
    const mods = src?.stats?.mods || {};
    let add = 0; if (t.type) add += mods['dmg_vs_' + t.type + '_pct'] || 0; if (t.boss) add += mods.dmg_vs_boss_pct || 0;
    if (t.status && Object.keys(t.status).some((k) => k !== 'wet')) add += mods.dmg_vs_statused_pct || 0;
    if (hit.element && hit.element !== 'neutral') add += mods['element_dmg_' + hit.element + '_pct'] || 0;
    if (hit.summon) add += mods.summon_dmg_pct || 0; if (hit.trap) add += mods.trap_dmg_pct || 0;
    if (src?.pos && t.pos && t.actor) { const fx = Math.sin(t.actor.yaw), fz = Math.cos(t.actor.yaw); const dx = src.pos.x - t.pos.x, dz = src.pos.z - t.pos.z, dl = Math.hypot(dx, dz) || 1; if ((dx * fx + dz * fz) / dl < -0.5) add += 25 + (mods.backstab_dmg_pct || 0); }
    if (t.status?.marked) add += 25; if (t.air) add += 30; if (hit.skill) add += mods.skill_dmg_pct || 0;
    raw *= 1 + add / 100;
    if (src?.status?.weakened) raw *= 0.7; if (src?.status?.blessed) raw *= 1.2;
    const magic = hit.scale === 'matk' || (hit.element && hit.element !== 'neutral');
    let def = (hit.scale === 'both' ? ((t.stats?.def || 0) + (t.stats?.mdef || 0)) / 2 : magic ? t.stats?.mdef : t.stats?.def) || 0; if (t.status?.cursed) def *= 0.6;
    def *= 1 - (mods.armor_pierce_pct || 0) / 100;
    let dmg = raw * (100 / (100 + def));
    const el = hit.element || 'neutral';
    dmg *= 1 - Math.min(0.8, t.stats?.resist?.[el] || 0);
    if (t.weak?.[el]) dmg *= t.weak[el];
    if (el === 'storm' && t.status?.wet) dmg *= 1.5;
    if (t.status?.frozen && !magic && raw > 30) { dmg *= 1.8; delete t.status.frozen; this.text(t, 'SHATTER', '#c8f0ff'); }
    if (el === 'holy' && (t.undead || t.status?.cursed)) dmg *= 1.5;
    if (!magic && t.physResist) dmg *= 1 - t.physResist;
    if (el === 'fire' && t.status?.wet) dmg *= 0.75; if (el === 'fire' && t.status?.oiled) dmg *= 1.3;
    if (t.stats?.mods?.dmg_taken_pct) dmg *= 1 + t.stats.mods.dmg_taken_pct / 100;
    if (t.ward > 0) dmg *= 0.7;
    const sure = src?.critUntil > (this.g.time || 0); if (sure) src.critUntil = 0;
    const crit = sure || Math.random() < (src?.stats?.crit || 0.05) + (hit.crit || 0); if (crit) dmg *= 1.5 + (mods.crit_dmg_pct || 0) / 100;
    return { dmg: Math.max(1, Math.round(dmg * (0.92 + Math.random() * 0.16))), crit, el };
  }
  strike(src, t, hit) {
    if (!t || t.dead || t.team === src?.team) return 0;
    if (src?.status?.blinded && Math.random() < 0.5) { this.text(t, 'MISS', '#aaa'); return 0; }
    if (t.iframes > 0) { this.text(t, 'DODGE', '#ddd'); return 0; }
    const { dmg, crit, el } = this.calc(src, t, hit);
    const dealt = this.hurt(t, dmg, el, src, false, crit, hit);
    if (dealt > 0 && src === this.g.player && src.stats?.mods?.lifesteal_pct) src.hp = Math.min(src.stats.maxhp, src.hp + dealt * src.stats.mods.lifesteal_pct / 100);
    const sts = hit.statuses || (hit.status ? [hit.status] : []);
    for (const s of sts) { const ch = s.chance > 1 ? s.chance / 100 : (s.chance ?? 1); if (Math.random() < ch) this.apply(t, s.id, s.duration || 4, s.stacks || 1); }
    if (el === 'storm' && t.status?.wet) this.chain(src, t, hit, dmg);
    if (hit.knockback && t.pos && src?.pos) { const d = new THREE.Vector3().subVectors(t.pos, src.pos).setY(0).normalize(); t.knock = d.multiplyScalar(hit.knockback * (t.heavy ? 0.35 : 1)); }
    return dealt;
  }
  chain(src, from, hit, dmg) {
    if (hit._chained) return;
    const near = this.g.enemiesNear(from.pos, 4, hit.team || 'player').filter((e) => e !== from && e.status?.wet).slice(0, 3); this.apply(from, 'shocked', 3); hit = { ...hit, _chained: true };
    for (const e of near) { this.bolt(from.pos, e.pos, '#c8a8ff'); this.hurt(e, Math.round(dmg * 0.5), 'storm', src); this.apply(e, 'shocked', 0.6); }
  }
  hurt(t, dmg, el, src, dot = false, crit = false, hit = null) {
    if (t.dead) return 0;
    if (t === this.g.player && this.g.admin?.god) { if (!dot) this.text(t, 'GOD', '#8ad8ff', false, true); return 0; }
    if (t.onDamage) dmg = t.onDamage(dmg, el, src, hit);
    if (dmg <= 0) return 0;
    if (!dot && src === this.g.player) this.g.sfx.hit(t.heavy || t.type === 'revenant');
    t.hp -= dmg; this.text(t, (crit ? '!' : '') + dmg, ELEM_COLOR[el] || '#fff', crit, dot);
    if (t.hp <= 0) { t.hp = 0; this.g.onKill(t, src); } else if (!dot && t.onHurt) t.onHurt(dmg, src);
    return dmg;
  }

  // ---------- shapes ----------
  arc(src, origin, yaw, range, angle, hit, team) {
    const out = []; const fx = Math.sin(yaw), fz = Math.cos(yaw), cosA = Math.cos(THREE.MathUtils.degToRad(angle / 2));
    for (const t of this.g.targetsFor(team)) {
      const dx = t.pos.x - origin.x, dz = t.pos.z - origin.z, d = Math.hypot(dx, dz);
      if (d > range + (t.radius || 0.35) || (d > 0.4 && (dx * fx + dz * fz) / d < cosA)) continue;
      if (this.strike(src, t, hit)) out.push(t);
    }
    this.slashFx(origin, yaw, range, angle, hit.element, hit.swingDir || 1);
    return out;
  }
  burst(pos, radius, hit, team, el, src = null) {
    const out = [];
    for (const t of this.g.targetsFor(team)) if (t.pos.distanceTo(pos) < radius + (t.radius || 0.3)) if (this.strike(src, t, { ...hit, element: hit.element || el })) out.push(t);
    this.ring(pos, radius, ELEM_COLOR[hit.element || el] || '#fff');
    return out;
  }
  projectile(src, from, dir, p, hit, team) {
    const color = ELEM_COLOR[hit.element] || (p.arrow ? '#e8e0c8' : '#f2ead8');
    // what flies depends on the weapon in hand: arrow (bow), blade wave (sword/greatsword), spinning knife (dagger), ki orb (fists), bolt (casters)
    const kind = p.arrow ? 'arrow' : p.kind || 'bolt', glow = (c, o = 0.9) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const elem = hit.element && hit.element !== 'neutral', ec = ELEM_COLOR[hit.element];
    // comet tail: two crossed gradient planes behind the head, so even a thin arrow reads as a streak at pixel scale
    const tail = (c, len, w, o = 0.9) => { const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uC: { value: new THREE.Color(c) }, uO: { value: o } }, vertexShader: TAIL_VS, fragmentShader: TAIL_FS });
      const g = new THREE.Group(), a = new THREE.Mesh(PG.tail, mat), b = new THREE.Mesh(PG.tail, mat); b.rotation.z = Math.PI / 2; g.add(a, b); g.scale.set(w, w, len); return g; };
    let m;
    if (kind === 'arrow') { m = new THREE.Group(); const shaft = new THREE.Mesh(PG.shaft, new THREE.MeshStandardMaterial({ color: '#e8d8b0', emissive: elem ? color : '#b8a888', emissiveIntensity: elem ? 2 : 0.6 }));
      const head = new THREE.Mesh(PG.head, new THREE.MeshStandardMaterial({ color: '#dfe6ee', metalness: 0.6, roughness: 0.3, emissive: elem ? color : '#8898a8', emissiveIntensity: elem ? 2.4 : 0.7 })); head.position.z = 0.42;
      const fl = new THREE.Mesh(PG.fletch, new THREE.MeshBasicMaterial({ color: '#f4efe0', side: THREE.DoubleSide })); fl.position.z = -0.3; m.add(shaft, head, fl, tail(elem ? color : '#dfe8f4', elem ? 1.9 : 1.4, elem ? 0.2 : 0.11, elem ? 0.95 : 0.6)); }
    else if (kind === 'wave') { const big = p.heavy ? 1.5 : 1; m = new THREE.Group(); const c = ec || '#bfe6ff';
      const outer = new THREE.Mesh(new THREE.RingGeometry(0.5 * big, 0.82 * big, 24, 1, Math.PI * 0.12, Math.PI * 0.76), glow(c, 0.7)); const core = new THREE.Mesh(new THREE.RingGeometry(0.72 * big, 0.8 * big, 24, 1, Math.PI * 0.18, Math.PI * 0.64), glow('#ffffff', 0.95)); const wake = new THREE.Mesh(new THREE.RingGeometry(0.2 * big, 0.6 * big, 24, 1, Math.PI * 0.25, Math.PI * 0.5), glow(c, 0.22));
      for (const r of [outer, core, wake]) { r.rotation.x = -Math.PI / 2; r.rotation.z = 0; r.position.z = -0.5 * big; m.add(r); } const up = new THREE.Mesh(new THREE.RingGeometry(0.6 * big, 0.8 * big, 20, 1, Math.PI * 0.25, Math.PI * 0.5), glow(c, 0.5)); up.rotation.y = Math.PI / 2; up.rotation.x = Math.PI / 2; up.position.set(0, -0.3 * big, -0.5 * big); m.add(up); m.userData.wave = true; }
    else if (kind === 'knife') { m = new THREE.Group(); const b = new THREE.Mesh(PG.blade, new THREE.MeshStandardMaterial({ color: '#e4e9f0', metalness: 0.8, roughness: 0.3, emissive: elem ? color : '#9aa8b8', emissiveIntensity: elem ? 1.2 : 0.7 })); b.rotation.x = Math.PI / 2; const hilt = new THREE.Mesh(PG.hilt, new THREE.MeshStandardMaterial({ color: '#3a2a1e' })); hilt.position.z = -0.24;
      const disc = new THREE.Mesh(PG.disc, glow(elem ? color : '#cfe0f0', 0.28)); disc.rotation.y = Math.PI / 2; const spin = new THREE.Group(); spin.add(b, hilt, disc); m.add(spin, tail(elem ? color : '#dfe8f4', 1.0, 0.12, 0.6)); m.userData.spin = spin; }
    else if (kind === 'orb') { m = new THREE.Group(); const c = ec || '#ffcf7a'; m.add(new THREE.Mesh(PG.orb, glow('#fff6e0', 1)), new THREE.Mesh(PG.halo, glow(c, 0.5)), tail(c, 1.7, 0.42, 0.9)); m.children[1].scale.setScalar(0.62); m.userData.pulse = true; }
    else if (kind === 'stone') { m = new THREE.Group(); const st = new THREE.Mesh(PG.stone, new THREE.MeshStandardMaterial({ color: '#9a9488', roughness: 1, emissive: '#3a362e', emissiveIntensity: 0.6 })); const spin = new THREE.Group(); spin.add(st); m.add(spin, tail('#e8e0d0', 1.1, 0.16, 0.4)); m.userData.spin = spin; }
    else if (kind === 'lance' || kind === 'spear') { m = new THREE.Group(); const c = ec || '#fff'; const L = kind === 'spear' ? 1.4 : 1.0;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, L, 6), glow('#ffffff', 0.95)); shaft.rotation.x = Math.PI / 2; const tip = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.42, 6), glow(c, 0.95)); tip.rotation.x = Math.PI / 2; tip.position.z = L / 2 + 0.15;
      const aura = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.05, L * 0.9, 8), glow(c, 0.35)); aura.rotation.x = -Math.PI / 2; const halo = new THREE.Mesh(PG.halo, glow(c, 0.3)); halo.scale.set(0.5, 0.5, 0.9); halo.position.z = L / 2;
      const tl = tail(c, kind === 'spear' ? 2.4 : 1.9, 0.34, 0.85); tl.position.z = -L / 2 + 0.2; m.add(shaft, tip, aura, halo, tl); }
    else { m = new THREE.Group(); const core = new THREE.Mesh(PG.bolt, new THREE.MeshBasicMaterial({ color: '#ffffff' })); core.scale.set(0.8, 0.8, 1.7); const halo = new THREE.Mesh(PG.halo, glow(color, 0.5)); halo.scale.set(0.55, 0.55, 0.9); m.add(core, halo, tail(color, 1.5, 0.36, 0.9)); m.userData.pulse = true; }
    m.userData.kind = kind;
    m.position.copy(from); m.position.y = 1.2; this.g.scene.add(m);
    const light = kind !== 'arrow' && kind !== 'knife' ? this.g.fxLight(m.position, color, 6, 4) : null;
    const v = dir.clone().setY(0).normalize().multiplyScalar(p.speed || 16);
    m.rotation.y = Math.atan2(v.x, v.z);
    this.projectiles.push({ m, v, life: (p.range || 14) / (p.speed || 16), hit, team, src, pierce: p.pierce || 0, hits: new Set(), gravity: p.gravity || 0, homing: p.homing || 0, light, aoe: p.aoe, onHit: p.onHit, hitFn: p.hitFn, onEnd: p.onEnd });
    if (p.skip) for (const t of p.skip) this.projectiles[this.projectiles.length - 1].hits.add(t);
    return this.projectiles[this.projectiles.length - 1];
  }
  lob(from, to, dur, color) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.12, 0), new THREE.MeshBasicMaterial({ color })); this.g.scene.add(m);
    const a = from.clone().setY(1.3), b = to.clone().setY(0.1); let t = 0;
    this.fx.push({ m, t: dur, max: dur, step: (dt) => { t += dt / dur; m.position.lerpVectors(a, b, Math.min(1, t)); m.position.y += Math.sin(Math.min(1, t) * Math.PI) * 2.2; } });
  }
  beam(src, yaw, sh, hit, team) {
    const len = sh.length || 8, w = sh.width || 0.8, el = hit?.element || 'storm';
    const m = new THREE.Mesh(new THREE.BoxGeometry(w * 0.5, 0.15, len), new THREE.MeshBasicMaterial({ color: ELEM_COLOR[el], transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.g.scene.add(m); const b = { hits: new Set() }; let acc = sh.tick || 0.3;
    this.fx.push({ m, t: sh.duration || 1, max: sh.duration || 1, pulse: true, step: (dt) => {
      const p = src.pos, dir = new THREE.Vector3(Math.sin(src.actor.yaw), 0, Math.cos(src.actor.yaw));
      m.position.copy(p).addScaledVector(dir, len / 2).setY(1.2); m.rotation.y = src.actor.yaw;
      acc += dt; if (acc < (sh.tick || 0.3) || !hit) return; acc = 0;
      for (const t of this.g.targetsFor(team)) { const rel = t.pos.clone().sub(p); const al = rel.dot(dir); if (al > 0 && al < len && rel.sub(dir.clone().multiplyScalar(al)).length() < w / 2 + 0.35) if (this.strike(src, t, hit)) b.hits.add(t); }
    } });
    return b;
  }
  zone(pos, radius, dur, tick, hit, team, src, color = '#ff9a3a', kind = 'aoe') {
    const ring = this.ring(pos, radius, color, dur);
    this.zones.push({ pos: pos.clone(), radius, t: dur, tick, acc: tick, hit, team, src, ring, kind });
  }

  // ---------- visuals ----------
  // Crescent that sweeps across the swing arc (centred on yaw), then fades. dir alternates per combo hit.
  slashFx(o, yaw, range, angle, el, dir = 1) {
    const SEG = 16, a = THREE.MathUtils.degToRad(angle);
    const g = new THREE.RingGeometry(range * 0.78, range, SEG, 1, -a / 2, a);
    if (dir < 0) { const idx = g.index.array; const tri = []; for (let i = 0; i < idx.length; i += 6) tri.unshift(...idx.slice(i, i + 6)); g.index.array.set(tri); }
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: ELEM_COLOR[el] || '#f6eedc', transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    // Ring's arc is centred on local +X; after laying it flat (rot.x -90deg), local +X turned by z maps to world (cos z, 0, -sin z).
    m.rotation.set(-Math.PI / 2, 0, yaw - Math.PI / 2); m.position.set(o.x, 1.0, o.z); this.g.scene.add(m);
    const total = g.index.count, dur = 0.22; let t = 0; g.setDrawRange(0, 0);
    this.fx.push({ m, t: dur, max: dur, own: true, step: (dt) => { t += dt / dur; g.setDrawRange(0, Math.ceil(Math.min(1, t / 0.55) * total / 6) * 6); m.material.opacity = 0.5 * (t < 0.55 ? 1 : 1 - (t - 0.55) / 0.45); } });
  }
  // Red ground warning that fills up over `dur`, then resolves the hit. shape: circle | ring | cone | line.
  telegraph(o) {
    const g = new THREE.Group(), red = '#ff2a1a', dur = o.dur;
    const mat = (op) => new THREE.MeshBasicMaterial({ color: red, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide });
    let outline, fill, inside;
    const yaw = o.yaw || 0, fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    if (o.shape === 'circle') {
      outline = new THREE.Mesh(new THREE.RingGeometry(o.radius * 0.93, o.radius, 40), mat(0.85)); fill = new THREE.Mesh(new THREE.CircleGeometry(o.radius, 40), mat(0.32));
      inside = (q) => Math.hypot(q.x - g.position.x, q.z - g.position.z) < o.radius + 0.3;
    } else if (o.shape === 'ring') {
      outline = new THREE.Mesh(new THREE.RingGeometry(o.inner, o.radius, 48), mat(0.25)); fill = new THREE.Mesh(new THREE.RingGeometry(o.inner, o.radius, 48), mat(0.35));
      inside = (q) => { const d = Math.hypot(q.x - g.position.x, q.z - g.position.z); return d > o.inner - 0.2 && d < o.radius + 0.3; };
    } else if (o.shape === 'cone') {
      const a = THREE.MathUtils.degToRad(o.arc); const geo = () => new THREE.CircleGeometry(o.radius, 24, -a / 2, a);
      outline = new THREE.Mesh(geo(), mat(0.22)); fill = new THREE.Mesh(geo(), mat(0.45)); outline.rotation.z = fill.rotation.z = yaw - Math.PI / 2;
      inside = (q) => { const dx = q.x - g.position.x, dz = q.z - g.position.z, d = Math.hypot(dx, dz); return d < o.radius + 0.3 && (dx * fwd.x + dz * fwd.z) / (d || 1) > Math.cos(a / 2) - 0.05; };
    } else { // line
      const geo = new THREE.PlaneGeometry(o.width, o.length); geo.translate(0, o.length / 2, 0);
      outline = new THREE.Mesh(geo, mat(0.22)); fill = new THREE.Mesh(geo.clone(), mat(0.45)); outline.rotation.z = fill.rotation.z = yaw + Math.PI;
      inside = (q) => { const dx = q.x - g.position.x, dz = q.z - g.position.z, along = dx * fwd.x + dz * fwd.z, side = Math.abs(dx * fwd.z - dz * fwd.x); return along > -0.5 && along < o.length + 0.5 && side < o.width / 2 + 0.3; };
    }
    for (const m of [outline, fill]) { m.rotation.x = -Math.PI / 2; m.renderOrder = 6; g.add(m); }
    g.position.set(o.pos.x, 0.06, o.pos.z); this.g.scene.add(g);
    let t = 0;
    this.fx.push({ m: g, t: dur + 0.18, max: dur + 0.18, own: true, step: (dt) => {
      t += dt; if (o.follow) g.position.set(o.follow.pos.x, 0.06, o.follow.pos.z);
      const k = Math.min(1, t / dur);
      if (o.shape === 'circle') fill.scale.setScalar(Math.max(0.01, k)); else if (o.shape === 'line') fill.scale.set(1, Math.max(0.01, k), 1); else if (o.shape === 'cone') fill.scale.setScalar(Math.max(0.01, k)); else fill.material.opacity = 0.15 + 0.3 * k;
      outline.material.opacity = (o.shape === 'circle' ? 0.6 : 0.2) + 0.25 * Math.sin(t * 18) * (k > 0.7 ? 1 : 0);
      if (!o.done && t >= dur) { o.done = true; fill.material.opacity = 0.85; fill.material.color.set('#ffd0a0'); o.onHit?.(inside); this.ring(g.position, o.radius || o.width, '#ff6a3a', 0.3); }
    } });
    return g;
  }
  ring(pos, r, color, dur = 0.35) {
    const m = new THREE.Mesh(new THREE.RingGeometry(r * 0.85, r, 24), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.rotation.x = -Math.PI / 2; m.position.set(pos.x, 0.08, pos.z); this.g.scene.add(m); this.fx.push({ m, t: dur, max: dur, pulse: dur > 0.5 }); return m;
  }
  bolt(a, b, color) {
    const pts = []; for (let i = 0; i <= 6; i++) { const t = i / 6; pts.push(new THREE.Vector3(a.x + (b.x - a.x) * t + (i % 6 ? (Math.random() - 0.5) * 0.4 : 0), 1.2 + (i % 6 ? (Math.random() - 0.5) * 0.4 : 0), a.z + (b.z - a.z) * t)); }
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })); this.g.scene.add(l); this.fx.push({ m: l, t: 0.15, max: 0.15 });
  }
  text(t, s, color, big = false, small = false) {
    if (!t.pos) return; const d = document.createElement('div'); d.className = 'dmg' + (big ? ' big' : '') + (small ? ' small' : ''); d.textContent = s; d.style.color = color;
    d._p = t.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 2.0, 0)); d._t = 0; this.numbers.appendChild(d);
  }

  update(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]; p.life -= dt;
      if (p.homing) { const tg = this.g.targetsFor(p.team).sort((a, b) => a.pos.distanceTo(p.m.position) - b.pos.distanceTo(p.m.position))[0]; if (tg && tg.pos.distanceTo(p.m.position) < 8) { const want = new THREE.Vector3().subVectors(tg.pos, p.m.position).setY(0).normalize().multiplyScalar(p.v.length()); p.v.lerp(want, Math.min(1, dt * p.homing * 3)); } }
      p.m.position.addScaledVector(p.v, dt); p.m.rotation.y = Math.atan2(p.v.x, p.v.z); const ud = p.m.userData; if (ud.spin) ud.spin.rotation.x += dt * 28; if (ud.pulse) p.m.scale.setScalar(1 + 0.12 * Math.sin(p.life * 40)); if (ud.wave) p.m.scale.x = Math.min(1.6, p.m.scale.x + dt * 1.5);
      if (p.light) p.light.position.copy(p.m.position);
      const V = this.g.vfx; if (V && p.team === 'player') V.projTrail(p, dt);
      let done = p.life <= 0 || this.g.blocked(p.m.position);
      for (const t of this.g.targetsFor(p.team)) {
        if (p.hits.has(t) || t.pos.distanceTo(p.m.position.clone().setY(t.pos.y)) > (t.radius || 0.4) + 0.25) continue;
        p.hits.add(t); this.strike(p.src, t, p.hitFn ? p.hitFn(t, p) : p.hit); p.onHit?.(t, p); if (V && p.team === 'player') { const thin = ud.kind === 'arrow' || ud.kind === 'knife' || ud.kind === 'stone'; V.projHit(t.pos, ud.kind, p.hit.element, p.v); V.burst(t.pos, p.hit.element || 'neutral', thin ? 0.4 : 0.8, { y: 1.0 }); if (!thin) this.g.sfx.skill('impact', p.hit.element); }
        if (p.aoe) this.burst(p.m.position, p.aoe, { ...p.hit, ratio: (p.hit.ratio ?? 1) * 0.6 }, p.team, p.hit.element, p.src);
        if (p.pierce-- <= 0) { done = true; break; }
      }
      if (done) { if (V && p.team === 'player' && !p.hits.size) V.burst(p.m.position, p.hit.element || 'neutral', 0.3, { y: 0 }); p.onEnd?.(p); this.g.scene.remove(p.m); if (p.light) p.light.userData.free = true; this.projectiles.splice(i, 1); }
    }
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i]; z.t -= dt; z.acc += dt;
      if (z.acc >= z.tick) { z.acc = 0; for (const t of this.g.targetsFor(z.team)) if (t.pos.distanceTo(z.pos) < z.radius) this.strike(z.src, t, z.hit); }
      if (z.t <= 0) this.zones.splice(i, 1);
    }
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i]; f.t -= dt; const k = Math.max(0, f.t / f.max); f.step?.(dt);
      if (f.m.material && !f.own) f.m.material.opacity = f.pulse ? 0.25 + 0.25 * Math.sin(f.t * 10) : k * 0.6;
      if (!f.pulse && !f.step && f.m.scale) f.m.scale.setScalar(1 + (1 - k) * 0.15);
      if (f.t <= 0) { this.g.scene.remove(f.m); f.m.geometry?.dispose(); f.m.traverse?.((c) => c.geometry?.dispose()); this.fx.splice(i, 1); }
    }
    for (const d of [...this.numbers.children]) {
      d._t += dt; d._p.y += dt * 0.9; const s = this.g.px.toScreen(d._p);
      d.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -50%)`; d.style.opacity = String(Math.max(0, 1 - d._t / 0.9));
      if (d._t > 0.9) d.remove();
    }
  }
}
