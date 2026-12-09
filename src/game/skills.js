// Skill system: progression, attributes, derived stats, passives/buffs/toggles, 6-slot hotbar, chain combos, shape execution.
import * as THREE from 'three';
import { elemOf } from './vfx.js';
const elemOfHex = (e) => elemOf(e).glow, FXV = new THREE.Vector3();
import data from '../data/skills.json';
import { ITEMS } from './items.js';
import { Rig, SKILL_ANIMS, ACTIONS, RigLib } from '../actors/rig.js';
import { runMech, MOVES } from './mechanics.js';
import { LEVEL_CAP } from './progression.js';

export const SKILL_DATA = data;
// provisional weapon -> move table for skills used off-weapon (rig.js SKILL_ANIMS_BY_WEAPON overrides it when present)
const ADAPT = {
  blade: { melee_arc: 'bl_crescent', thrust: 'bl_lunge', aoe_self: 'bl_whirl', aoe_target: 'bl_skyward', projectile: 'bl_crescent', beam: 'bl_lunge', dash: 'wd_rush', counter: 'bl_parry' },
  dagger: { melee_arc: 'sd_gut', thrust: 'sd_cripple', aoe_self: 'sd_nightfall', aoe_target: 'sd_dust', projectile: 'sd_knives', beam: 'sd_knives', dash: 'sd_umbral', counter: 'ma_sway' },
  fist: { melee_arc: 'ma_rising_heel', thrust: 'ma_thunder_palm', aoe_self: 'ma_earthbreaker', aoe_target: 'ma_thunder_palm', projectile: 'ma_thunder_palm', beam: 'ma_thunder_palm', dash: 'wd_rush', counter: 'ma_sway' },
  bow: { melee_arc: 'ma_rising_heel', thrust: 'ma_thunder_palm', aoe_self: 'sh_arrowfall', aoe_target: 'sh_arrowfall', projectile: 'sh_marked', beam: 'sh_lance', dash: 'wd_rush', counter: 'ma_sway' },
  caster: { melee_arc: 'ar_lance', thrust: 'ar_lance', aoe_self: 'ar_winter', aoe_target: 'ar_bloom', projectile: 'ar_dart', beam: 'ar_beam', dash: 'ar_fade', counter: 'ma_sway' },
};
const SK = {}; const TREE_OF = {};
for (const t of data.trees) for (const s of t.skills) { SK[s.id] = s; TREE_OF[s.id] = t.id; }
for (const h of data.hotbar_items) SK[h.id] = { ...h, item: true };
export const SKILLS = SK;
const ATTRS = ['might', 'mind', 'vigor', 'agility', 'focus'];
// hotbar item definitions <-> inventory items
const ITEM_MAP = { oil_flask: 'it_oil_flask', holy_water: 'it_holy_water', smoke_bomb: 'it_smoke_bomb', firepot: 'it_cinder_pot', frost_bomb: 'it_rime_vial', stormglass_jar: 'it_storm_jar', summon_bell: 'it_summon_bell', hp_potion: 'it_healing_draught', mp_potion: 'it_ether_tonic' };
const ELEMS = ['fire', 'frost', 'storm', 'holy', 'shadow'];
const pct = (c) => (c > 1 ? c / 100 : c);

export class Skills {
  constructor(game) {
    this.g = game; const st = data.progression.start_state || {};
    this.level = st.level || 1; this.xp = 0; this.sp = st.sp ?? 2; this.statPts = 0;
    this.attrs = Object.fromEntries(ATTRS.map((a) => [a, data.progression.stat_points?.base_value || 5]));
    this.learned = {}; for (const id of st.learned || []) this.learned[id] = 1;
    this.hotbar = [null, null, null, null, null, null];
    this.hotbar[0] = { kind: 'skill', id: 'wd_first_aid' };
    this.belt = ['minor_hp_potion', null, null, null]; // consumables, keys Q R F G (slots 6-9)
    this.cds = {}; this.buffs = []; this.toggles = new Set(); this.pending = []; this.summons = []; this.traps = [];
    this.chain = null; this.basicN = 0;
  }

  allSkills() { return SK; }
  // ---------- progression ----------
  xpToNext(L = this.level) { const t = data.progression.xp_curve?.xp_to_next_levels_1_to_20; return t?.[L - 1] ?? Math.round(40 * L ** 1.6 + 60); }
  get levelCap() { return LEVEL_CAP; }
  gainXP(n) {
    if (this.level >= LEVEL_CAP) return;
    this.xp += n; this.g.hud.toast(`+${n} XP`, 'xp');
    while (this.xp >= this.xpToNext()) {
      this.xp -= this.xpToNext(); this.level++;
      const b = data.progression.sp_bonus; this.sp += (data.progression.sp_per_level || 2) + (b && this.level % b.every_n_levels === 0 ? b.amount : 0);
      this.statPts += data.progression.stat_points?.per_level || 2;
      const s = this.stats(); const p = this.g.player; p.hp = s.maxhp; p.mp = s.maxmp; p.st = s.maxst;
      this.g.hud.banner(`LEVEL ${this.level}`); this.g.sfx.levelUp();
      if (this.level >= LEVEL_CAP) { this.xp = 0; break; }
    }
  }
  treeSpent(tid) { const t = data.trees.find((t) => t.id === tid); return t.skills.reduce((a, s) => a + (this.learned[s.id] || 0) * (s.unlock?.sp_per_level || 1), 0); }
  lockReason(id) {
    const s = SK[id]; const L = this.learned[id] || 0; if (L >= s.level_max) return 'MAX';
    const need = data.progression.tree_rank_sp_required?.[s.unlock.tree_rank] || 0;
    if (this.treeSpent(TREE_OF[id]) < need) return `Needs ${need} SP in tree`;
    const minL = data.progression.prereq_min_level || 1;
    for (const p of s.unlock.prereq || []) if ((this.learned[p] || 0) < minL) return `Needs ${SK[p]?.name || p} Lv${minL}`;
    if (this.sp < (s.unlock.sp_per_level || 1)) return 'Not enough SP';
    return null;
  }
  learn(id) { if (this.lockReason(id)) return false; this.sp -= SK[id].unlock.sp_per_level || 1; this.learned[id] = (this.learned[id] || 0) + 1; this.g.sfx.tone(880, 0.08, 0.08); this.applyPlayerStats(); return true; }
  raise(attr) { if (this.statPts <= 0) return; this.statPts--; this.attrs[attr]++; this.applyPlayerStats(); }

  // Freedom of skill: any skill works with any weapon. Using the weapon a skill was made for gives Mastery
  // (+15% damage, -15% cooldown); otherwise the move, the animation and what it throws adapt to what you hold.
  reqMet() { return true; }
  mastery(s) { if (!s || s.weapon_req === 'any' || !s.weapon_req) return true; const inv = this.g.inv; return s.weapon_req.includes(inv.mainType()) || s.weapon_req.includes(inv.subType()); }
  onlySub() { return false; }
  wclass() { const m = this.g.inv.mainType(); return m === 'bow' ? 'bow' : m === 'sword' || m === 'greatsword' ? 'blade' : m === 'dagger' ? 'dagger' : m === 'staff' || m === 'tome' || (m === 'unarmed' && this.g.inv.subType() === 'tome') ? 'caster' : 'fist'; }
  scale(s, k) { return 1 + (data.progression.skill_level_scaling?.[k] ?? 0.1) * ((this.learned[s.id] || 1) - 1); }

  // ---------- stats ----------
  mods() {
    const m = {};
    const add = (stats, k = 1) => { for (const [key, v] of Object.entries(stats || {})) { if (typeof v === 'number') m[key] = (m[key] || 0) + v * k; else m[key] = v; } };
    for (const [id, L] of Object.entries(this.learned)) { const s = SK[id]; if (s?.type === 'passive' && this.reqMet(s)) add(s.shape?.stats, L); }
    add(this.g.inv.gearStats().mods);
    for (const b of this.buffs) add(b.stats);
    for (const id of this.toggles) add(SK[id].shape.stats, this.scale(SK[id], 'buff_and_toggle_stat_k'));
    return m;
  }
  stats() {
    const a = this.attrs, L = this.level, gs = this.g.inv.gearStats(), m = this.mods(), main = this.g.inv.mainType();
    const Aby = { sword: a.might, greatsword: a.might, bow: a.focus, gauntlet: 0.5 * a.might + 0.5 * a.mind, staff: 0.5 * a.might, tome: 0.5 * a.might, unarmed: a.might };
    const s = {
      maxhp: Math.round((120 + 8 * (a.vigor - 5) + 6 * (L - 1)) * (1 + (m.max_hp_pct || 0) / 100)),
      maxmp: Math.round((60 + 3 * (a.mind - 5) + 2 * (L - 1)) * (1 + (m.max_mp_pct || 0) / 100)),
      maxst: Math.round((100 + 2 * (a.agility - 5)) * (1 + (m.max_stamina_pct || 0) / 100)),
      atk: (gs.atk + (Aby[main] ?? a.might) + 0.5 * L) * (1 + (m.atk_pct || 0) / 100),
      matk: (gs.matk + a.mind + 0.5 * L) * (1 + (m.matk_pct || 0) / 100),
      def: (gs.def + 0.5 * a.vigor) * (1 + (m.def_pct || 0) / 100), mdef: gs.mdef + 0.5 * a.mind,
      crit: Math.min(0.6, (5 + 0.3 * (a.focus - 5) + (m.crit_pct || 0)) / 100),
      aspd: Math.min(60, 0.6 * (a.agility - 5) + (m.aspd_pct || 0)), cspd: Math.min(60, 0.8 * (a.focus - 5) + (m.cspd_pct || 0)),
      resist: gs.resist, range: gs.range * (1 + (m.range_pct || 0) / 100), element: m.basic_element || gs.element, mods: m, gear: gs,
    };
    return s;
  }
  applyPlayerStats() { const p = this.g.player; if (!p) return; p.stats = this.stats(); p.hp = Math.min(p.hp, p.stats.maxhp); p.mp = Math.min(p.mp, p.stats.maxmp); }

  // ---------- hotbar ----------
  slotDef(i) {
    if (i >= 6) { const id = this.belt[i - 6]; return id ? this.itemDef(id) : null; }
    const s = this.hotbar[i]; if (!s) return null;
    if (s.kind === 'skill') return SK[s.id];
    return this.itemDef(s.id);
  }
  itemDef(id) {
    const s = { id }; const it = ITEMS[s.id]; const hb = ITEM_MAP[s.id] && SK[ITEM_MAP[s.id]];
    return hb ? { ...hb, invId: s.id } : it?.use ? { id: s.id, name: it.name, type: 'item', item: true, invId: s.id, potion: it.use, shape: { type: 'potion' }, cooldown: 2, combo_tags: [] } : it?.throw ? { id: s.id, name: it.name, item: true, invId: s.id, shape: { type: 'aoe_target', radius: it.throw.radius, delay: 0.4, cast_range: 12 }, damage: it.throw.damage ? { base: it.throw.damage, scale: 'both', ratio: 0.3, element: it.throw.element } : null, status: it.throw.status ? [it.throw.status] : [], cooldown: 4, combo_tags: ['setup'], consumed_on_use: true } : null;
  }
  cdKey(def) { return def.invId ? 'item:' + def.invId : def.id; }
  usable(i) {
    const d = this.slotDef(i); if (!d) return false;
    if (d.invId && this.g.inv.count(d.invId) <= 0) return false;
    if (!d.item && !(this.learned[d.id] > 0)) return false;
    return this.reqMet(d) && !(this.cds[this.cdKey(d)] > 0);
  }

  use(i, opt = {}) {
    const g = this.g, p = g.player, d = this.slotDef(i); if (!d || p.dead || p.mounted) return;
    if (!g.combat.canAct(p) || p.rolling) return;
    if (!d.item && !(this.learned[d.id] > 0)) { g.hud.toast('Not learned'); return; }
    if (!this.reqMet(d)) { g.hud.toast(`Needs ${[].concat(d.weapon_req).join(' / ')}`); return; }
    const key = this.cdKey(d); if (this.cds[key] > 0) return;
    if (d.invId && g.inv.count(d.invId) <= 0) { g.hud.toast('None left'); return; }
    if (d.shape.type === 'toggle') { if (this.toggles.has(d.id)) this.toggles.delete(d.id); else this.toggles.add(d.id); this.applyPlayerStats(); g.hud.toast(`${d.name} ${this.toggles.has(d.id) ? 'ON' : 'OFF'}`); return; }
    if (d.shape.type === 'potion') { const u = d.potion; const pot = 1 + (p.stats.mods.item_potency_pct || 0) / 100; p.hp = Math.min(p.stats.maxhp, p.hp + (u.hp || 0) * pot); p.mp = Math.min(p.stats.maxmp, p.mp + (u.mp || 0) * pot); p.st = Math.min(p.stats.maxst, p.st + (u.stamina || 0)); for (const c of u.cure || []) delete p.status?.[c]; if (u.buff) this.buffs.push({ stats: { [u.buff.stat]: u.buff.value }, t: u.buff.duration || 20 }); g.inv.takeId(d.invId, 1); this.cds[key] = 1.5; p.actor.rig.play('drink'); g.sfx.drink(); return; }
    // ----- chain bookkeeping -----
    const tags = new Set([...(d.combo_tags || []), ...(this.sigils?.[i] ? [this.sigils[i]] : [])]);
    let ch = this.chain;
    if (ch && ch.window > 0) { if (ch.used.has(i)) return; } else ch = this.chain = { steps: 0, used: new Set(), next: {}, window: 0, prev: null, ghostUsed: false, reserve: 0, list: [] };
    const step = ch.steps + 1;
    const nxt = ch.next; ch.next = {};
    // costs
    const disc = Math.max(0.6, 1 - 0.08 * (step - 1) - (step >= 2 && ch.opener ? 0.08 : 0));
    let mp = (d.mp_cost || 0) * (1 + 0.05 * ((this.learned[d.id] || 1) - 1)) * (step >= 2 ? disc : 1) * (nxt.flow ? 0.5 : 1);
    let stc = (d.stamina_cost || 0) * (nxt.flow ? 0.5 : 1);
    if (tags.has('reserve')) { ch.reserve += mp; mp = 0; }
    if (p.mp < mp) { if (tags.has('grit') && p.hp > (mp - p.mp) * 1.5 + 1) { p.hp -= (mp - p.mp) * 1.5; mp = p.mp; } else { g.hud.toast('Not enough MP'); this.chain = ch.steps ? ch : null; ch.next = nxt; return; } }
    if (p.st < stc) { g.hud.toast('Too tired'); ch.next = nxt; return; }
    p.mp -= mp; p.st -= stc; p.stRegenDelay = 0.8;
    if (d.invId && (d.consumed_on_use ?? true) && d.invId !== 'summon_bell') g.inv.takeId(d.invId, 1);
    this.cds[key] = (d.cooldown || 0) * (d.item ? 1 + (p.stats.mods.item_cooldown_pct || 0) / 100 : 1) * (!d.item && this.mastery(d) && d.weapon_req !== 'any' ? 0.85 : 1) * (d.item ? 1 : 1 - Math.min(30, p.stats.mods.cdr_pct || 0) / 100);
    ch.steps = step; ch.used.add(i); ch.list.push(key); if (step === 1 && tags.has('opener')) ch.opener = true;
    // damage multiplier from tags
    let mult = 1;
    if (nxt.surgePenalty && !tags.has('finisher')) mult -= 0.2;
    if (tags.has('surge')) mult += 0.4;
    if (nxt.imbue) mult += 0.1;
    if (tags.has('finisher') && step > 1) mult += Math.min(0.75, 0.15 * (step - 1)) + (p.stats.mods.finisher_dmg_pct || 0) / 100;
    if (!d.item && d.weapon_req && d.weapon_req !== 'any' && this.mastery(d)) mult *= 1.15;
    if (tags.has('ward')) p.ward = 99;
    if (tags.has('ghost') && step >= 3 && !ch.ghostUsed) { ch.ghostUsed = true; p.iframes = Math.max(p.iframes, 0.5); }
    // forward modifiers for the following step
    if (tags.has('flow')) ch.next.flow = true;
    if (tags.has('setup')) ch.next.setup = true;
    if (tags.has('surge')) ch.next.surgePenalty = true;
    const myElem = d.damage?.element && d.damage.element !== 'neutral' ? d.damage.element : null;
    if (tags.has('imbue') && myElem) ch.next.imbue = myElem;
    const ctx = { d, step, tags, mult, setup: !!nxt.setup, imbue: nxt.imbue, prev: ch.prev, chain: ch, slot: i, held: opt.held || 0 };
    ch.prev = d; ch.window = 99; // hold window open until the step resolves
    this.cast(ctx);
  }

  cast(ctx) {
    const g = this.g, p = g.player, d = ctx.d, sh = d.shape, rig = p.actor.rig, stance = rig.stance;
    const anim = { melee_arc: stance === 'greatsword' ? 'heavy' : stance === 'gauntlet' ? 'uppercut' : 'slash3', thrust: 'thrust', dash: 'thrust', counter: 'parry', aoe_self: d.damage && !d.weapon_req?.includes?.('staff') ? (stance === 'gauntlet' ? 'punch3' : 'spin') : 'cast', aoe_target: 'cast', projectile: stance === 'bow' && !d.item ? 'bow_release' : 'cast', beam: 'cast_channel', buff_self: 'cast', buff_area: 'cast', heal: 'cast', summon: 'summon', trap: 'pickup' }[sh.type] || 'cast';
    const cspd = 1 + (p.stats.cspd || 0) / 100, quick = ctx.tags.has('quick') && ctx.step >= 2;
    const castT = (d.cast_time || 0) / cspd * (quick ? 0.5 : 1);
    const SA = this.animFor(d); // the skill's own move with its weapon, an adapted move with any other
    const name = SA ? SA.anim : anim;
    const dur = (SA ? SA.dur : (Rig.DURATIONS[anim] || 0.5)) * (quick ? 0.7 : 1);
    if (castT > 0) { rig.play('cast_channel', castT, { hold: false }); p.casting = castT; }
    const rel = SA ? SA.release : (Rig.EVENTS[anim] ?? 0.4);
    const fire = castT + rel * dur;
    const animDur = !SA && anim === 'cast_channel' ? (sh.duration || dur) : sh.type === 'beam' && SA?.end ? Math.max(dur, (sh.duration || dur) / Math.max(0.2, SA.end - rel)) : dur;
    setTimeout(() => { if (!p.dead) rig.play(name, animDur, { hold: false, force: true }); }, castT * 1000);
    ctx.anim = SA; ctx.dur = dur;
    if (SA?.lunge && sh.type !== 'dash' && !MOVES.has(d.mech)) { // the body travels with the move (dash skills move in execute)
      const yaw0 = p.actor.yaw; setTimeout(() => { if (p.dead) return; const aim = g.aimPoint(), y = Math.atan2(aim.x - p.pos.x, aim.z - p.pos.z), t = Math.max(0.05, (SA.lungeLen || 0.2) * animDur);
        p.lunge = { v: new THREE.Vector3(Math.sin(y ?? yaw0), 0, Math.cos(y ?? yaw0)).multiplyScalar(SA.lunge / t), t }; }, (castT + (SA.lungeAt || 0) * animDur) * 1000);
    }
    // multi-hit moves: extra contact beats after the main hit (sparks, freeze, sound) so flurries read as flurries
    if (SA?.hits?.length > 1) SA.hits.forEach((f) => { if (Math.abs(f - rel) < 0.02) return; setTimeout(() => { if (p.dead) return; const y = p.actor.yaw, at = p.pos.clone().add(new THREE.Vector3(Math.sin(y), 0, Math.cos(y)).multiplyScalar(1.1)); const el = this.fxEl(d);
      g.vfx?.burst(at.setY(1.0), el, 0.6); if (this.wclass() === 'fist') g.vfx?.streak(p.pos, new THREE.Vector3(Math.sin(y), 0, Math.cos(y)), 1.7, el, 0.7, 0.16, 1.1); else g.vfx?.slash(p.pos, y, 1.8, 110, el, Math.random() < 0.5 ? 1 : -1, 0.24); g.sfx.skill('whoosh', el); if (g.targetsFor('player').some((e) => e.pos.distanceTo(at) < 1.6)) { g.sfx.skill('impact', el); g.hitStop(0.04); g.vfx?.impact(at, el, 0.8); } }, (castT + f * animDur) * 1000); });
    p.lockT = Math.max(p.lockT || 0, fire);
    const aimPt = g.aimPoint(); const yaw = Math.atan2(aimPt.x - p.pos.x, aimPt.z - p.pos.z);
    p.actor.yaw = yaw; p.actor.group.rotation.y = yaw;
    this.pending.push({ t: fire, run: () => this.execute(ctx, yaw, aimPt) });
    // wind-up: energy gathers at the hands, cast sound starts with the motion
    const fxe = this.fxEl(d); if (g.vfx) { if (fire >= 0.16 && sh.type !== 'counter' && sh.type !== 'trap') g.vfx.charge(p.pos, fxe, Math.max(0.16, fire * 0.92)); g.vfx.trailEl = fxe; g.vfx.trailT = castT + animDur + 0.25; }
    if (['aoe_target', 'projectile', 'beam', 'buff_self', 'buff_area', 'heal', 'summon'].includes(sh.type)) g.sfx.skill('cast', fxe); else if (fire > 0.35) g.sfx.skill('charge', fxe);
  }

  // native move when the skill's weapon is in hand (or it needs none); otherwise the same kind of move done with the held weapon
  animFor(d) {
    const own = SKILL_ANIMS[d.id] && ACTIONS[SKILL_ANIMS[d.id].anim] ? SKILL_ANIMS[d.id] : null;
    const reqs = [].concat(d.weapon_req || 'any'); if (d.item || reqs.includes('any') || reqs.includes('shield') || reqs.includes('summon_focus') || this.mastery(d)) return own;
    const t = d.shape.type, wc = this.wclass(), byW = RigLib.SKILL_ANIMS_BY_WEAPON?.[wc]?.[t];
    if (byW && ACTIONS[byW.anim]) return byW;
    const name = ADAPT[wc]?.[t]; if (!name || !ACTIONS[name]) return own;
    const src = Object.values(SKILL_ANIMS).find((e) => e.anim === name) || { anim: name, dur: ACTIONS[name].dur, release: ACTIONS[name].ev };
    return { ...src, counter: undefined };
  }

  // ---------- skill presentation: element per tree, sounds, effects ----------
  fxEl(d, hit) { const e = hit?.element || d.damage?.element; if (e && e !== 'neutral') return e; return { blade: 'steel', battle: 'fire', shot: 'steel', warden: 'steel', martial: 'fire', faith: 'holy', shadow: 'shadow', conjury: 'shadow', hunter: 'nature', guard: 'holy', arcana: 'storm' }[TREE_OF[d.id]] || 'neutral'; }
  skillFx(ctx, kind, at, extra = {}) {
    const g = this.g, v = g.vfx, sf = g.sfx, d = ctx.d, el = this.fxEl(d, extra.hit), big = ctx.tags.has('finisher') || extra.big, p = g.player;
    if (!v) return;
    const P = at || p.pos, yaw = extra.yaw ?? p.actor.yaw, fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), E = elemOf(el), tree = TREE_OF[d.id];
    const hitN = extra.hits ?? 0, power = big ? 1.6 : 1, shake = (s) => { g.shake = Math.max(g.shake || 0, s); }, ahead = (m) => P.clone().addScaledVector(fwd, m);
    // every layered recipe: core shape + glow echo + sparks + ground mark + light, and one bright impact frame per target
    if (extra.targets) for (const e of extra.targets) if (e?.pos) v.impact(FXV.set(e.pos.x, (e.pos.y || 0) + 1.0, e.pos.z), el, big ? 1.4 : 1, fwd);
    switch (kind) {
      case 'melee': { const R = (extra.range || 2.8) * 1.05, A = Math.min(320, extra.angle || 150), dir = ctx.step % 2 ? -1 : 1, fist = this.wclass() === 'fist' && A < 200;
        if (fist) { v.streak(P, fwd, R, el, 0.9, 0.2, 1.1); v.flash(ahead(R * 0.7).setY(1.1), el, 1.5 * power, 0.14); }
        else { v.slash(P, yaw, R, A, el, dir, big ? 0.42 : 0.32); v.after(0.05, () => v.slash(P, yaw, R * 0.78, A * 0.85, el, dir, 0.26, 0.7)); }
        if (big || A >= 200) v.slash(P, yaw + Math.PI, R * 0.9, 160, el, -dir, 0.4, 0.6);
        v.burst(ahead(1.1), el, 0.7 * power, { dir: fwd, spread: 0.9, up: 0.3 }); v.dust(ahead(0.5), 0.3, big ? 6 : 3, fwd);
        if (big) { v.decal(ahead(R * 0.6), 1.2, el, 2.2); shake(0.35); }
        sf.skill('whoosh', el, big); if (hitN) { sf.skill('impact', el, big); g.hitStop(big ? 0.09 : 0.05); g.flashLight(ahead(1.2), E.glow, big ? 8 : 5, 6); shake(big ? 0.6 : 0.25); } break; }
      case 'thrust': { const R = extra.range || 3, tip = ahead(R);
        v.streak(P, fwd, R + 0.6, el, 0.5, 0.26); v.streak(P, fwd, R + 0.9, 'steel', 0.14, 0.18, 0.92); v.flash(tip.clone().setY(1), el, 1.3 * power, 0.14, 0.6);
        v.burst(tip, el, power, { dir: fwd, spread: 0.6 }); v.dust(P, 0.3, 4, fwd.clone().negate());
        sf.skill('whoosh', el, true); if (hitN) { sf.skill('impact', el, big); g.hitStop(0.06); g.flashLight(tip, E.glow, 6, 6); shake(0.3); } break; }
      case 'dash': v.afterimage(p.actor, el, 5, 0.04); v.dust(P, 0.3, 7, fwd.clone().negate()); v.shockwave(P, 1.3, 'neutral', 0.28, 0.2); if (extra.range) v.streak(P, fwd, extra.range + 0.6, el, 0.7, 0.34, 0.2); sf.skill('dash', el); break;
      case 'dashEnd': v.shockwave(P, 2.2, el, 0.35); v.burst(P, el, power); v.dust(P, 0.6, 6); if (hitN) { v.decal(P, 1.2, el, 2); sf.skill('impact', el, big); g.hitStop(0.06); shake(0.5); g.flashLight(P, E.glow, 7, 6); } break;
      case 'aoe': { const R = extra.radius || 3;
        if (['blade', 'battle'].includes(tree)) { v.slash(P, yaw, R, 340, el, 1, 0.38); v.slash(P, yaw + 2, R * 0.75, 340, el, 1, 0.45, 0.6); }
        v.shockwave(P, R, el, 0.45); v.shockwave(P, R * 0.6, el, 0.3, 0.5); v.decal(P, R * 0.9, el); v.burst(P, el, 1.5 * power, { radius: R * 0.5, up: 0.9 });
        v.flash(FXV.set(P.x, 0.9, P.z), el, R * 1.1, 0.16); v.puff(P, { count: 10, color: E.smoke, speed: 3.2, up: 0.1, radius: R * 0.35, rim: true, life: 0.8, size: 13, opacity: el === 'frost' || el === 'holy' ? 0.25 : 0.4, y: 0.15 });
        if (el === 'holy' || el === 'storm') v.column(P, el, 6, R * 0.35, 0.45); if (el !== 'neutral' && el !== 'steel') v.linger(P, R * 0.75, el, el === 'frost' ? 2.4 : 1.6);
        g.flashLight(P, elemOfHex(el), 8, 7);
        sf.skill(el === 'neutral' || el === 'fire' && tree === 'martial' ? 'slam' : 'impact', el, true); shake(big ? 0.9 : 0.6); g.hitStop(hitN ? 0.08 : 0.03); break; }
      case 'target': { const R = extra.radius || 2.5;
        v.burst(P, el, 1.6 * power, { radius: R * 0.5, up: 1.1 }); v.shockwave(P, R, el, 0.4); v.shockwave(P, R * 0.55, el, 0.26, 0.5); v.decal(P, R, el); v.flash(FXV.set(P.x, 0.9, P.z), el, R * 1.2, 0.16);
        if (el === 'holy' || el === 'storm') v.column(P, el, 7, 0.55); else if (el === 'fire') v.column(P, el, 3.2, R * 0.45, 0.4); else if (el === 'frost') v.emit(P, { count: 18, color: '#ffffff', core: E.glow, speed: 1.2, up: 4, radius: R * 0.8, rim: true, life: 0.5, size: 4, grav: 9, y: 0.1 });
        v.puff(P, { count: 8, color: E.smoke, speed: 2.6, up: 0.15, radius: R * 0.3, rim: true, life: 0.8, size: 13, opacity: el === 'frost' || el === 'holy' ? 0.25 : 0.4, y: 0.15 });
        if (el !== 'neutral' && el !== 'steel') v.linger(P, R * 0.75, el, el === 'frost' ? 2.4 : 1.8);
        g.flashLight(P, elemOfHex(el), 9, 8); sf.skill('impact', el, true); shake(0.5); if (hitN) g.hitStop(0.05); break; }
      case 'shoot': { const wc = this.wclass(); v.handPoint(FXV); if (FXV.distanceTo(P) > 2.5) FXV.copy(P).setY(1.2); const muzzle = FXV.clone().addScaledVector(fwd, 0.25);
        v.flash(muzzle, el, wc === 'bow' ? 0.8 : 1.2, 0.12, wc === 'caster' ? 0.5 : 1); v.burst(P.clone().addScaledVector(fwd, 0.6), el, 0.5, { dir: fwd, spread: 0.4, y: 1.1 }); v.streak(P.clone().addScaledVector(fwd, 0.4), fwd, 1.8, el, 0.22, 0.16, 1.15);
        if (wc !== 'bow') v.shockwave(P, 1.1, el, 0.25, 0.15);
        sf.skill(wc === 'bow' ? 'volley' : wc === 'caster' ? 'cast' : 'whoosh', el, wc === 'blade'); if (wc === 'blade') v.slash(P, yaw, 1.6, 120, el, 1, 0.22); break; }
      case 'beam': v.glyph(P, 1.4, el, extra.dur || 1); v.beam(p, extra.len || 8, extra.width || 0.8, el, extra.dur || 1); v.shockwave(P, 1.6, el, 0.3, 0.2); g.flashLight(P, E.glow, 6, 6); sf.skill('beam', el); break;
      case 'buff': v.glyph(P, extra.radius || 1.6, el, 1.1); v.helix(P, el, 0.75, 2.1, 0.7); v.shockwave(P, (extra.radius || 1.6) * 1.1, el, 0.4, 0.15); v.flash(FXV.set(P.x, 1.2, P.z), el, 1.6, 0.25, 0.3);
        v.emit(P, { count: 30, color: E.glow, core: E.core, speed: 0.5, up: 1, rise: 2.2, radius: 1.2, life: 1.0, size: 5, grav: 0, y: 0.1 }); g.flashLight(P, E.glow, 5, 5); sf.skill('buff', el); break;
      case 'heal': v.glyph(P, 1.6, 'nature', 1.1); v.helix(P, 'nature', 0.7, 2.2, 0.8, '#7aff9a'); v.flash(FXV.set(P.x, 1.2, P.z), 'nature', 1.8, 0.3, 0.2); v.shockwave(P, 1.8, 'nature', 0.45, 0.15);
        v.emit(P, { count: 36, color: '#7aff9a', core: '#e8ffe8', speed: 0.4, up: 1, rise: 2.4, radius: 1.0, life: 1.1, size: 5, grav: 0, y: 0.1 }); g.flashLight(P, '#7aff9a', 5, 5); sf.skill('heal', el); break;
      case 'summon': v.glyph(P, 2.0, el, 1.4); v.column(P, el, 5, 0.9, 0.8); v.burst(P, el, 1.2, { up: 1.4 }); v.helix(P, el, 0.9, 2.4, 0.7); v.shockwave(P, 2.2, el, 0.4, 0.2); v.puff(P, { count: 8, color: E.smoke, speed: 1.6, radius: 0.6, life: 1.1, size: 15, opacity: 0.45, rise: 0.5 }); g.flashLight(P, E.glow, 7, 6); sf.skill('summon', el); break;
      case 'trap': v.glyph(P, 1.1, el, 0.8); v.dust(P, 0.5, 5); v.emit(P, { count: 10, color: E.glow, core: E.core, speed: 2, up: 1, life: 0.4, size: 4, grav: 6, y: 0.2 }); sf.skill('trap', el); break;
      case 'counter': v.shockwave(P, 1.6, 'holy', 0.3, 0.2); v.handPoint(FXV); v.flash(FXV, 'steel', 1.1, 0.16); v.emit(FXV, { count: 8, color: '#ffe08a', core: '#ffffff', speed: 3, up: 0.6, life: 0.25, size: 4, grav: 5, y: 0 }); sf.skill('counter', el); break;
    }
  }

  hitFor(ctx) {
    const d = ctx.d; if (!d.damage) return null; const k = this.scale(d, 'damage_base_and_ratio_k');
    let el = d.damage.element; if ((el === 'neutral' || !el) && ctx.imbue) el = ctx.imbue;
    const st = (d.status || []).map((s) => ({ ...s, chance: Math.min(1, pct(s.chance) + (ctx.setup ? 0.3 : 0) + (this.g.player.stats.mods.status_chance_pct || 0) / 100 + 0.05 * ((this.learned[d.id] || 1) - 1)) }));
    return { base: d.damage.base * k, scale: d.damage.scale, ratio: d.damage.ratio * k, element: el, statuses: st, knockback: d.knockback, mult: ctx.mult, skill: true };
  }

  execute(ctx, yaw, aimPt) {
    const g = this.g, p = g.player, cb = g.combat, d = ctx.d, sh = d.shape, hit = this.hitFor(ctx);
    const pos = p.pos.clone(); let hits = [];
    const rm = 1 + (p.stats.mods.range_pct || 0) / 100;
    // the skill's own mechanic (mechanics.js); undefined = also run the generic shape below
    const mr = d.mech ? runMech(this, ctx, yaw, aimPt) : undefined;
    if (mr === 'async') return; if (mr !== undefined) { this.resolve(ctx, mr); return; }
    switch (sh.type) {
      case 'melee_arc': hits = cb.arc(p, pos, yaw, sh.range * rm, sh.angle, hit, 'player'); this.skillFx(ctx, 'melee', pos, { hit, yaw, hits: hits.length, targets: hits, range: sh.range * rm, angle: sh.angle }); break;
      case 'thrust': hits = cb.arc(p, pos, yaw, sh.range * rm, Math.max(20, THREE.MathUtils.radToDeg(2 * Math.atan2(sh.width / 2, sh.range))), hit, 'player'); p.lunge = { v: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(6), t: 0.12 }; this.skillFx(ctx, 'thrust', pos, { hit, yaw, range: sh.range * rm, hits: hits.length, targets: hits }); break;
      case 'aoe_self': hits = hit ? cb.burst(pos, sh.radius, hit, 'player', hit.element, p) : []; if (!hit) this.statusArea(pos, sh.radius, d.status); this.skillFx(ctx, 'aoe', pos, { hit, radius: sh.radius, hits: hits.length, targets: hits }); break;
      case 'aoe_target': {
        const tgt = aimPt.clone(); const off = tgt.clone().sub(pos).setY(0); if (off.length() > (sh.cast_range || 12)) tgt.copy(pos).add(off.setLength(sh.cast_range || 12));
        if (d.item) cb.lob(pos, tgt, sh.delay || 0.4, ELCOL(d));
        const tele = cb.ring(tgt, sh.radius, ELCOL(d), (sh.delay || 0.4) + 0.1);
        this.pending.push({ t: sh.delay || 0.4, run: () => { let hs = []; if (hit) hs = cb.burst(tgt, sh.radius, hit, 'player', hit.element, p); this.skillFx(ctx, 'target', tgt, { hit, radius: sh.radius, hits: hs.length, targets: hs }); this.statusArea(tgt, sh.radius, d.status, ctx.setup); this.resolve(ctx, hs.length ? hs : (hit ? [] : null)); void tele; } });
        return;
      }
      case 'projectile': {
        const n = sh.count || 1, spread = THREE.MathUtils.degToRad(sh.spread || 0);
        const bow = d.look ? d.look === 'arrow' : this.wclass() === 'bow' && !d.item, pk = d.look || 'bolt', heavy = false; let landed = 0; this.skillFx(ctx, 'shoot', pos, { hit, yaw }); // a skill keeps its own look whatever weapon is held
        for (let k = 0; k < n; k++) { const a = yaw + (n > 1 ? spread * (k / (n - 1) - 0.5) : 0);
          cb.projectile(p, pos, new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), { speed: (sh.speed || 16) * (1 + (p.stats.mods.projectile_speed_pct || 0) / 100), range: (sh.range || 14) * rm, pierce: sh.pierce || 0, homing: sh.homing, arrow: bow, kind: pk, heavy, onHit: () => { if (!landed++) this.resolve(ctx, [1]); } }, hit || { base: 0, ratio: 0, statuses: d.status }, 'player'); }
        this.pending.push({ t: 0.9, run: () => { if (!landed) this.resolve(ctx, []); } });
        return;
      }
      case 'dash': {
        const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)); const dist = sh.distance || 4;
        p.lunge = { v: dir.clone().multiplyScalar(dist / 0.2), t: 0.2 }; p.iframes = Math.max(p.iframes, 0.2); this.skillFx(ctx, 'dash', pos, { hit, yaw, range: dist });
        setTimeout(() => this.skillFx(ctx, 'dashEnd', this.g.player.pos.clone(), { hit, yaw, hits: hits.length, targets: hits }), 210);
        if (hit && sh.hit_width > 0) for (const e of g.targetsFor('player')) { const rel = e.pos.clone().sub(pos); const along = rel.dot(dir); if (along > -0.3 && along < dist + 0.5 && rel.clone().sub(dir.clone().multiplyScalar(along)).length() < sh.hit_width / 2 + 0.4) if (cb.strike(p, e, hit)) hits.push(e); }
        break;
      }
      case 'beam': {
        const beam = cb.beam(p, yaw, sh, hit, 'player'); this.skillFx(ctx, 'beam', pos, { hit, dur: sh.duration || 1, len: sh.length || 8, width: sh.width || 0.8 }); this.pending.push({ t: sh.duration || 1, run: () => this.resolve(ctx, beam.hits.size ? [...beam.hits] : []) }); return;
      }
      case 'buff_self': case 'buff_area': {
        const k = this.scale(d, 'buff_and_toggle_stat_k'); const stats = Object.fromEntries(Object.entries(sh.stats || {}).map(([a, v]) => [a, typeof v === 'number' ? v * k : v]));
        this.buffs.push({ id: d.id, stats, t: sh.duration > 0 ? sh.duration : 10 }); this.applyPlayerStats(); this.skillFx(ctx, 'buff', pos, { radius: sh.radius || 1.6 }); hits = null; break;
      }
      case 'heal': { const amt = sh.amount * this.scale(d, 'heal_amount_k') * (1 + (p.stats.mods.heal_power_pct || 0) / 100) + 0.25 * p.stats.matk; p.hp = Math.min(p.stats.maxhp, p.hp + amt); delete p.status?.bleeding; cb.text(p, '+' + Math.round(amt), '#7aff9a'); this.skillFx(ctx, 'heal', pos); if (sh.radius > 0) for (const s of this.summons) s.hp = Math.min(s.maxhp, s.hp + amt); hits = null; break; }
      case 'summon': { const cap = (data.stats.caps?.summon_cap_base || 2) + Math.floor(p.stats.mods.summon_cap || 0); this.skillFx(ctx, 'summon', pos.clone().add(new THREE.Vector3(Math.sin(yaw) * 1.5, 0, Math.cos(yaw) * 1.5))); for (let k = 0; k < (sh.count || 1); k++) g.spawnSummon(sh.entity, (sh.duration || 30) * this.scale(d, 'summon_duration_k') * (1 + (p.stats.mods.summon_duration_pct || 0) / 100), cap); hits = null; break; }
      case 'trap': { const cap = (data.stats.caps?.trap_cap_base || 2) + Math.floor(p.stats.mods.trap_cap || 0); g.placeTrap(pos, sh, hit, d.status, cap); this.skillFx(ctx, 'trap', pos); hits = null; break; }
      case 'counter': this.skillFx(ctx, 'counter', pos); p.counter = { t: sh.window || 0.35, hit, on: sh.on_success || {}, ctx }; p.blocking = true; hits = null; break;
    }
    this.resolve(ctx, hits);
  }

  statusArea(pos, r, statuses, setup) { for (const e of this.g.targetsFor('player')) if (e.pos.distanceTo(pos) < r + 0.3) for (const s of statuses || []) if (Math.random() < pct(s.chance) + (setup ? 0.3 : 0)) this.g.combat.apply(e, s.id, s.duration, s.stacks); }

  // a step resolved: open the chain window, apply on-hit tags
  resolve(ctx, hits) {
    const ch = ctx.chain, p = this.g.player; if (this.chain !== ch) return;
    const n = hits ? hits.length : 0; const damaging = hits !== null;
    if (ctx.tags.has('rewind') && n && ch.prevKey) { this.cds[ch.prevKey] = (this.cds[ch.prevKey] || 0) * 0.6; }
    if (ctx.tags.has('echo') && n && ctx.prev?.status?.length) for (const e of hits) if (e.pos) for (const s of ctx.prev.status) if (Math.random() < pct(s.chance) * 0.5) this.g.combat.apply(e, s.id, s.duration);
    if (ctx.tags.has('leech') && n) { const h = Math.min(0.12, 0.03 * (ctx.step - 1)) * 40; p.hp = Math.min(p.stats.maxhp, p.hp + h); }
    ch.prevKey = this.cdKey(ctx.d);
    ch.window = damaging && !n ? 0.8 : 1.6 + (p.stats.mods.chain_window_s || 0) + (ch.opener && ctx.step === 1 ? 0.4 : 0);
    ch.basicExt = false;
    if (ctx.tags.has('finisher')) this.endChain();
    this.g.hud.chainChanged();
  }
  endChain() {
    const ch = this.chain; if (!ch) return; const p = this.g.player;
    if (ch.steps >= 3) { p.mp = Math.min(p.stats.maxmp, p.mp + 4 * ch.steps); for (const k of ch.list) if (!k.startsWith('item:') && this.cds[k] > 0) this.cds[k] = Math.max(0, this.cds[k] - ch.steps); this.g.hud.toast(`Chain x${ch.steps} — Afterglow`, 'chain'); }
    if (ch.reserve > 0) { if (p.mp >= ch.reserve) p.mp -= ch.reserve; else { p.mp = 0; this.g.combat.apply(p, 'weakened', 4); } }
    p.ward = 0; this.chain = null; this.g.hud.chainChanged();
  }
  basicLanded() { const ch = this.chain; if (ch && ch.window > 0 && ch.window < 50 && !ch.basicExt) { ch.window += 0.5; ch.basicExt = true; } }
  interrupt() { if (this.chain && !(this.g.player.ward > 0)) this.endChain(); }

  update(dt) {
    for (const k in this.cds) if (this.cds[k] > 0) this.cds[k] -= dt;
    for (let i = this.buffs.length - 1; i >= 0; i--) if ((this.buffs[i].t -= dt) <= 0) { this.buffs.splice(i, 1); this.applyPlayerStats(); }
    const p = this.g.player;
    for (const id of this.toggles) { p.mp -= (SK[id].shape.mp_drain || 1) * dt; if (p.mp <= 0) { p.mp = 0; this.toggles.delete(id); this.applyPlayerStats(); } }
    for (let i = this.pending.length - 1; i >= 0; i--) { const q = this.pending[i]; q.t -= dt; if (q.t <= 0) { this.pending.splice(i, 1); q.run(); } }
    if (this.chain && this.chain.window < 50) { this.chain.window -= dt; if (this.chain.window <= 0) this.endChain(); }
  }

  save() { return { level: this.level, xp: this.xp, sp: this.sp, statPts: this.statPts, attrs: this.attrs, learned: this.learned, hotbar: this.hotbar, belt: this.belt }; }
  load(s) { Object.assign(this, { level: s.level, xp: s.xp, sp: s.sp, statPts: s.statPts, attrs: s.attrs, learned: s.learned, hotbar: s.hotbar });
    this.belt = s.belt || [null, null, null, null];
    // older saves kept potions on the skill bar: move them to the belt
    this.hotbar = this.hotbar.map((h) => { if (h?.kind === 'item') { const f = this.belt.indexOf(null); if (f >= 0 && !this.belt.includes(h.id)) this.belt[f] = h.id; return null; } return h; }); }
}
const ELCOL = (d) => ({ fire: '#ff7a2a', frost: '#8ae0ff', storm: '#c8a8ff', holy: '#ffe08a', shadow: '#a86aff' })[d.damage?.element] || (d.status?.[0]?.id === 'oiled' ? '#b89a4a' : '#f2ead8');
export { ELEMS, TREE_OF };
