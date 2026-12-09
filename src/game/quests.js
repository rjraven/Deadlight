// Quests & exploration: story chain + side quests (data/quests.json), region discovery, landmarks, hidden chests,
// quest NPCs out in the regions, on-screen tracker with a direction arrow, map markers, save/load.
import * as THREE from 'three';
import { Actor } from '../actors/actor.js';
import { ITEMS, hash } from './items.js';
import { dropGear, makeGear, isGear } from './loot.js';
import { VARIANTS, AFFIXES } from './progression.js';

const V = (x, z) => new THREE.Vector3(x, 0, z);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const centroid = (pts) => pts.reduce((a, [x, z]) => [a[0] + x / pts.length, a[1] + z / pts.length], [0, 0]);

export class Quests {
  constructor(g, regions, data) {
    this.g = g; this.regions = regions; this.Q = Object.fromEntries(data.quests.map((q) => [q.id, q])); this.order = data.quests.map((q) => q.id);
    this.npcDefs = data.npcs; this.active = {}; this.done = new Set(); this.disc = new Set(); this.lms = new Set(); this.flags = new Set();
    this.tracked = null; this.spots = []; this.named = {}; this.npcs = [];
    this.ui = document.createElement('div'); this.ui.id = 'qmarks'; document.getElementById('ui').appendChild(this.ui);
    this.arrow = document.createElement('div'); this.arrow.id = 'qarrow'; this.arrow.textContent = '➤'; document.getElementById('ui').appendChild(this.arrow);
  }
  R(id) { return this.regions.find((r) => r.id === id); }
  // where things are: literal [x,z] or a reference into regions.json
  resolve(at) {
    if (!at) return null; if (Array.isArray(at)) return V(at[0], at[1]);
    const R = this.R(at.region); if (!R) return null;
    if (at.landmark !== undefined) { const L = R.landmarks?.[at.landmark]; if (L) return V(L.x, L.z); const c = R.anchors?.chest || []; const a = c[at.landmark % Math.max(1, c.length)] || R.anchors?.champion?.[0]; return a ? V(a[0] + 2, a[1] + 2) : this.center(R); }
    if (at.chest !== undefined) { const a = (R.anchors?.chest || [])[at.chest]; return a ? V(a[0] + 1.6, a[1]) : this.center(R); }
    if (at.camp !== undefined) { const c = R.camps?.[at.camp]; return c ? V(c.x, c.z) : this.center(R); }
    if (at.boss) return R.boss ? V(R.boss.x, R.boss.z) : this.center(R);
    if (at.npc) { if (R.npc) return V(R.npc[0], R.npc[1]); return this.gatePoint(R, 9); }
    if (at.gate) return R.gate ? V(R.gate[0], R.gate[1]) : this.gatePoint(R, 0);
    return this.center(R);
  }
  center(R) { if (R.area.type === 'circle') return V(R.area.x, R.area.z); const [x, z] = centroid(R.area.pts); return V(x, z); }
  gatePoint(R, inward) { const c = this.center(R); const pts = R.area.pts || [[c.x, c.z]]; let best = pts[0], bd = 1e9; for (const [x, z] of pts) { const d = Math.hypot(x, z); if (d < bd) { bd = d; best = [x, z]; } } const p = V(best[0], best[1]); return p.lerp(c, Math.min(0.5, inward / (p.distanceTo(c) || 1))); }

  // ---------- setup (after the world exists) ----------
  init() {
    const g = this.g, A = g.areas.village;
    for (const n of this.npcDefs) { const R = this.R(n.region); if (!R) continue; const pos = this.resolve({ region: n.region, npc: true }); const a = new Actor(g.bases[n.sex === 'female' ? 'female' : 'male'], { kind: 'npc', mask: 3 });
      const eq = {}; for (const id of n.outfit || []) { const it = ITEMS[id]; if (it?.slot) eq[it.slot] = { id, qty: 1 }; } a.dress(eq); a.pos.copy(pos); a.yaw = Math.atan2(-pos.x, -pos.z); a.group.rotation.y = a.yaw; A.group.add(a.group);
      Object.assign(a, { npc: { id: n.id, name: n.name, role: n.role, lines: n.lines }, line: 0 }); g.npcs.push(a); this.npcs.push(a);
      A.interact.push({ kind: 'talk', pos: a.pos, radius: 1.6, label: n.name, npc: a, id: 'npc:' + n.id }); }
    // hidden chests: one-time loot worth walking for
    for (const R of this.regions) (R.anchors?.chest || []).forEach(([x, z], i) => { const id = `hidden:${R.id}:${i}`; if (g.containers.has(id) && !g.containers.get(id).items.length) return;
      const lv = R.lvl[1]; const items = g.containers.get(id)?.items || [dropGear(lv, hash(id), { minTier: 1, luck: 0.6 }), { id: 'scrap_iron', qty: 3 + (i % 3) }, ...(hash(id) % 3 === 0 ? [{ id: 'arcane_dust', qty: 2 }] : [])];
      this.chestMesh(V(x, z), id, items, 'Hidden cache'); });
    for (const id of Object.keys(this.active)) this.startStep(id);
    if (!this.tracked) this.tracked = Object.keys(this.active)[0] || null;
    if (!this.done.size && !Object.keys(this.active).length) this.accept('q_lanterns', true);
  }
  chestMesh(pos, id, items, label) {
    const g = this.g, A = g.areas.village; if (!g.containers.has(id)) g.containers.set(id, { id, label, items, area: 'village', pos: [pos.x, pos.z] });
    A.interact.push({ kind: 'loot', pos: pos.clone(), radius: 1.2, label, id, hidden: true });
    const box = new THREE.Group(); const wood = new THREE.MeshStandardMaterial({ color: '#4a3020', roughness: 0.85 }), iron = new THREE.MeshStandardMaterial({ color: '#6a6a70', metalness: 0.6, roughness: 0.5 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.45, 0.55), wood); body.position.y = 0.22; const band = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.07, 0.58), iron); band.position.y = 0.38; box.add(body, band);
    box.position.copy(pos); box.rotation.y = (hash(id) % 628) / 100; A.group.add(box); this.spots.push({ chest: true, id, pos: pos.clone(), mesh: box });
  }

  // ---------- quest flow ----------
  available(npcId) { return this.order.map((id) => this.Q[id]).filter((q) => q.giver === npcId && !this.done.has(q.id) && !this.active[q.id] && (q.requires || []).every((r) => this.done.has(r))); }
  accept(id, silent) {
    const q = this.Q[id]; this.active[id] = { step: 0, prog: 0 }; this.tracked = id;
    // the giver's own "talk" first step is satisfied by accepting
    if (q.steps[0]?.type === 'talk' && q.steps[0].npc === q.giver) this.active[id].step = 1;
    if (!silent) { this.g.hud.banner('NEW QUEST · ' + q.title.toUpperCase()); this.g.sfx.play('buff_up', 0.5); }
    this.startStep(id);
  }
  step(id) { const a = this.active[id]; return a && this.Q[id].steps[a.step]; }
  startStep(id) {
    const s = this.step(id), a = this.active[id], g = this.g; if (!s) return; this.clearSpots(id);
    if (s.type === 'examine') this.spot(id, this.resolve(s.at), s.label || 'Examine', { say: s.say });
    if (s.type === 'collect') (s.at || []).forEach((at, i) => { if (!(a.got || []).includes(i)) this.spot(id, this.resolve(at), s.item, { collect: i }); });
    if (s.type === 'named' && !this.named[id]) {
      const p = this.resolve(s.at) || g.player.pos.clone(); const u = g.camps.spawnAt(s.type2 || 'revenant', p.x, p.z, s.lvl || 5, { tint: VARIANTS[{ ashen: 'ashen', mire: 'drowned', deepwood: 'deep', cathedral: 'ash', quarry: 'pale' }[s.at?.region]] });
      u.maxhp = u.hp = Math.round(u.maxhp * 3); u.dmgMul = (u.dmgMul || 1) * 1.35; u.xp = Math.round((u.xp || 15) * 5); u.champion = s.affixes || [];
      for (const k of u.champion) AFX[k]?.(u); const col = AFFIXES[u.champion[0]]?.color || '#ffd86a';
      u.actor.group.traverse((o) => { if (o.isMesh && o.material?.emissive) { o.material = o.material.clone(); o.material.emissive.set(col); o.material.emissiveIntensity = 0.22; } });
      u.title = s.name; u.name = s.name; u.named = true; u.questBoss = !!s.boss; u.state = 'idle'; u.home.copy(p); if (s.hp) { u.maxhp = u.hp = Math.round(u.maxhp * s.hp / 3); }
      if (s.boss) u.actor.group.scale.multiplyScalar(1.25); this.named[id] = u;
    }
  }
  spot(qid, pos, label, extra) {
    if (!pos) return; const g = this.g, A = g.areas.village; const it = { kind: 'qspot', pos, radius: 1.5, label, id: 'q:' + qid + ':' + label + ':' + (extra.collect ?? 0), qid, ...extra }; A.interact.push(it);
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 2.6, 12, 1, true), new THREE.MeshBasicMaterial({ color: '#ffd86a', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    glow.position.copy(pos).setY(1.3); A.group.add(glow); this.spots.push({ qid, it, mesh: glow, pos });
  }
  clearSpots(qid) { const A = this.g.areas.village; this.spots = this.spots.filter((s) => { if (s.qid !== qid) return true; A.group.remove(s.mesh); const i = A.interact.indexOf(s.it); if (i >= 0) A.interact.splice(i, 1); return false; }); }
  advance(id) {
    const q = this.Q[id], a = this.active[id]; a.step++; a.prog = 0; a.got = []; this.clearSpots(id); delete this.named[id];
    if (a.step >= q.steps.length) return this.finish(id);
    this.g.hud.toast('◇ ' + q.steps[a.step].text); this.g.sfx.tone(660, 0.08, 0.08); this.startStep(id);
  }
  finish(id) {
    const g = this.g, q = this.Q[id], r = q.reward || {}; delete this.active[id]; this.done.add(id);
    g.hud.banner('QUEST COMPLETE · ' + q.title.toUpperCase()); if (q.done) g.hud.dialog(q.title, q.done, 9000);
    if (r.coins) g.inv.coins += r.coins; for (const m of r.items || []) g.inv.add({ ...m });
    if (r.gear) { const lv = Math.max(q.lvl || 1, g.skills.level); let e; if (r.gear.slot) { const pool = Object.values(ITEMS).filter((it) => it.slot === r.gear.slot && isGear(it)); e = makeGear(pool[hash(id) % pool.length].id, lv, hash(id + 'g'), { minTier: r.gear.minTier }); } else e = dropGear(lv, hash(id + 'g'), { minTier: r.gear.minTier || 1, luck: r.gear.luck || 0.5 }); g.inv.add(e); g.hud.toast('Reward: ' + ITEMS[e.id].name + ` (${e.r})`); }
    if (r.xp) g.skills.gainXP(r.xp); g.sfx.play('level_up', 0.6);
    if (this.tracked === id) this.tracked = Object.keys(this.active)[0] || null;
    // follow-up from the same giver? offer it right away
    const next = this.order.map((k) => this.Q[k]).find((n) => (n.requires || []).includes(id) && n.giver === q.giver && !this.active[n.id] && !this.done.has(n.id));
    if (next) setTimeout(() => g.hud.toast(`${this.npcName(next.giver)} has more for you`), 2500);
    g.save(true);
  }
  npcName(id) { return this.g.npcs.find((a) => a.npc.id === id)?.npc.name || id; }

  // talking to an NPC: hand in, accept, or chat
  talk(a) {
    const g = this.g, id = a.npc.id;
    for (const qid of Object.keys(this.active)) { const s = this.step(qid); if (s?.type === 'talk' && s.npc === id) { this.advance(qid); const nx = this.step(qid); if (nx) g.hud.dialog(a.npc.name, `"${a.npc.lines[a.line++ % a.npc.lines.length]}"\n\nNext: ${nx.text}`, 7000); return true; } }
    const av = this.available(id)[0]; if (av) { g.hud.dialog(`${a.npc.name} · ${av.title}`, av.intro + '\n\n(Quest accepted — tracked on the left. J for the quest log.)', 12000); this.accept(av.id); return true; }
    return false;
  }
  interactSpot(it) {
    const g = this.g, a = this.active[it.qid]; if (!a) return; const s = this.step(it.qid);
    if (s.type === 'examine') { g.hud.dialog(it.label, it.say || '', 8000); g.player.actor.rig.play('pickup'); this.advance(it.qid); return; }
    if (s.type === 'collect') { a.got = [...(a.got || []), it.collect]; a.prog = a.got.length; g.sfx.pickup(); g.hud.toast(`${s.item} ${a.prog}/${s.n}`); g.player.actor.rig.play('pickup');
      const sp = this.spots.find((x) => x.it === it); if (sp) { g.areas.village.group.remove(sp.mesh); const i = g.areas.village.interact.indexOf(it); if (i >= 0) g.areas.village.interact.splice(i, 1); this.spots.splice(this.spots.indexOf(sp), 1); }
      if (a.prog >= s.n) this.advance(it.qid); }
  }
  // after the daily reset removed every enemy: bring back the named foes of active quests
  respawnNamed() { for (const qid of Object.keys(this.named)) { delete this.named[qid]; this.startStep(qid); } }
  flag(f) { this.flags.add(f); }
  onKill(e) {
    for (const qid of Object.keys(this.active)) { const s = this.step(qid), a = this.active[qid]; if (!s) continue;
      if (s.type === 'kill' && (!s.region || e.region === s.region || this.regionAt(e.pos.x, e.pos.z)?.id === s.region)) { a.prog++; if (a.prog >= s.n) this.advance(qid); }
      if (s.type === 'named' && this.named[qid] === e) { this.g.hud.banner(s.name.toUpperCase() + ' FALLS'); this.advance(qid); } }
  }
  regionAt(x, z) { return this.g.events?.regionAt(x, z) || null; }

  // ---------- per frame ----------
  update(dt) {
    const g = this.g, p = g.player; if (!p || g.mode !== 'play') return;
    if (g.areaId === 'village') this.explore();
    for (const qid of Object.keys(this.active)) { const s = this.step(qid), a = this.active[qid]; if (!s) continue; let ok = false;
      if (s.type === 'goto') { const t = this.resolve(s.at); ok = g.areaId === 'village' && t && p.pos.distanceTo(t) < (s.r || 6); }
      if (s.type === 'discover') ok = this.disc.has(s.region) || !this.R(s.region);
      if (s.type === 'discover_all') { a.prog = s.regions.filter((r) => this.disc.has(r)).length; ok = a.prog >= s.regions.filter((r) => this.R(r)).length; }
      if (s.type === 'learn') ok = this.flags.has('learn') || Object.keys(g.skills.learned).length > 1;
      if (s.type === 'have') { a.prog = Math.min(s.n, g.inv.count(s.item)); ok = a.prog >= s.n; }
      if (s.type === 'upgrade') ok = [...g.inv.items, ...Object.values(g.inv.equip)].some((e) => (e?.up || 0) >= s.lvl);
      if (s.type === 'warden') ok = !g.boss || g.boss.dead;
      if (s.type === 'named') { const u = this.named[qid]; if (u) { u.aggro = u.state === 'chase'; if (u.questBoss && u.aggro && !u.dead) g.questBoss = u; } if (u?.dead) ok = true; }
      if (ok) this.advance(qid); }
    for (const sp of this.spots) if (sp.mesh && !sp.chest) sp.mesh.material.opacity = 0.25 + 0.15 * Math.sin(g.time * 3);
    this.overlay();
  }
  explore() {
    const g = this.g, p = g.player.pos;
    const R = this.regionAt(p.x, p.z); if (R && !this.disc.has(R.id)) { this.disc.add(R.id); g.hud.banner('DISCOVERED · ' + R.name.toUpperCase()); g.hud.toast(`${R.sub || ''} · Lv ${R.lvl[0]}-${R.lvl[1]}`); g.skills.gainXP(120 + 40 * R.lvl[0]); g.sfx.play('buff_up', 0.5, 0.8); }
    for (const Rg of this.regions) for (const L of Rg.landmarks || []) { const key = Rg.id + ':' + L.id; if (this.lms.has(key)) continue; if (Math.hypot(p.x - L.x, p.z - L.z) < 8) { this.lms.add(key); g.hud.toast(`Landmark found: ${L.name}`); g.skills.gainXP(40 + 12 * Rg.lvl[0]); } }
  }
  target(qid) {
    const s = this.step(qid); if (!s) return null; if (s.type === 'talk') return this.g.npcs.find((a) => a.npc.id === s.npc)?.pos || null;
    if (s.type === 'goto' || s.type === 'examine') return this.resolve(s.at); if (s.type === 'named') return this.named[qid]?.pos || this.resolve(s.at);
    if (s.type === 'collect') { const sp = this.spots.find((x) => x.qid === qid); return sp?.pos || null; }
    if (s.type === 'discover') { const R = this.R(s.region); return R ? (R.gate ? V(R.gate[0], R.gate[1]) : this.gatePoint(R, 0)) : null; }
    if (s.type === 'warden') return this.g.boss?.pos || null; if (s.type === 'kill' && s.region) { const R = this.R(s.region); return R ? this.center(R) : null; }
    return null;
  }
  overlay() {
    const g = this.g, p = g.player; const show = g.areaId === 'village' && !g.hud.anyOpen; let html = '';
    if (show) for (const a of g.npcs) { if (a.pos.distanceTo(p.pos) > 30) continue; const turnIn = Object.keys(this.active).some((q) => { const s = this.step(q); return s?.type === 'talk' && s.npc === a.npc.id; }); const av = !turnIn && this.available(a.npc.id).length;
      if (!turnIn && !av) continue; const s = g.px.toScreen(a.pos.clone().setY(2.5)); html += `<b class="qm ${turnIn ? 'in' : ''}" style="transform:translate(${s.x}px,${s.y}px) translate(-50%,-100%)">${turnIn ? '?' : '!'}</b>`; }
    if (this.ui._h !== html) { this.ui.innerHTML = html; this.ui._h = html; }
    // direction arrow toward the tracked objective
    const t = show && this.tracked && this.target(this.tracked);
    if (t && t.distanceTo(p.pos) > 10) { const a = g.px.toScreen(p.pos.clone().setY(1.2)), b = g.px.toScreen(t.clone().setY(1.2)); const ang = Math.atan2(b.y - a.y, b.x - a.x);
      this.arrow.style.display = 'block'; this.arrow.style.transform = `translate(${a.x + Math.cos(ang) * 70}px, ${a.y + Math.sin(ang) * 70}px) translate(-50%,-50%) rotate(${ang}rad)`; this.arrow.title = Math.round(t.distanceTo(p.pos)) + ' m'; }
    else this.arrow.style.display = 'none';
  }

  // ---------- HUD text, journal, map ----------
  objective() {
    const id = this.tracked; if (!id || !this.active[id]) { const av = this.order.find((k) => !this.done.has(k) && !this.active[k] && (this.Q[k].requires || []).every((r) => this.done.has(r)) && this.Q[k].main); return av ? `Seek ${this.npcName(this.Q[av].giver)} (! marker) for: ${this.Q[av].title}` : 'Explore the Lantern Marches.'; }
    const q = this.Q[id], s = this.step(id), a = this.active[id]; const n = s.n && s.type !== 'collect' ? ` (${Math.min(a.prog, s.n)}/${s.n})` : s.type === 'collect' ? ` (${a.prog}/${s.n})` : s.type === 'discover_all' ? ` (${a.prog}/${s.regions.length})` : '';
    const t = this.target(id), d = t ? ` · ${Math.round(t.distanceTo(this.g.player.pos))} m` : ''; return `${q.title}: ${s.text}${n}${d}`;
  }
  journalHTML() {
    const act = Object.keys(this.active).map((id) => { const q = this.Q[id], a = this.active[id]; return `<div class="jq ${id === this.tracked ? 'on' : ''}" data-q="${id}"><b>${q.main ? '★ ' : ''}${esc(q.title)}</b><small>${q.steps.map((s, i) => `<span class="${i < a.step ? 'done' : i === a.step ? 'cur' : ''}">◇ ${esc(s.text)}</span>`).join('')}</small></div>`; }).join('') || '<p class="hint">No active quests. Look for ! above people.</p>';
    const done = [...this.done].map((id) => `<div class="done">✔ ${esc(this.Q[id]?.title || id)}</div>`).join('');
    const disc = this.regions.map((R) => `<span class="${this.disc.has(R.id) ? '' : 'undisc'}">${this.disc.has(R.id) ? esc(R.name) : '???'} · Lv ${R.lvl[0]}-${R.lvl[1]}</span>`).join('');
    return `<h4>QUESTS · click one to track it</h4>${act}${done ? '<h4>COMPLETED</h4>' + done : ''}<h4>REGIONS</h4><div class="jreg">${disc}</div>`;
  }
  markers() {
    const out = []; for (const id of Object.keys(this.active)) { const t = this.target(id); if (t) out.push({ x: t.x, z: t.z, col: id === this.tracked ? '#ffd86a' : '#c8a86a', label: this.Q[id].title }); }
    for (const a of this.g.npcs) if (this.available(a.npc.id).length) out.push({ x: a.pos.x, z: a.pos.z, col: '#ffd86a', label: '!' });
    return out;
  }
  save() { return { active: this.active, done: [...this.done], disc: [...this.disc], lms: [...this.lms], flags: [...this.flags], tracked: this.tracked }; }
  load(s) { if (!s) return; this.active = s.active || {}; this.done = new Set(s.done || []); this.disc = new Set(s.disc || []); this.lms = new Set(s.lms || []); this.flags = new Set(s.flags || []); this.tracked = s.tracked || null; }
}

// champion affix effects for named quest enemies (same as progression AFFIXES, applied by key)
const AFX = Object.fromEntries(Object.entries(AFFIXES).map(([k, v]) => [k, v.apply]));
