// Skill mechanics: every attack skill has its own rule (skills.json "mech"), not just a different colour.
// runMech returns: an array of hit targets, null (no damage), 'async' (the mech resolves the chain itself)
// or undefined (also run the skill's default shape, e.g. a buff that gets an extra effect).
import * as THREE from 'three';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const fwdOf = (yaw) => V(Math.sin(yaw), 0, Math.cos(yaw));
const mul = (hit, k, extra) => (hit ? { ...hit, mult: (hit.mult ?? 1) * k, ...extra } : hit);
const flat = (v) => v.clone().setY(0);
const FX = new THREE.Vector3(), FX2 = new THREE.Vector3(); // scratch for effect positions

// mechs that move the player themselves (the animation's own lunge is skipped)
export const MOVES = new Set(['tackle', 'passthrough', 'bulldoze', 'blink_decoy', 'meteor_leap', 'shadow_step']);
// mechs whose damage builds while the key is held
export const CHARGED = new Set(['charged']);

export function runMech(S, ctx, yaw, aim) {
  const f = MECH[ctx.d.mech]; if (!f) return undefined;
  const g = S.g, p = g.player, d = ctx.d, sh = d.shape, hit = S.hitFor(ctx), rm = 1 + (p.stats.mods.range_pct || 0) / 100;
  const k = {
    S, g, p, d, sh, ctx, hit, yaw, aim, rm, cb: g.combat, vfx: g.vfx, sfx: g.sfx, el: S.fxEl(d, hit), fwd: fwdOf(yaw), pos: p.pos.clone(),
    foes: () => g.targetsFor('player').filter((e) => !e.dead),
    after: (t, fn) => S.pending.push({ t, run: fn }),
    every: (n, gap, fn, t0 = 0) => { for (let i = 0; i < n; i++) S.pending.push({ t: t0 + i * gap, run: () => fn(i) }); },
    strike: (e, h = hit) => { if (!h || e.dead) return 0; const n = g.combat.strike(p, e, h); if (n > 0 && (h.mult ?? 1) >= 0.25) g.vfx?.impact(FX.set(e.pos.x, (e.pos.y || 0) + 1, e.pos.z), h.element && h.element !== 'neutral' ? h.element : k.el, (h.mult ?? 1) < 0.5 ? 0.6 : 1); return n; },
    shake: (v) => { g.shake = Math.max(g.shake || 0, v); }, up: (v, y = 1) => FX2.set(v.x, y, v.z),
    inArc: (e, o, y, r, ang) => { const v = flat(e.pos.clone().sub(o)); const dist = v.length(); if (dist > r + (e.radius || 0.4)) return false; if (dist < 0.6) return true; let da = Math.atan2(v.x, v.z) - y; da = Math.atan2(Math.sin(da), Math.cos(da)); return Math.abs(da) <= THREE.MathUtils.degToRad(ang) / 2; },
    inLine: (e, o, dir, len, w) => { const rel = flat(e.pos.clone().sub(o)); const along = rel.dot(dir); if (along < -0.4 || along > len + 0.4) return -1; return rel.sub(dir.clone().multiplyScalar(along)).length() < w / 2 + (e.radius || 0.4) ? along : -1; },
    knock: (e, dir, dist) => { e.knock = flat(dir).normalize().multiplyScalar(dist * (e.heavy ? 0.4 : 1)); },
    launch: (e, h = 1.6, dur = 1.0) => { if (e.heavy || e.boss) { e.stagger = Math.max(e.stagger || 0, 0.4); return; } e.air = { t: 0, dur, h }; e.stagger = Math.max(e.stagger || 0, dur); },
    // move the player toward a point, stopping before walls; returns where they end up
    reach: (to) => { const from = p.pos.clone(), dir = flat(to.clone().sub(from)); const L = dir.length(); dir.normalize(); let ok = 0; for (let s = 0.25; s <= L; s += 0.25) { if (g.blocked(from.clone().addScaledVector(dir, s))) break; ok = s; } return from.addScaledVector(dir, ok).setY(0); },
    text: (t, s, c) => g.combat.text(t, s, c),
  };
  return f(k);
}

// on a successful counter (called from main.js): blade sweeps around, guard reflects, martial slips behind
export function onCounter(g, c, enemy) {
  const m = c.ctx?.d?.mech, p = g.player, cb = g.combat;
  if (m === 'riposte_sweep') { for (const e of g.targetsFor('player')) if (!e.dead && e !== enemy && e.pos.distanceTo(p.pos) < 3) cb.strike(p, e, { ...c.hit, mult: (c.hit.mult ?? 1) * 0.8 }); g.vfx?.slash(p.pos, p.actor.yaw, 2.8, 340, 'steel', 1, 0.4); }
  if (m === 'reflect' && c.hit) { cb.strike(p, enemy, { ...c.hit, mult: (c.hit.mult ?? 1) * 2 }); cb.apply(enemy, 'stunned', 1.5); cb.text(enemy, 'REFLECT', '#ffe08a'); g.vfx?.shockwave(enemy.pos, 1.8, 'holy', 0.35); }
  if (m === 'slip_behind') { const fy = enemy.actor.yaw; const to = enemy.pos.clone().sub(V(Math.sin(fy), 0, Math.cos(fy)).multiplyScalar(1.1)); if (!g.blocked(to)) { g.vfx?.afterimage(p.actor, 'neutral', 3); p.pos.x = to.x; p.pos.z = to.z; } p.actor.yaw = Math.atan2(enemy.pos.x - p.pos.x, enemy.pos.z - p.pos.z); p.actor.group.rotation.y = p.actor.yaw; p.critUntil = g.time + 2; cb.text(p, 'CRIT READY', '#ffcf6a'); }
}

const MECH = {
  // ---------------- wanderer ----------------
  bandage(k) { const { p, sh, S, d, g } = k; const total = sh.amount * S.scale(d, 'heal_amount_k') * (1 + (p.stats.mods.heal_power_pct || 0) / 100) * 1.5 + 0.25 * p.stats.matk; let last = p.hp, on = true;
    k.every(6, 0.5, () => { if (!on || p.dead) return; if (p.hp < last - 0.5) { on = false; k.text(p, 'INTERRUPTED', '#aaa'); return; } const a = total / 6; p.hp = Math.min(p.stats.maxhp, p.hp + a); last = p.hp; k.text(p, '+' + Math.round(a), '#7aff9a'); g.vfx?.emit(p.pos, { count: 10, color: '#7aff9a', core: '#e8ffe8', speed: 0.3, up: 1, rise: 1.6, radius: 0.5, life: 0.7, size: 4, grav: 0, y: 0.6 }); }, 0.3);
    g.sfx.skill('heal', 'nature'); g.vfx?.glyph(p.pos, 1.1, 'nature', 3); g.vfx?.helix(p.pos, 'nature', 0.6, 1.8, 0.9, '#7aff9a'); return null; },
  tackle(k) { const { p, fwd, pos, sh } = k; const dist = sh.distance || 4; let best = null, at = dist;
    for (const e of k.foes()) { const a = k.inLine(e, pos, fwd, dist, sh.hit_width || 1.2); if (a >= 0 && a < at) { at = a; best = e; } }
    const stop = best ? Math.max(0.2, at - 0.8) : dist; p.lunge = { v: fwd.clone().multiplyScalar(stop / 0.18), t: 0.18 }; p.iframes = Math.max(p.iframes, 0.25); k.vfx?.afterimage(p.actor, 'neutral', 4, 0.04); k.vfx?.dust(pos, 0.3, 7, fwd.clone().negate()); k.vfx?.streak(pos, fwd, stop + 0.6, 'neutral', 0.7, 0.3, 0.2); k.sfx.skill('dash', k.el);
    if (!best) return []; k.after(0.18, () => { k.strike(best); k.launch(best, 0.6, 0.8); k.knock(best, fwd, 3); k.vfx?.burst(best.pos.clone().setY(1), 'neutral', 1.2); k.vfx?.shockwave(best.pos, 1.8, 'neutral', 0.3); k.vfx?.dust(best.pos, 0.5, 7, fwd); k.vfx?.flash(k.up(best.pos), 'neutral', 2.2, 0.16); k.g.shake = Math.max(k.g.shake || 0, 0.5); k.g.hitStop(0.07); k.sfx.skill('impact', 'neutral', true); }); return [best]; },
  ricochet(k) { const { S, ctx, cb, p, pos, fwd, sh, hit } = k; let landed = false, hops = 0; const hitSet = new Set();
    const fire = (from, dir, h, range) => cb.projectile(p, from, dir, { speed: sh.speed || 22, range, kind: 'stone', skip: [...hitSet], onHit: (t) => { hitSet.add(t); if (!landed) { landed = true; S.resolve(ctx, [t]); }
      if (hops++ < 2) { const nx = k.foes().filter((e) => !hitSet.has(e) && e.pos.distanceTo(t.pos) < 6).sort((a, b) => a.pos.distanceTo(t.pos) - b.pos.distanceTo(t.pos))[0]; if (nx) { k.sfx.play('hit_metal', 0.3, 1.6); k.vfx?.flash(k.up(t.pos, 1.1), 'steel', 1.3, 0.12); fire(t.pos.clone(), flat(nx.pos.clone().sub(t.pos)).normalize(), mul(h, 0.8, { statuses: [] }), 7); } } } }, h, 'player');
    fire(pos, fwd, hit, (sh.range || 16) * k.rm); k.vfx?.streak(pos.clone().addScaledVector(fwd, 0.4), fwd, 1.6, 'neutral', 0.2, 0.14, 1.2); k.vfx?.dust(pos, 0.2, 3, fwd.clone().negate()); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); k.sfx.skill('whoosh', 'neutral'); return 'async'; },

  // ---------------- blade ----------------
  sweetspot(k) { const { pos, yaw, sh, rm } = k; const R = sh.range * rm, hits = []; let tips = 0;
    for (const e of k.foes()) if (k.inArc(e, pos, yaw, R, sh.angle)) { const tip = e.pos.distanceTo(pos) > R * 0.62; if (k.strike(e, tip ? mul(k.hit, 1.6, { statuses: [...(k.hit.statuses || []), { id: 'bleeding', duration: 4, chance: 1 }] }) : k.hit)) { hits.push(e); if (tip) { k.text(e, 'SWEET SPOT', '#ffd86a'); k.vfx?.burst(e.pos.clone().setY(1), 'steel', 1.1); k.vfx?.flash(k.up(e.pos), 'holy', 2.4, 0.18); tips++; } } }
    if (tips) { k.vfx?.slash(pos, yaw, R * 1.14, sh.angle * 0.92, 'holy', 1, 0.34, 0.95); k.shake(0.4); k.g.hitStop(0.07); }
    k.S.skillFx(k.ctx, 'melee', pos, { hit: k.hit, yaw, hits: hits.length, range: R, angle: sh.angle }); return hits; },
  passthrough(k) { const { p, pos, fwd, sh, rm } = k; const L = sh.range * rm; const hits = []; let far = 0;
    for (const e of k.foes()) { const a = k.inLine(e, pos, fwd, L, sh.width || 1); if (a >= 0) { far = Math.max(far, a); if (k.strike(e)) hits.push(e); } }
    const end = k.reach(pos.clone().addScaledVector(fwd, Math.max(L, far + 1.3))); const dist = end.distanceTo(pos); p.lunge = { v: fwd.clone().multiplyScalar(dist / 0.16), t: 0.16 }; p.iframes = Math.max(p.iframes, 0.3);
    k.vfx?.afterimage(p.actor, k.el, 4); k.vfx?.streak(pos, fwd, dist, k.el, 0.6, 0.3); k.vfx?.dust(pos, 0.3, 6, fwd.clone().negate()); k.vfx?.streak(pos, fwd, dist, k.el, 1.1, 0.4, 0.2); hits.forEach((e, i) => k.after(0.06 + i * 0.03, () => { k.vfx?.slash(e.pos, k.yaw + 0.9, 1.4, 130, k.el, 1, 0.26, 1.05, 0.7); k.vfx?.slash(e.pos, k.yaw - 0.9, 1.4, 130, k.el, -1, 0.26, 1.05, -0.7); })); k.after(0.17, () => { k.vfx?.flash(k.up(p.pos, 1.1), k.el, 1.6, 0.14); k.vfx?.dust(p.pos, 0.4, 5, fwd); }); k.S.skillFx(k.ctx, 'thrust', pos, { hit: k.hit, yaw: k.yaw, range: dist, hits: hits.length }); return hits; },
  vortex(k) { const { p, sh, g } = k; const R = sh.radius || 2.8, all = new Set();
    k.every(5, 0.24, (i) => { if (p.dead) return; for (const e of k.foes()) { const dv = flat(p.pos.clone().sub(e.pos)); const dist = dv.length(); if (dist < R + 1.8) { if (dist > 0.9) k.knock(e, dv, 0.55); if (dist < R + 0.4 && k.strike(e, mul(k.hit, 0.32))) all.add(e); } }
      k.vfx?.slash(p.pos, p.actor.yaw + i * 2.1, R, 300, k.el, 1, 0.24, 0.8); k.vfx?.slash(p.pos, p.actor.yaw + i * 2.1 + 1.6, R * 0.7, 260, k.el, 1, 0.22, 1.2); k.vfx?.puff(p.pos, { count: 5, color: '#a89070', speed: -2.6, up: 0.1, radius: R + 0.8, rim: true, life: 0.5, size: 11, opacity: 0.35, y: 0.15 }); k.vfx?.emit(p.pos, { count: 8, color: '#9fd8ff', core: '#ffffff', speed: -4, up: 0.1, radius: R + 1, rim: true, life: 0.3, size: 4, grav: 0, drag: 0, y: 0.7 }); if (i === 4) { k.vfx?.shockwave(p.pos, R + 0.6, k.el, 0.4); k.vfx?.flash(k.up(p.pos, 0.9), k.el, R * 1.2, 0.16); k.vfx?.decal(p.pos, R * 0.8, k.el, 2); k.shake(0.5); } k.sfx.skill('whoosh', k.el, i === 4); if (i === 4) k.S.resolve(k.ctx, [...all]); });
    g.vfx?.shockwave(p.pos, R, k.el, 0.4); return 'async'; },
  launch(k) { const { pos, yaw, sh, rm } = k; const hits = []; for (const e of k.foes()) if (k.inArc(e, pos, yaw, sh.range * rm, sh.angle) && k.strike(e)) { hits.push(e); k.launch(e, 1.8, 1.1); k.vfx?.column(e.pos, k.el, 3, 0.35, 0.3); k.vfx?.shockwave(e.pos, 1.3, k.el, 0.3, 0.2); k.vfx?.dust(e.pos, 0.4, 5); k.vfx?.emit(e.pos, { count: 10, color: '#9fd8ff', core: '#ffffff', speed: 0.6, up: 1, rise: 5, life: 0.4, size: 4, grav: 4, y: 0.3 }); }
    k.S.skillFx(k.ctx, 'melee', pos, { hit: k.hit, yaw, hits: hits.length, range: sh.range * rm, angle: sh.angle, big: true }); return hits; },
  execute(k) { const { pos, yaw, sh, rm, S, ctx, cb, p } = k; const hits = []; let kill = false;
    for (const e of k.foes()) { if (!k.inArc(e, pos, yaw, sh.range * rm, sh.angle)) continue; const frac = e.hp / (e.maxhp || e.hp || 1);
      if (frac < 0.15 && !e.boss) { cb.hurt(e, Math.ceil(e.hp) + 1, 'neutral', p); k.text(e, 'EXECUTED', '#ff4a4a'); hits.push(e); kill = true; k.vfx?.burst(e.pos.clone().setY(1), 'fire', 1.6); k.vfx?.flash(k.up(e.pos), 'fire', 3.2, 0.22); k.vfx?.column(e.pos, 'fire', 4, 0.4, 0.35); k.vfx?.decal(e.pos, 1.3, 'fire', 3); k.vfx?.slash(e.pos, yaw, 1.8, 170, 'fire', 1, 0.3, 1.1, 1.1); k.g.hitStop(0.12); continue; }
      if (k.strike(e, frac < 0.5 ? mul(k.hit, 2) : k.hit)) { hits.push(e); if (e.dead) kill = true; } }
    if (kill) { S.cds[S.cdKey(k.d)] = 0; k.text(p, 'RESET', '#ffd86a'); }
    k.S.skillFx(ctx, 'melee', pos, { hit: k.hit, yaw, hits: hits.length, range: sh.range * rm, angle: sh.angle, big: true }); k.g.shake = Math.max(k.g.shake || 0, 0.7); return hits; },

  // ---------------- guard ----------------
  slam_back(k) { const { pos, fwd, sh, rm, cb, g } = k; let t = null, at = 99; for (const e of k.foes()) { const a = k.inLine(e, pos, fwd, sh.range * rm + 0.4, sh.width || 1.2); if (a >= 0 && a < at) { at = a; t = e; } }
    k.S.skillFx(k.ctx, 'thrust', pos, { hit: k.hit, yaw: k.yaw, range: sh.range, hits: t ? 1 : 0 }); if (!t) return [];
    k.strike(t); k.knock(t, fwd, 4); k.every(7, 0.05, (i) => { if (t.dead || t._slammed) return; const ahead = t.pos.clone().addScaledVector(fwd, 0.7); const other = k.foes().find((e) => e !== t && e.pos.distanceTo(t.pos) < 1.1);
      if (other || g.blocked(ahead)) { t._slammed = true; t.knock = null; cb.apply(t, 'stunned', 2); k.strike(t, mul(k.hit, 0.6, { statuses: [] })); if (other) { cb.apply(other, 'stunned', 2); k.strike(other, mul(k.hit, 0.6, { statuses: [] })); } k.text(t, 'CRASH', '#ffd86a'); k.vfx?.shockwave(t.pos, 1.6, 'neutral', 0.3); k.vfx?.decal(t.pos, 1.2, 'neutral', 2.5); k.vfx?.dust(t.pos, 0.5, 8); k.vfx?.flash(k.up(t.pos), 'holy', 2.4, 0.18); g.shake = Math.max(g.shake || 0, 0.6); g.hitStop(0.08); k.sfx.skill('slam', 'neutral'); }
      if (i === 6) t._slammed = false; }, 0.05); return [t]; },
  taunt_pull(k) { const { p } = k; for (const e of k.foes()) { const dv = flat(p.pos.clone().sub(e.pos)); if (dv.length() < 7) { if (dv.length() > 1.5) k.knock(e, dv, Math.min(3, dv.length() - 1.2)); e.tauntBy = { s: p, t: 5 }; e.state = 'chase'; k.vfx?.streak(e.pos, dv.clone().normalize(), dv.length(), 'holy', 0.15, 0.3); } }
    k.vfx?.shockwave(p.pos, 7, 'holy', 0.5); k.sfx.skill('counter', 'holy'); k.vfx?.glyph(p.pos, 2.4, 'holy', 0.9); k.vfx?.flash(k.up(p.pos, 1.3), 'holy', 2.6, 0.2); k.vfx?.after(0.12, () => k.vfx.shockwave(p.pos, 4.5, 'holy', 0.4, 0.2)); k.vfx?.dust(p.pos, 0.8, 8); k.shake(0.35); return undefined; },
  bulldoze(k) { const { p, pos, fwd, sh, cb } = k; const dist = sh.distance || 6; const carried = [];
    for (const e of k.foes()) { const a = k.inLine(e, pos, fwd, dist, (sh.hit_width || 1.6) + 0.4); if (a >= 0) { carried.push(e); k.knock(e, fwd, Math.max(1, dist - a + 0.9)); } }
    p.lunge = { v: fwd.clone().multiplyScalar(dist / 0.3), t: 0.3 }; p.iframes = Math.max(p.iframes, 0.35); k.vfx?.afterimage(p.actor, 'holy', 6, 0.05); k.vfx?.streak(pos, fwd, dist + 0.6, 'holy', 1.2, 0.45, 0.2); k.every(6, 0.05, () => { k.vfx?.dust(p.pos, 0.4, 3, fwd.clone().negate()); k.vfx?.emit(p.pos, { count: 4, color: '#ffd24a', core: '#fff6c8', speed: 1.5, up: 0.5, life: 0.35, size: 5, grav: 2, y: 0.9 }); }); k.sfx.skill('dash', 'holy');
    k.after(0.32, () => { for (const e of carried) { k.strike(e); cb.apply(e, 'stunned', 1.6); } k.vfx?.shockwave(p.pos.clone().addScaledVector(fwd, 0.8), 2.6, 'holy', 0.4); { const q = p.pos.clone().addScaledVector(fwd, 0.8); k.vfx?.decal(q, 1.8, 'neutral', 3); k.vfx?.burst(q, 'holy', 1.4, { dir: fwd, spread: 0.9 }); k.vfx?.dust(q, 0.8, 9, fwd); k.vfx?.flash(k.up(q), 'holy', 3, 0.18); k.g.flashLight(q, '#ffd24a', 8, 7); } k.g.shake = Math.max(k.g.shake || 0, 0.7); if (carried.length) { k.g.hitStop(0.08); k.sfx.skill('slam', 'neutral'); } k.S.resolve(k.ctx, carried); }); return 'async'; },
  aegis_dome(k) { const { p, sh, cb } = k; const at = p.pos.clone(), R = sh.radius || 5, dur = sh.duration || 6; k.vfx?.glyph(at, R, 'holy', dur); k.vfx?.column(at, 'holy', 5, R * 0.9, 0.6); k.vfx?.shockwave(at, R, 'holy', 0.5); k.vfx?.linger(at, R * 0.9, 'holy', dur); k.vfx?.flash(k.up(at, 1.4), 'holy', 3, 0.25, 0.4);
    k.every(Math.round(dur / 0.5), 0.5, (i) => { if (i % 2 === 0) k.vfx?.shockwave(at, R, 'holy', 0.7, 0.12); for (const e of k.foes()) if (e.pos.distanceTo(at) < R) cb.apply(e, 'slowed', 0.7); }); return undefined; },

  // ---------------- shot ----------------
  charged(k) { const { S, ctx, cb, p, pos, fwd, sh, hit } = k; const c = Math.min(1, (ctx.held || 0) / 1.2), full = c >= 0.98; let landed = false;
    cb.projectile(p, pos, fwd, { speed: (sh.speed || 34) * (1 + c * 0.5), range: (sh.range || 26) * k.rm, pierce: full ? 4 : 0, arrow: true, onHit: () => { if (!landed) { landed = true; S.resolve(ctx, [1]); } } }, mul(hit, 1 + 1.5 * c), 'player');
    if (full) { k.text(p, 'FULL DRAW', '#ffd86a'); k.vfx?.streak(pos, fwd, 5, k.el, 0.5, 0.3, 1.2); k.vfx?.shockwave(pos, 1.8, k.el, 0.3, 0.2); k.vfx?.dust(pos, 0.4, 6, fwd.clone().negate()); k.shake(0.3); }
    k.vfx?.flash(k.up(pos.clone().addScaledVector(fwd, 0.7), 1.2), k.el, full ? 2 : 0.9 + c, 0.14); k.sfx.skill('volley', k.el, full); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  pointblank(k) { const { S, ctx, cb, p, pos, yaw, sh, hit } = k; const n = sh.count || 5, spread = THREE.MathUtils.degToRad(sh.spread || 40); let landed = 0;
    for (let i = 0; i < n; i++) { const a = yaw + spread * (i / (n - 1) - 0.5);
      cb.projectile(p, pos, fwdOf(a), { speed: sh.speed || 30, range: (sh.range || 16) * k.rm, arrow: true, hitFn: (t) => { const dd = t.pos.distanceTo(pos); const m = dd < 3 ? 1.8 : dd < 6 ? 1.1 : 0.6; return mul(hit, m, { knockback: dd < 3 ? 3 : 0 }); }, onHit: (t) => { if (!landed++) S.resolve(ctx, [t]); if (t.pos.distanceTo(pos) < 3) k.text(t, 'POINT BLANK', '#ffd86a'); } }, hit, 'player'); }
    { const fw = fwdOf(yaw), q = pos.clone().addScaledVector(fw, 0.7); k.vfx?.flash(k.up(q, 1.2), k.el, 2, 0.14); k.vfx?.burst(q, k.el, 0.8, { dir: fw, spread: 0.9, y: 1.1 }); k.vfx?.dust(pos, 0.3, 5, fw.clone().negate()); k.shake(0.3); }
    k.sfx.skill('volley', k.el, true); k.after(0.9, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  pin(k) { const { S, ctx, cb, p, pos, fwd, sh, hit } = k; let landed = false;
    cb.projectile(p, pos, fwd, { speed: sh.speed || 32, range: (sh.range || 22) * k.rm, arrow: true, onHit: (t) => { landed = true; cb.apply(t, 'rooted', 2.5); k.text(t, 'PINNED', '#d8a86a'); const near = k.foes().filter((e) => e !== t && e.pos.distanceTo(t.pos) < 2.4);
      for (const e of near) { cb.apply(e, 'rooted', 2.5); cb.bolt(t.pos, e.pos, '#d8a86a'); } k.vfx?.shockwave(t.pos, 2.4, 'nature', 0.3); k.vfx?.decal(t.pos, 1.0, 'neutral', 2.5); k.vfx?.dust(t.pos, 0.4, 5); k.vfx?.emit(t.pos, { count: 6, color: '#d8a86a', core: '#ffffff', speed: 0.2, up: 0, rise: -9, life: 0.14, size: 4, grav: 0, drag: 0, y: 1.6, yJitter: 1.2 }); S.resolve(ctx, [t, ...near]); } }, hit, 'player');
    k.sfx.skill('volley', k.el); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  vault_caltrops(k) { const { pos, cb } = k; const at = pos.clone(); k.vfx?.decal(at, 1.8, 'neutral', 5);
    for (let i = 0; i < 10; i++) k.vfx?.emit(at, { count: 1, color: '#9a9a9a', core: '#d8d8d8', speed: 2.2, up: 0.4, life: 0.5, size: 5, grav: 6, y: 0.4 });
    k.vfx?.dust(at, 0.6, 5);
    k.every(10, 0.5, () => { k.vfx?.emit(at, { count: 4, color: '#d8d8d8', core: '#ffffff', speed: 0, up: 0, radius: 1.7, life: 0.25, size: 3.5, grav: 0, y: 0.12, yJitter: 0.05 }); for (const e of k.foes()) if (e.pos.distanceTo(at) < 1.9) { cb.apply(e, 'slowed', 1); cb.apply(e, 'bleeding', 2); } }); return undefined; },
  rain(k) { const { pos, aim, sh, cb } = k; const at = clampTo(pos, aim, sh.cast_range || 18), R = sh.radius || 3.5; const all = new Set(); k.vfx?.decal(at, R, 'neutral', 3.6);
    k.every(6, 0.5, (i) => { for (let j = 0; j < 7; j++) { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * R; const q = at.clone().add(V(Math.cos(a) * r, 0, Math.sin(a) * r)); k.vfx?.emit(q, { count: 3, color: '#e8e0c8', core: '#ffffff', speed: 0, up: 0, rise: -18, life: 0.2, size: 4, grav: 0, drag: 0, y: 3.4, yJitter: 0.7 }); k.vfx?.after(0.18, () => { k.vfx.flash(k.up(q, 0.25), 'neutral', 0.7, 0.1); k.vfx.dust(q, 0.1, 1); }); }
      if (i === 0) k.vfx?.shockwave(at, R, 'neutral', 0.4, 0.15);
      for (const e of k.foes()) if (e.pos.distanceTo(at) < R) { if (k.strike(e, mul(k.hit, 0.42))) all.add(e); cb.apply(e, 'slowed', 0.8); }
      k.sfx.play('arrow_hit', 0.35, 1.1); if (i === 0) k.S.resolve(k.ctx, [...all]); }, sh.delay || 0.5);
    k.sfx.skill('volley', 'neutral', true); return 'async'; },
  growing_pierce(k) { const { S, ctx, cb, p, pos, fwd, sh, hit } = k; let landed = false;
    cb.projectile(p, pos, fwd, { speed: sh.speed || 40, range: (sh.range || 28) * k.rm, pierce: 8, arrow: true, hitFn: (t, pr) => { const n = pr.hits.size - 1; if (n) k.text(t, '+' + n * 35 + '%', '#ffd86a'); return mul(hit, 1 + 0.35 * n); }, onHit: () => { if (!landed) { landed = true; S.resolve(ctx, [1]); } } }, hit, 'player');
    k.vfx?.streak(pos, fwd, 4.5, k.el, 0.4, 0.28, 1.2); k.vfx?.flash(k.up(pos.clone().addScaledVector(fwd, 0.7), 1.2), k.el, 1.8, 0.14); k.vfx?.shockwave(pos, 1.5, k.el, 0.28, 0.18); k.vfx?.dust(pos, 0.3, 5, fwd.clone().negate()); k.sfx.skill('volley', k.el, true); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  implode(k) { const { S, ctx, cb, p, pos, fwd, sh, hit, g } = k; let landed = false;
    const boom = (at) => { k.vfx?.glyph(at, 4.5, k.el, 0.9); k.vfx?.charge(at, 'fire', 0.85); k.every(8, 0.1, () => { k.vfx?.emit(at, { count: 12, color: '#ff6a1a', core: '#ffd27a', speed: -7, up: 0, radius: 4.2, rim: true, life: 0.5, size: 5, grav: 0, drag: 0, y: 0.5 }); for (const e of k.foes()) { const dv = flat(at.clone().sub(e.pos)); if (dv.length() < 5 && dv.length() > 0.5) k.knock(e, dv, 0.7); } });
      k.after(0.85, () => { const hs = cb.burst(at, 3.2, mul(hit, 1.3), 'player', hit.element, p); k.vfx?.shockwave(at, 3.4, 'fire', 0.45); k.vfx?.burst(at, 'fire', 2); k.vfx?.flash(k.up(at), 'fire', 5, 0.2); k.vfx?.column(at, 'fire', 4.5, 1.1, 0.45); k.vfx?.decal(at, 3, 'fire', 3.5); k.vfx?.linger(at, 2.6, 'fire', 2.5); k.vfx?.after(0.08, () => k.vfx.shockwave(at, 4.4, 'fire', 0.5, 0.2)); g.flashLight(at, '#ffb060', 10, 8); g.shake = Math.max(g.shake || 0, 0.8); g.hitStop(0.08); k.sfx.skill('impact', 'fire', true); S.resolve(ctx, hs); }); };
    cb.projectile(p, pos, fwd, { speed: sh.speed || 46, range: (sh.range || 32) * k.rm, arrow: true, onHit: (t) => { if (!landed) { landed = true; boom(t.pos.clone()); } }, onEnd: (pr) => { if (!landed) { landed = true; boom(pr.m.position.clone().setY(0)); } } }, mul(hit, 0.6), 'player');
    k.sfx.skill('volley', k.el, true); return 'async'; },

  // ---------------- arcana ----------------
  heat_stack(k) { const { S, ctx, cb, p, pos, fwd, sh, hit, g } = k; let landed = false;
    cb.projectile(p, pos, fwd, { speed: sh.speed || 26, range: (sh.range || 20) * k.rm, kind: 'orb', onHit: (t) => { if (!landed) { landed = true; S.resolve(ctx, [t]); } t.heat = (t.heat || 0) + 1;
      if (t.heat >= 3) { t.heat = 0; cb.burst(t.pos, 2.6, mul(hit, 1.6), 'player', 'fire', p); k.vfx?.shockwave(t.pos, 2.6, 'fire', 0.4); k.vfx?.burst(t.pos.clone().setY(1), 'fire', 1.8); k.vfx?.flash(k.up(t.pos), 'fire', 3.4, 0.18); k.vfx?.decal(t.pos, 1.8, 'fire', 2.5); k.vfx?.linger(t.pos, 1.6, 'fire', 1.8); k.vfx?.column(t.pos, 'fire', 3, 0.6, 0.35); k.shake(0.5); g.flashLight(t.pos, '#ff8a3a', 9, 7); k.text(t, 'COMBUST', '#ff8a3a'); g.hitStop(0.06); k.sfx.skill('impact', 'fire', true); }
      else { k.text(t, 'HEAT ' + t.heat, '#ffb060'); k.vfx?.shockwave(t.pos, 0.7 + 0.4 * t.heat, 'fire', 0.3, 0.14); k.vfx?.linger(t.pos, 0.5, 'fire', 0.8 * t.heat); } } }, hit, 'player');
    k.sfx.skill('cast', 'fire'); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  split(k) { const { S, ctx, cb, p, pos, fwd, sh, hit, yaw } = k; let landed = false;
    cb.projectile(p, pos, fwd, { speed: sh.speed || 24, range: (sh.range || 20) * k.rm, kind: 'lance', onHit: (t) => { if (landed) return; landed = true; S.resolve(ctx, [t]); k.vfx?.burst(t.pos.clone().setY(1), 'frost', 1.3); k.sfx.skill('impact', 'frost'); k.vfx?.flash(k.up(t.pos), 'frost', 2.2, 0.16); k.vfx?.shockwave(t.pos, 1.6, 'frost', 0.3, 0.2); k.vfx?.decal(t.pos, 1.1, 'frost', 2);
      for (const da of [-0.45, 0, 0.45]) cb.projectile(p, t.pos.clone(), fwdOf(yaw + da), { speed: 18, range: 6, kind: 'bolt', skip: [t] }, mul(hit, 0.5), 'player'); } }, hit, 'player');
    k.sfx.skill('cast', 'frost'); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  blink_decoy(k) { const { p, pos, aim, sh, cb, g } = k; const to = k.reach(clampTo(pos, aim, sh.cast_range || 7)); const old = pos.clone();
    k.vfx?.afterimage(p.actor, 'frost', 2); k.vfx?.burst(old.clone().setY(1), 'frost', 1); k.vfx?.column(old, 'frost', 3.5, 0.4, 0.35); k.vfx?.streak(old, flat(to.clone().sub(old)).normalize(), to.distanceTo(old), 'frost', 0.5, 0.3, 1.0); p.pos.x = to.x; p.pos.z = to.z; p.iframes = Math.max(p.iframes, 0.3); k.vfx?.burst(to.clone().setY(1), 'frost', 1); k.vfx?.column(to, 'frost', 3.5, 0.4, 0.35); k.vfx?.flash(k.up(to, 1.1), 'frost', 2, 0.16); k.vfx?.shockwave(to, 1.4, 'frost', 0.3, 0.2); k.sfx.skill('dash', 'frost');
    const decoy = { pos: old, dead: false, team: 'player' }; for (const e of k.foes()) if (e.pos.distanceTo(old) < 9) e.tauntBy = { s: decoy, t: 1.6 }; k.vfx?.glyph(old, 1.2, 'frost', 1.5);
    k.after(1.5, () => { decoy.dead = true; const hs = k.hit ? cb.burst(old, 2.4, mul(k.hit, 1), 'player', 'frost', p) : []; for (const e of k.foes()) if (e.pos.distanceTo(old) < 2.4) cb.apply(e, 'chilled', 3); k.vfx?.shockwave(old, 2.4, 'frost', 0.35); k.vfx?.burst(old.clone().setY(0.8), 'frost', 1.4); k.vfx?.flash(k.up(old, 0.9), 'frost', 3, 0.18); k.vfx?.decal(old, 2.2, 'frost', 2.5); k.vfx?.linger(old, 1.9, 'frost', 2.2); k.shake(0.4); k.sfx.skill('impact', 'frost'); void hs; g.hitStop(0.03); }); return null; },
  chain(k) { const { p, pos, aim, cb, g } = k; const first = k.foes().filter((e) => e.pos.distanceTo(pos) < 10 * k.rm).sort((a, b) => a.pos.distanceTo(aim) - b.pos.distanceTo(aim))[0];
    k.sfx.skill('beam', 'storm'); k.vfx?.flash(k.up(pos.clone().addScaledVector(k.fwd, 0.6), 1.3), 'storm', 1.6, 0.14); if (!first) { k.vfx?.streak(pos, k.fwd, 6, 'storm', 0.3, 0.2, 1.2); return []; }
    const hits = [first]; let cur = first; while (hits.length < 5) { const nx = k.foes().filter((e) => !hits.includes(e) && e.pos.distanceTo(cur.pos) < 5).sort((a, b) => a.pos.distanceTo(cur.pos) - b.pos.distanceTo(cur.pos))[0]; if (!nx) break; hits.push(nx); cur = nx; }
    let from = pos.clone(); hits.forEach((e, i) => { const a = from.clone(); k.after(i * 0.07, () => { cb.bolt(a, e.pos, '#d8c8ff'); cb.bolt(a, e.pos, '#a87aff'); { const dv = flat(e.pos.clone().sub(a)); k.vfx?.streak(a, dv.clone().normalize(), dv.length(), 'storm', 0.4, 0.2, 1.2); k.vfx?.shockwave(e.pos, 1.0, 'storm', 0.25, 0.15); if (i === hits.length - 1) k.vfx?.linger(e.pos, 0.8, 'storm', 0.8); k.shake(0.2); } k.strike(e, mul(k.hit, Math.max(0.5, 1 - i * 0.12))); k.vfx?.burst(e.pos.clone().setY(1.1), 'storm', 0.9); g.flashLight(e.pos, '#b89aff', 6, 5); }); from = e.pos.clone(); });
    k.after(0.05, () => k.sfx.skill('impact', 'storm', hits.length > 2)); return hits; },
  spreading_fire(k) { const { pos, aim, sh, cb, p } = k; const at = clampTo(pos, aim, sh.cast_range || 14), R1 = sh.radius + 1.2; const all = new Set();
    k.every(9, 0.45, (i) => { const r = 1.4 + (R1 - 1.4) * (i / 8); k.vfx?.decal(at, r, 'fire', 1.2); k.vfx?.emit(at, { count: 14, color: '#ff6a1a', core: '#ffd27a', speed: 0.6, up: 1, rise: 2, radius: r, life: 0.6, size: 6, grav: -0.5, y: 0.1 }); k.vfx?.puff(at, { count: 3, color: '#2a211e', speed: 0.4, rise: 1.2, radius: r * 0.8, life: 1.2, size: 14, opacity: 0.35 }); k.vfx?.shockwave(at, r, 'fire', 0.4, 0.1); if (i === 8) k.vfx?.linger(at, r, 'fire', 2);
      for (const e of k.foes()) if (e.pos.distanceTo(at) < r) { if (k.strike(e, mul(k.hit, 0.3, { statuses: i % 3 ? [] : k.hit.statuses }))) all.add(e); }
      if (i === 0) { k.vfx?.shockwave(at, 1.8, 'fire', 0.35); k.vfx?.flash(k.up(at, 0.8), 'fire', 3, 0.18); k.vfx?.column(at, 'fire', 3.5, 0.8, 0.45); k.vfx?.burst(at, 'fire', 1.4, { up: 1.2 }); k.g.flashLight(at, '#ff8a3a', 8, 7); k.shake(0.4); k.sfx.skill('impact', 'fire', true); k.S.resolve(k.ctx, [...all]); } if (i % 3 === 0) k.sfx.play('fire_impact', 0.25, 1.2); }, sh.delay || 0.5);
    k.vfx?.charge(at, 'fire', 0.5); void p; return 'async'; },
  nova_ring(k) { const { p, sh, cb } = k; const R = sh.radius || 6, T = 0.6, at = p.pos.clone(), hits = [];
    k.vfx?.shockwave(at, R, 'frost', T, 0.6); k.vfx?.decal(at, R * 0.9, 'frost', 2.5); k.vfx?.after(0.1, () => k.vfx.shockwave(at, R * 0.8, 'frost', T, 0.25)); k.vfx?.flash(k.up(at, 0.9), 'frost', 3.2, 0.2); k.vfx?.linger(at, R * 0.8, 'frost', 2.6); k.every(6, 0.1, (i) => k.vfx?.emit(at, { count: 16, color: '#ffffff', core: '#6ad8ff', speed: 1, up: 3.2, radius: R * (i + 1) / 6, rim: true, life: 0.45, size: 4, grav: 9, y: 0.1 })); k.g.flashLight(at, '#6ad8ff', 9, 8); k.shake(0.5); k.sfx.skill('impact', 'frost', true);
    for (const e of k.foes()) { const dist = e.pos.distanceTo(at); if (dist < R + 0.4) { hits.push(e); k.after((dist / R) * T, () => { k.strike(e); cb.apply(e, 'frozen', 1.6); k.vfx?.burst(e.pos.clone().setY(0.8), 'frost', 0.7); k.vfx?.column(e.pos, 'frost', 2.4, 0.45, 0.4); }); } }
    return hits; },
  storm_call(k) { const { pos, aim, sh, cb, g } = k; const at = clampTo(pos, aim, sh.cast_range || 16), R = sh.radius || 5; const all = new Set(); k.vfx?.glyph(at, R, 'storm', 2);
    k.every(6, 0.24, (i) => { const pool = k.foes().filter((e) => e.pos.distanceTo(at) < R); const tgt = pool[Math.floor(Math.random() * pool.length)]; const q = tgt ? tgt.pos.clone() : at.clone().add(V((Math.random() - 0.5) * R, 0, (Math.random() - 0.5) * R)); const last = i === 5;
      k.vfx?.column(q, 'storm', 8, last ? 0.9 : 0.45, 0.3); k.vfx?.burst(q, 'storm', last ? 1.6 : 0.8); k.vfx?.flash(k.up(q, 0.8), 'storm', last ? 4.5 : 2.2, 0.16); k.vfx?.shockwave(q, last ? 2.4 : 1.2, 'storm', 0.3, 0.2); k.vfx?.decal(q, last ? 1.8 : 0.8, 'storm', 1.8); if (last) k.vfx?.linger(q, 1.8, 'storm', 1.2); g.flashLight(q, '#c8b0ff', last ? 12 : 7, 6); k.sfx.skill('impact', 'storm', last); g.shake = Math.max(g.shake || 0, last ? 0.6 : 0.25);
      for (const e of k.foes()) if (e.pos.distanceTo(q) < (last ? 2.2 : 1.3)) { if (k.strike(e, mul(k.hit, last ? 1.1 : 0.45, { statuses: last ? k.hit.statuses : [] }))) all.add(e); }
      if (last) k.S.resolve(k.ctx, [...all]); }, sh.delay || 0.4); return 'async'; },

  // ---------------- faith ----------------
  radiant_pulse(k) { const { p, sh, cb } = k; const R = sh.radius || 4; const h = { base: 10, scale: 'matk', ratio: 0.8, element: 'holy', mult: k.ctx.mult, skill: true };
    for (const e of k.foes()) if (e.pos.distanceTo(p.pos) < R && e.undead !== false) cb.strike(p, e, h); k.vfx?.shockwave(p.pos, R, 'holy', 0.5); k.vfx?.after(0.1, () => k.vfx.shockwave(p.pos, R * 0.7, 'holy', 0.4, 0.2)); k.vfx?.column(p.pos, 'holy', 5, 0.7, 0.5); k.vfx?.flash(k.up(p.pos, 1.3), 'holy', 2.6, 0.2, 0.5); k.vfx?.linger(p.pos, R * 0.7, 'holy', 1.4); return undefined; },
  boomerang(k) { const { S, ctx, cb, p, pos, fwd, sh, hit } = k; const R = (sh.range || 22) * k.rm, sp = sh.speed || 28; let landed = false; const done = () => { if (!landed) { landed = true; S.resolve(ctx, [1]); } };
    cb.projectile(p, pos, fwd, { speed: sp, range: R, pierce: 99, kind: 'spear', onHit: done, onEnd: (pr) => { const back = pr.m.position.clone().setY(0); k.sfx.skill('whoosh', 'holy'); k.vfx?.flash(k.up(back, 1.2), 'holy', 2.2, 0.18); k.vfx?.burst(back.clone().setY(1.1), 'holy', 0.8); k.vfx?.shockwave(back, 1.4, 'holy', 0.3, 0.18);
      cb.projectile(p, back, flat(p.pos.clone().sub(back)).normalize(), { speed: sp * 1.1, range: back.distanceTo(p.pos) + 0.5, pierce: 99, kind: 'spear', onHit: done }, mul(hit, 0.8), 'player'); } }, hit, 'player');
    k.sfx.skill('cast', 'holy'); k.after(2.2, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  repel(k) { const { p, cb, sh } = k; const R = (sh.radius || 3.5) + 1.5; for (const id of ['burning', 'bleeding', 'chilled', 'slowed', 'weakened', 'blinded', 'cursed', 'stunned']) delete p.status?.[id];
    const hits = []; for (const e of k.foes()) { const dv = flat(e.pos.clone().sub(p.pos)); if (dv.length() < R) { k.knock(e, dv, 5 - dv.length() * 0.5); if (k.strike(e)) hits.push(e); } }
    k.vfx?.shockwave(p.pos, R, 'holy', 0.4); k.vfx?.shockwave(p.pos, R * 0.6, 'holy', 0.3); k.vfx?.column(p.pos, 'holy', 5, 0.8, 0.5); k.text(p, 'PURGED', '#ffe08a'); k.vfx?.flash(k.up(p.pos, 1.2), 'holy', 3.4, 0.2); k.vfx?.dust(p.pos, 1, 10); k.vfx?.linger(p.pos, R * 0.6, 'holy', 1.5); k.vfx?.helix(p.pos, 'holy', 0.7, 2.2, 0.6); k.g.flashLight(p.pos, '#ffd24a', 9, 8); k.shake(0.5); k.g.hitStop(0.05); k.sfx.skill('impact', 'holy', true); void cb; return hits; },
  steer_beam(k) { const { p, sh, g } = k; const dur = sh.duration || 1.5, tick = sh.tick || 0.25, L = (sh.length || 12) * k.rm, W = sh.width || 1.4; const all = new Set(); const n = Math.round(dur / tick);
    p.lockT = Math.max(p.lockT || 0, dur); k.sfx.skill('beam', 'holy'); k.vfx?.beam(p, L, W, 'holy', dur); k.vfx?.glyph(p.pos, 1.6, 'holy', dur); k.vfx?.shockwave(p.pos, 2, 'holy', 0.35, 0.2);
    k.every(n, tick, (i) => { if (p.dead) return; const a = g.aimPoint(); const y = Math.atan2(a.x - p.pos.x, a.z - p.pos.z); p.actor.yaw = y; p.actor.group.rotation.y = y; const dir = fwdOf(y);
      k.shake(0.12); k.vfx?.emit(p.pos.clone().addScaledVector(dir, L * Math.random()), { count: 6, color: '#ffd24a', core: '#fff6c8', speed: 1, up: 0.6, life: 0.4, size: 6, grav: 0, y: 0.9 });
      for (const e of k.foes()) if (k.inLine(e, p.pos, dir, L, W) >= 0 && k.strike(e, mul(k.hit, 1))) all.add(e); if (i === n - 1) k.S.resolve(k.ctx, [...all]); }); return 'async'; },

  // ---------------- martial ----------------
  double_tap(k) { const { pos, yaw, sh, rm, S, p } = k; const got = [new Set(), new Set()];
    k.every(2, 0.14, (i) => { for (const e of k.foes()) if (k.inArc(e, p.pos, p.actor.yaw, sh.range * rm, sh.angle) && k.strike(e, mul(k.hit, 0.6))) got[i].add(e); k.vfx?.burst(p.pos.clone().addScaledVector(fwdOf(p.actor.yaw), 1).setY(1.1), 'fire', 0.5); k.vfx?.streak(p.pos, fwdOf(p.actor.yaw), 1.7, 'fire', 0.8, 0.16, 1.1 + i * 0.15); k.vfx?.flash(k.up(p.pos.clone().addScaledVector(fwdOf(p.actor.yaw), 1.3), 1.15), 'fire', 1.3 + i * 0.5, 0.12); k.sfx.skill(got[i].size ? 'impact' : 'whoosh', 'neutral'); if (got[i].size) k.g.hitStop(0.035);
      if (i === 1) { const both = [...got[0]].some((e) => got[1].has(e)); if (both) { S.cds[S.cdKey(k.d)] = 0; k.text(p, 'RESET', '#ffd86a'); } S.resolve(k.ctx, [...got[0], ...got[1]]); } }); void pos; void yaw; return 'async'; },
  human_cannon(k) { const { pos, fwd, sh, rm, cb, g } = k; let t = null, at = 99; for (const e of k.foes()) { const a = k.inLine(e, pos, fwd, sh.range * rm + 0.5, sh.width || 1); if (a >= 0 && a < at) { at = a; t = e; } }
    k.S.skillFx(k.ctx, 'thrust', pos, { hit: k.hit, yaw: k.yaw, range: sh.range, hits: t ? 1 : 0 }); if (!t) return [];
    k.strike(t, mul(k.hit, 1, {})); k.knock(t, fwd, 6.5); k.launch(t, 0.5, 0.6); k.text(t, 'LAUNCHED', '#c8a8ff'); k.vfx?.shockwave(t.pos, 1.8, 'storm', 0.3); k.vfx?.dust(t.pos, 0.4, 6, fwd); k.vfx?.flash(k.up(t.pos), 'storm', 2.6, 0.18); k.shake(0.5); k.g.hitStop(0.07); const hitSet = new Set([t]);
    k.every(12, 0.05, () => { if (t.dead) return; k.vfx?.emit(t.pos, { count: 3, color: '#a87aff', core: '#f4ecff', speed: 0.5, up: 0.2, life: 0.3, size: 5, grav: 0, y: 1 });
      for (const e of k.foes()) if (!hitSet.has(e) && e.pos.distanceTo(t.pos) < 1.2) { hitSet.add(e); k.strike(e, mul(k.hit, 0.7)); cb.apply(e, 'shocked', 0.8); k.knock(e, flat(e.pos.clone().sub(t.pos)), 2.5); cb.bolt(t.pos, e.pos, '#c8a8ff'); k.vfx?.burst(e.pos.clone().setY(1), 'storm', 1); k.vfx?.shockwave(e.pos, 1.3, 'storm', 0.25, 0.2); g.hitStop(0.05); k.sfx.skill('impact', 'storm'); } }); return [t]; },
  juggle(k) { const { pos, yaw, sh, rm, cb, g } = k; const hits = [];
    for (const e of k.foes()) { if (!k.inArc(e, pos, yaw, sh.range * rm + 0.4, sh.angle)) continue;
      if (e.air) { e.air = null; e.actor.root.position.y = 0; if (k.strike(e, mul(k.hit, 2))) hits.push(e); cb.apply(e, 'stunned', 1.5); k.text(e, 'SPIKE', '#ffd86a'); k.vfx?.shockwave(e.pos, 2, 'fire', 0.35); k.vfx?.decal(e.pos, 1.2, 'fire', 1.5); k.vfx?.flash(k.up(e.pos, 0.6), 'fire', 3.2, 0.2); k.vfx?.dust(e.pos, 0.8, 10); k.vfx?.column(e.pos, 'fire', 2.6, 0.5, 0.3); k.vfx?.burst(e.pos, 'fire', 1.4, { up: 1.2, y: 0.3 }); g.shake = Math.max(g.shake || 0, 0.7); g.hitStop(0.1); }
      else if (k.strike(e)) { hits.push(e); k.launch(e, 2, 1.2); k.vfx?.column(e.pos, 'fire', 2.6, 0.3, 0.3); k.vfx?.dust(e.pos, 0.4, 5); k.vfx?.shockwave(e.pos, 1.2, 'fire', 0.28, 0.2); } }
    k.S.skillFx(k.ctx, 'melee', pos, { hit: k.hit, yaw, hits: hits.length, range: sh.range, angle: sh.angle }); return hits; },
  fissure(k) { const { pos, fwd, sh, rm, g } = k; const L = (sh.length || 9) * rm, steps = 7, all = new Set(); k.vfx?.shockwave(pos, 1.6, 'fire', 0.3); k.vfx?.flash(k.up(pos.clone().addScaledVector(fwd, 0.8), 0.4), 'fire', 2.4, 0.16); k.vfx?.dust(pos, 0.8, 8); k.vfx?.streak(pos, fwd, L + 0.5, 'fire', 0.5, 0.6, 0.1); k.sfx.skill('slam', 'neutral', true); g.shake = Math.max(g.shake || 0, 0.5);
    k.every(steps, 0.07, (i) => { const q = pos.clone().addScaledVector(fwd, 1.2 + (L - 1.2) * (i / (steps - 1))); k.vfx?.decal(q, 1.1, 'fire', 2.2); k.vfx?.burst(q, 'neutral', 0.9, { up: 1.4 }); k.vfx?.column(q, 'fire', 1.5 + i * 0.2, 0.32, 0.3); k.vfx?.emit(q, { count: 6, color: '#ff6a1a', core: '#ffd27a', speed: 1.5, up: 3, life: 0.5, size: 5, grav: 6, y: 0.2 }); if (i % 2 === 0) k.vfx?.linger(q, 0.8, 'fire', 1.6); k.shake(0.25); k.vfx?.emit(q, { count: 8, color: '#8a6a4a', core: '#c8a87a', speed: 2, up: 2.4, life: 0.6, size: 7, grav: 9, y: 0.2 });
      for (const e of k.foes()) if (!all.has(e) && e.pos.distanceTo(q) < 1.4) { all.add(e); k.strike(e); k.launch(e, 1.0, 0.8); } if (i % 2 === 0) k.sfx.play('hit_flesh', 0.25, 0.6);
      if (i === steps - 1) { g.hitStop(all.size ? 0.06 : 0); k.S.resolve(k.ctx, [...all]); } }, 0.05); return 'async'; },
  meteor_leap(k) { const { p, pos, aim, sh, cb, g, hit } = k; const to = k.reach(clampTo(pos, aim, sh.cast_range || 9)); const dist = to.distanceTo(pos), T = 0.38;
    p.lunge = { v: flat(to.clone().sub(pos)).normalize().multiplyScalar(dist / T), t: T }; p.iframes = Math.max(p.iframes, T + 0.1); k.vfx?.afterimage(p.actor, 'fire', 5, 0.06); k.vfx?.shockwave(pos, 1.6, 'neutral', 0.3, 0.2); k.vfx?.dust(pos, 0.6, 8); k.every(7, 0.05, () => k.vfx?.emit(p.pos, { count: 6, color: '#ff6a1a', core: '#ffd27a', speed: 0.8, up: 0.3, life: 0.4, size: 6, grav: -0.5, y: 1.3, yJitter: 0.6 })); k.sfx.skill('dash', 'fire');
    k.after(T, () => { const R = sh.radius || 3; const hs = cb.burst(p.pos.clone(), R, mul(hit, 1), 'player', 'fire', p); for (const e of hs) k.knock(e, flat(e.pos.clone().sub(p.pos)), 2);
      k.vfx?.shockwave(p.pos, R + 0.5, 'fire', 0.5); k.vfx?.decal(p.pos, R, 'fire', 4); k.vfx?.burst(p.pos, 'fire', 2.2, { up: 1.5 }); k.vfx?.flash(k.up(p.pos, 0.8), 'fire', R * 1.8, 0.2); k.vfx?.column(p.pos, 'fire', 4, R * 0.4, 0.4); k.vfx?.after(0.07, () => k.vfx.shockwave(p.pos, R + 1.6, 'fire', 0.5, 0.2)); k.vfx?.puff(p.pos, { count: 12, color: '#3a2a22', speed: 3.6, up: 0.15, radius: R * 0.4, rim: true, life: 0.9, size: 15, opacity: 0.45, y: 0.15 }); k.vfx?.linger(p.pos, R * 0.8, 'fire', 3); g.flashLight(p.pos, '#ff8a3a', 12, 9); g.shake = Math.max(g.shake || 0, 1); g.hitStop(0.1); k.sfx.skill('slam', 'fire', true);
      const at = p.pos.clone(); k.every(6, 0.5, () => { for (const e of k.foes()) if (e.pos.distanceTo(at) < R * 0.8) k.strike(e, mul(hit, 0.18, { statuses: [{ id: 'burning', duration: 2, chance: 0.5 }] })); k.vfx?.emit(at, { count: 10, color: '#ff6a1a', core: '#ffd27a', speed: 0.5, up: 1, rise: 2, radius: R * 0.8, life: 0.6, size: 6, grav: -0.5, y: 0.1 }); }, 0.5);
      k.S.resolve(k.ctx, hs); }); return 'async'; },

  // ---------------- shadow ----------------
  backstab(k) { const { pos, fwd, sh, rm } = k; const hits = [];
    for (const e of k.foes()) { if (k.inLine(e, pos, fwd, sh.range * rm + 0.3, sh.width || 0.8) < 0) continue; const fy = e.actor?.yaw ?? 0; const behind = (Math.sin(fy) * (pos.x - e.pos.x) + Math.cos(fy) * (pos.z - e.pos.z)) / (e.pos.distanceTo(pos) || 1) < -0.3;
      if (k.strike(e, behind ? mul(k.hit, 2.5) : k.hit)) { hits.push(e); if (behind) { k.text(e, 'BACKSTAB', '#ff4a6a'); k.vfx?.burst(e.pos.clone().setY(1), 'shadow', 1.4); k.vfx?.flash(k.up(e.pos), 'shadow', 2.8, 0.2); k.vfx?.slash(e.pos, k.yaw + 0.8, 1.5, 140, 'shadow', 1, 0.3, 1.05, 0.8); k.vfx?.slash(e.pos, k.yaw - 0.8, 1.5, 140, 'shadow', -1, 0.3, 1.05, -0.8); k.shake(0.45); k.g.hitStop(0.09); } } }
    k.S.skillFx(k.ctx, 'thrust', pos, { hit: k.hit, yaw: k.yaw, range: sh.range, hits: hits.length }); return hits; },
  knife_rip(k) { const { S, ctx, cb, p, pos, yaw, sh, hit } = k; const n = sh.count || 3, spread = THREE.MathUtils.degToRad(sh.spread || 18); const stuck = new Map(); let landed = false;
    for (let i = 0; i < n; i++) cb.projectile(p, pos, fwdOf(yaw + spread * (i / (n - 1) - 0.5)), { speed: sh.speed || 30, range: (sh.range || 14) * k.rm, kind: 'knife', onHit: (t) => { stuck.set(t, (stuck.get(t) || 0) + 1); if (!landed) { landed = true; S.resolve(ctx, [t]); } } }, hit, 'player');
    k.after(1.3, () => { for (const [e, c] of stuck) { if (e.dead) continue; k.strike(e, mul(hit, 0.45 * c, { statuses: [] })); const dv = flat(p.pos.clone().sub(e.pos)); k.knock(e, dv, Math.min(2, dv.length() - 1)); k.vfx?.streak(e.pos, dv.clone().normalize(), dv.length(), 'steel', 0.12, 0.25); k.vfx?.burst(e.pos.clone().setY(1), 'shadow', 0.8); k.vfx?.flash(k.up(e.pos), 'steel', 1.6, 0.14); k.vfx?.streak(e.pos, dv.clone().normalize(), dv.length(), 'shadow', 0.3, 0.3, 1.0); k.text(e, 'RIP', '#ff6a6a'); }
      if (stuck.size) k.sfx.skill('whoosh', 'neutral', true); });
    k.sfx.skill('whoosh', 'neutral'); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
  smoke(k) { const { pos, aim, sh, cb } = k; const at = clampTo(pos, aim, sh.cast_range || 7), R = sh.radius || 2.6;
    k.vfx?.puff(at, { count: 14, color: '#6a6a72', speed: 3, up: 0.3, radius: 0.3, life: 1.0, size: 20, opacity: 0.6, y: 0.4 }); k.vfx?.flash(k.up(at, 0.5), 'neutral', 1.6, 0.12); k.vfx?.shockwave(at, R, 'neutral', 0.35, 0.15);
    k.every(14, 0.3, () => { k.vfx?.puff(at, { count: 7, color: '#5e5e68', speed: 0.5, up: 0.3, rise: 0.3, radius: R, life: 1.5, size: 22, grav: -0.1, opacity: 0.5, y: 0.5 }); k.vfx?.emit(at, { count: 4, color: '#6a6a72', core: '#a8a8b0', speed: 0.35, up: 0.5, rise: 0.4, radius: R, life: 1.0, size: 8, grav: 0, y: 0.5, coreMix: 0.2 }); for (const e of k.foes()) if (e.pos.distanceTo(at) < R) { cb.apply(e, 'blinded', 1); if (e.state === 'chase' && !e.tauntBy) e.state = 'idle'; } });
    k.vfx?.burst(at, 'neutral', 0.6); k.sfx.play('rummage', 0.4, 0.7); return null; },
  disarm(k) { const { pos, yaw, sh, rm } = k; const hits = [];
    for (const e of k.foes()) if (k.inArc(e, pos, yaw, sh.range * rm, sh.angle) && k.strike(e)) { hits.push(e); e.atkCd = Math.max(e.atkCd || 0, 2.5); e.windup = -1; k.text(e, 'DISARMED', '#c8a8ff'); k.vfx?.flash(k.up(e.pos, 1.2), 'steel', 1.8, 0.14); k.vfx?.emit(e.pos, { count: 10, color: '#c8d8e8', core: '#ffffff', speed: 2.5, up: 2, life: 0.5, size: 4, grav: 9, y: 1.2 }); }
    k.S.skillFx(k.ctx, 'melee', pos, { hit: k.hit, yaw, hits: hits.length, range: sh.range, angle: sh.angle }); return hits; },
  shadow_step(k) { const { p, pos, aim, sh, S, g } = k; const R = (sh.cast_range || 9) * k.rm; const tgt = k.foes().filter((e) => e.pos.distanceTo(pos) < R).sort((a, b) => a.pos.distanceTo(aim) - b.pos.distanceTo(aim))[0];
    k.vfx?.afterimage(p.actor, 'shadow', 3); k.vfx?.burst(pos.clone().setY(1), 'shadow', 1); k.vfx?.puff(pos, { count: 8, color: '#160a24', speed: 1.4, rise: 0.6, radius: 0.3, life: 0.9, size: 16, opacity: 0.6, y: 0.6 }); k.vfx?.column(pos, 'shadow', 3, 0.35, 0.3); k.sfx.skill('dash', 'shadow');
    if (!tgt) { const to = k.reach(clampTo(pos, aim, R)); p.pos.x = to.x; p.pos.z = to.z; return []; }
    const fy = tgt.actor?.yaw ?? 0; let to = tgt.pos.clone().sub(V(Math.sin(fy), 0, Math.cos(fy)).multiplyScalar(1.0)); if (g.blocked(to)) to = k.reach(tgt.pos.clone());
    p.pos.x = to.x; p.pos.z = to.z; p.iframes = Math.max(p.iframes, 0.3); const y = Math.atan2(tgt.pos.x - p.pos.x, tgt.pos.z - p.pos.z); p.actor.yaw = y; p.actor.group.rotation.y = y;
    k.vfx?.burst(p.pos.clone().setY(1), 'shadow', 1.2); k.vfx?.streak(pos, flat(p.pos.clone().sub(pos)).normalize(), p.pos.distanceTo(pos), 'shadow', 0.35, 0.35, 1.0); k.vfx?.puff(p.pos, { count: 6, color: '#160a24', speed: 1.4, rise: 0.6, radius: 0.3, life: 0.8, size: 15, opacity: 0.55, y: 0.6 }); const ok = k.strike(tgt); k.vfx?.slash(p.pos, y, 1.6, 140, 'shadow', 1, 0.25, 1.0, 0.7); k.vfx?.slash(p.pos, y, 1.6, 140, 'shadow', -1, 0.25, 1.0, -0.7); k.vfx?.flash(k.up(tgt.pos), 'shadow', 2.4, 0.18); k.shake(0.4); g.hitStop(0.07); k.sfx.skill('impact', 'shadow', true);
    if (tgt.dead) { S.cds[S.cdKey(k.d)] = 0; k.text(p, 'RESET', '#c8a8ff'); } return ok ? [tgt] : []; },
  night_dome(k) { const { p, pos, yaw, sh, rm, cb } = k; const hits = []; for (const e of k.foes()) if (k.inArc(e, pos, yaw, sh.range * rm, sh.angle) && k.strike(e)) hits.push(e);
    k.S.skillFx(k.ctx, 'melee', pos, { hit: k.hit, yaw, hits: hits.length, range: sh.range, angle: sh.angle, big: true });
    const at = pos.clone(), R = 3.6; k.vfx?.glyph(at, R, 'shadow', 4); k.vfx?.decal(at, R, 'shadow', 4); k.vfx?.shockwave(at, R, 'shadow', 0.5); k.vfx?.linger(at, R * 0.9, 'shadow', 4); k.vfx?.column(at, 'shadow', 4, R * 0.5, 0.5); k.vfx?.puff(at, { count: 12, color: '#160a24', speed: 3, up: 0.1, radius: R * 0.3, rim: true, life: 1.1, size: 18, opacity: 0.5, y: 0.2 });
    k.every(8, 0.5, () => { for (const e of k.foes()) if (e.pos.distanceTo(at) < R) { cb.apply(e, 'cursed', 1); const dealt = k.strike(e, mul(k.hit, 0.15, { statuses: [] })); if (dealt) { p.hp = Math.min(p.stats.maxhp, p.hp + dealt * 0.5); k.vfx?.streak(e.pos, flat(p.pos.clone().sub(e.pos)).normalize(), e.pos.distanceTo(p.pos), 'shadow', 0.08, 0.3); } } }, 0.4);
    return hits; },

  // ---------------- conjury / battle / hunter ----------------
  command(k) { const { pos, aim, sh, g } = k; const at = clampTo(pos, aim, sh.cast_range || 16); for (const s of g.summonList) { if (s.dead || !s.pos) continue; const a = Math.random() * 6.28; const q = at.clone().add(V(Math.cos(a) * 1.4, 0, Math.sin(a) * 1.4)); if (!g.blocked(q)) { s.pos.x = q.x; s.pos.z = q.z; } k.vfx?.burst(q.clone().setY(0.8), 'shadow', 0.8); k.vfx?.column(q, 'shadow', 2.6, 0.35, 0.35); } k.vfx?.glyph(at, 1.8, 'shadow', 0.8); k.vfx?.flash(k.up(at, 0.8), 'shadow', 2, 0.18, 0.5); k.vfx?.shockwave(at, 2, 'shadow', 0.35, 0.2);
    return undefined; },
  war_cry(k) { const { p, cb } = k; for (const e of k.foes()) { const dv = flat(e.pos.clone().sub(p.pos)); if (dv.length() < 6) { k.knock(e, dv, 2.5); cb.apply(e, 'weakened', 4); e.stagger = Math.max(e.stagger || 0, 0.8); } }
    k.vfx?.shockwave(p.pos, 6, 'fire', 0.5); k.vfx?.shockwave(p.pos, 3.5, 'fire', 0.35); k.vfx?.after(0.1, () => k.vfx.shockwave(p.pos, 4.8, 'fire', 0.45, 0.2)); k.vfx?.flash(k.up(p.pos, 1.5), 'fire', 3, 0.2); k.vfx?.dust(p.pos, 1, 12); k.vfx?.burst(p.pos, 'fire', 1.2, { up: 1.4, y: 1.4 }); k.g.flashLight(p.pos, '#ff8a3a', 8, 7); k.g.shake = Math.max(k.g.shake || 0, 0.6); k.sfx.play('revenant_groan', 0.5, 1.3); return undefined; },
  mark(k) { const { S, ctx, cb, p, pos, fwd, sh, hit } = k; let landed = false;
    cb.projectile(p, pos, fwd, { speed: sh.speed || 20, range: (sh.range || 20) * k.rm, kind: 'bolt', onHit: (t) => { landed = true; cb.apply(t, 'marked', 10); k.text(t, 'MARKED', '#ff4a4a'); k.vfx?.glyph(t.pos, 0.9, 'fire', 1.2); k.vfx?.flash(k.up(t.pos, 1.3), 'fire', 1.8, 0.2); k.vfx?.column(t.pos, 'fire', 3, 0.2, 0.4); k.vfx?.shockwave(t.pos, 1.2, 'fire', 0.3, 0.15); S.resolve(ctx, [t]); } }, hit || { base: 0, ratio: 0, statuses: k.d.status }, 'player');
    k.sfx.skill('cast', 'nature'); k.after(1.0, () => { if (!landed) S.resolve(ctx, []); }); return 'async'; },
};

function clampTo(from, to, max) { const v = flat(to.clone().sub(from)); if (v.length() > max) v.setLength(max); return from.clone().add(v).setY(0); }
