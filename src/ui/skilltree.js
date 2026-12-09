// Skill tree window: pannable node graph per tree, big icons, short info card with expandable details, drag skills onto the hotbar.
import { SKILLS, SKILL_DATA, TREE_OF } from '../game/skills.js';

const iconMods = import.meta.glob('../data/skill_icons.json', { eager: true });
const ICONS = Object.values(iconMods)[0]?.default || null;
const cache = new Map();
export function skillIcon(s) {
  const hint = s.icon_hint; if (!ICONS?.icons?.[hint]) return null;
  if (cache.has(hint)) return cache.get(hint);
  const rows = ICONS.icons[hint], c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d');
  rows.forEach((r, y) => [...r].forEach((ch, x) => { const col = ICONS.palette[ch]; if (col && ch !== '.') { g.fillStyle = col; g.fillRect(x, y, 1, 1); } }));
  const u = c.toDataURL(); cache.set(hint, u); return u;
}
const TREE_COL = { wanderer: '#c8b89a', blade: '#e8e0d0', guard: '#9ab0c8', shot: '#b8d88a', arcana: '#8ab8ff', faith: '#ffe08a', martial: '#ff9a6a', shadow: '#b07aff', conjury: '#7ad8c8', battle: '#ff6a6a', hunter: '#a8c86a' };
export function skillVisual(s, cls = '') {
  const u = skillIcon(s); const col = TREE_COL[TREE_OF[s.id]] || '#e8dcc0';
  if (u) return `<img class="sicon ${cls}" src="${u}" style="--c:${col}">`;
  const ab = s.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `<b class="badge ${cls}" style="--c:${col}">${ab}</b>`;
}
export const ROLES = [
  ['mobility', 'Mobility', '#7ad8ff'], ['cc', 'Crowd control', '#c8a8ff'], ['damage', 'Damage', '#ff8a6a'], ['burst', 'Burst', '#ff4a4a'],
  ['poke', 'Poke / ranged', '#b8d88a'], ['aoe', 'Area', '#ffb84a'], ['sustain', 'Sustain / regen', '#7aff9a'], ['defense', 'Defense', '#9ab0c8'],
  ['buff', 'Buff', '#ffe08a'], ['summon', 'Summon', '#7ad8c8'], ['passive', 'Passive', '#c8b89a'],
];
const ROLE_COL = Object.fromEntries(ROLES.map(([k, , c]) => [k, c]));
const ROLE_NAME = Object.fromEntries(ROLES.map(([k, n]) => [k, n]));
const CC = ['stunned', 'frozen', 'chilled', 'slowed', 'shocked', 'blinded', 'weakened'];
export function rolesOf(s) {
  const r = new Set(); const sh = s.shape?.type, st = (s.status || []).map((x) => x.id), k = s.shape?.stats || {}, tags = s.combo_tags || [];
  const has = (...keys) => keys.some((x) => (k[x] || 0) !== 0);
  if (s.type === 'passive') r.add('passive');
  if (sh === 'dash' || has('move_speed_pct', 'dodge_iframes_s', 'dodge_stamina_cost_pct', 'sprint_stamina_cost_pct') || /blink|vault|step|leap|roll/i.test(s.name + ' ' + s.icon_hint)) r.add('mobility');
  if (st.some((x) => CC.includes(x)) || s.knockback > 0 || s.pull > 0 || sh === 'trap' || sh === 'counter') r.add('cc');
  if (s.damage && s.type !== 'passive') r.add('damage');
  if (has('atk_pct', 'matk_pct', 'crit_pct', 'crit_dmg_pct', 'armor_pierce_pct', 'finisher_dmg_pct') && s.type === 'passive') r.add('damage');
  if (s.damage && ((s.damage.ratio || 0) >= 1.4 || tags.includes('finisher') || tags.includes('surge'))) r.add('burst');
  if ((sh === 'projectile' && (s.shape.range || 14) >= 11) || sh === 'beam') r.add('poke');
  if (s.damage && (sh === 'aoe_self' || sh === 'aoe_target' || sh === 'beam' || (sh === 'melee_arc' && s.shape.angle >= 120) || (sh === 'projectile' && (s.shape.count || 1) > 1))) r.add('aoe');
  if (sh === 'heal' || tags.includes('leech') || has('hp_regen_per_s', 'mp_regen_per_s', 'stamina_regen_pct', 'max_hp_pct', 'mp_on_basic_hit', 'mp_on_kill', 'heal_power_pct')) r.add('sustain');
  if (sh === 'counter' || tags.includes('ward') || has('def_pct', 'block_dmg_reduction_pct', 'status_resist_pct', 'knockback_resist_pct') || (k.dmg_taken_pct || 0) < 0) r.add('defense');
  if ((sh === 'buff_self' || sh === 'buff_area' || sh === 'toggle') && s.type !== 'passive') r.add('buff');
  if (sh === 'summon' || has('summon_dmg_pct', 'summon_hp_pct', 'summon_cap')) r.add('summon');
  return [...r];
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const NODE = 88, GAPX = 150, GAPY = 118;

function summary(s) {
  if (s.type === 'passive') return 'Passive · always on';
  const parts = [{ melee_arc: 'Sweep', thrust: 'Thrust', projectile: 'Shot', aoe_self: 'Burst around you', aoe_target: 'Burst at target', dash: 'Dash', beam: 'Beam', buff_self: 'Self buff', buff_area: 'Area buff', heal: 'Heal', summon: 'Summon', trap: 'Trap', counter: 'Counter', toggle: 'Toggle' }[s.shape.type] || s.shape.type];
  if (s.damage?.element && s.damage.element !== 'neutral') parts.push(s.damage.element);
  if (s.mp_cost) parts.push(s.mp_cost + ' MP'); if (s.cooldown) parts.push(s.cooldown + 's');
  return parts.join(' · ');
}

export class SkillTree {
  constructor(hud) {
    this.hud = hud; this.g = hud.g; this.tree = 'wanderer'; this.sel = null; this.more = false; this.pan = {}; this.zoom = 1;
    this.root = document.getElementById('skills');
    this.role = null;
    this.root.innerHTML = `<div id="stTabs"></div><div id="stRoles"></div><div id="stView"><div id="stCanvas"><svg id="stLines"></svg><div id="stNodes"></div></div><div id="stHint">Drag to pan · drag a skill onto the hotbar · scroll to zoom</div></div><div id="stCard"></div>`;
    this.view = this.root.querySelector('#stView'); this.canvas = this.root.querySelector('#stCanvas');
    let drag = null;
    this.view.addEventListener('pointerdown', (e) => { if (e.target.closest('.node') || this.role) return; drag = { x: e.clientX, y: e.clientY, p: { ...this.cur() } }; this.view.setPointerCapture(e.pointerId); });
    this.view.addEventListener('pointermove', (e) => { if (!drag) return; this.pan[this.tree] = { x: drag.p.x + e.clientX - drag.x, y: drag.p.y + e.clientY - drag.y }; this.applyPan(); });
    this.view.addEventListener('pointerup', () => { drag = null; });
    this.view.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = Math.min(1.6, Math.max(0.6, this.zoom - Math.sign(e.deltaY) * 0.1)); this.applyPan(); }, { passive: false });
  }
  cur() { return this.pan[this.tree] || { x: 40, y: 30 }; }
  applyPan() { const p = this.cur(); this.canvas.style.transform = `translate(${p.x}px, ${p.y}px) scale(${this.zoom})`; }

  layout(T) {
    const byRank = {}; for (const s of T.skills) (byRank[s.unlock.tree_rank] ||= []).push(s);
    const pos = {}; const ranks = Object.keys(byRank).map(Number).sort();
    const maxRows = Math.max(...ranks.map((r) => byRank[r].length));
    ranks.forEach((r, ci) => {
      // order: actives first then passives, prereq parents stay near children
      const list = byRank[r].sort((a, b) => (a.type === 'passive') - (b.type === 'passive'));
      const off = (maxRows - list.length) * GAPY / 2;
      list.forEach((s, ri) => { pos[s.id] = { x: ci * GAPX * 1.55, y: off + ri * GAPY }; });
    });
    return { pos, w: ranks.length * GAPX * 1.55, h: maxRows * GAPY };
  }

  render() {
    const sk = this.g.skills; const T = SKILL_DATA.trees.find((t) => t.id === this.tree);
    this.root.querySelector('#stTabs').innerHTML = SKILL_DATA.trees.map((t) => {
      const spent = sk.treeSpent(t.id); const rep = t.skills.find((s) => s.type === 'active') || t.skills[0];
      return `<button class="${t.id === this.tree ? 'on' : ''}" data-t="${t.id}" style="--c:${TREE_COL[t.id]}">${skillVisual(rep, 'tab')}<span>${esc(t.name)}</span>${spent ? `<small>${spent}</small>` : ''}</button>`;
    }).join('') + `<div class="spbox">${sk.sp} <small>SKILL PTS</small></div>`;
    this.root.querySelectorAll('#stTabs button').forEach((b) => (b.onclick = () => { this.tree = b.dataset.t; this.role = null; this.sel = null; this.render(); }));
    const all = SKILL_DATA.trees.flatMap((t) => t.skills);
    this.root.querySelector('#stRoles').innerHTML = `<span class="lbl">Find by role</span>` + ROLES.map(([k, n, c]) => `<button class="${this.role === k ? 'on' : ''}" data-r="${k}" style="--c:${c}">${n} <small>${all.filter((s) => rolesOf(s).includes(k)).length}</small></button>`).join('');
    this.root.querySelectorAll('#stRoles button').forEach((b) => (b.onclick = () => { this.role = this.role === b.dataset.r ? null : b.dataset.r; this.sel = null; this.render(); }));
    if (this.role) { this.renderRole(all); return; }
    this.root.querySelector('#stView').classList.remove('rolemode');
    const { pos, w, h } = this.layout(T);
    const svg = this.root.querySelector('#stLines'); svg.setAttribute('width', w + NODE); svg.setAttribute('height', h + NODE);
    let lines = '';
    for (const s of T.skills) for (const p of s.unlock.prereq || []) if (pos[p]) {
      const a = pos[p], b = pos[s.id]; const on = (sk.learned[p] || 0) >= (SKILL_DATA.progression.prereq_min_level || 1);
      lines += `<path d="M${a.x + NODE} ${a.y + NODE / 2} C${a.x + NODE + 50} ${a.y + NODE / 2}, ${b.x - 50} ${b.y + NODE / 2}, ${b.x} ${b.y + NODE / 2}" class="${on ? 'on' : ''}"/>`;
    }
    const ranks = [...new Set(T.skills.map((s) => s.unlock.tree_rank))].sort();
    ranks.forEach((r, i) => { const need = SKILL_DATA.progression.tree_rank_sp_required?.[r] || 0; lines += `<text x="${i * GAPX * 1.55 + NODE / 2}" y="-8" text-anchor="middle" class="${sk.treeSpent(T.id) >= need ? 'on' : ''}">RANK ${r}${need ? ` · ${need} SP` : ''}</text>`; });
    svg.innerHTML = lines;
    this.root.querySelector('#stNodes').innerHTML = T.skills.map((s) => {
      const L = sk.learned[s.id] || 0, lock = sk.lockReason(s.id), p = pos[s.id];
      const state = L ? (L >= s.level_max ? 'max' : 'have') : lock ? 'locked' : 'ready';
      const pips = Array.from({ length: s.level_max }, (_, i) => `<i class="${i < L ? 'f' : ''}"></i>`).join('');
      return `<div class="node ${state} ${s.type} ${this.sel === s.id ? 'sel' : ''} ${sk.reqMet(s) ? '' : 'noweap'}" data-id="${s.id}" style="left:${p.x}px;top:${p.y}px">${skillVisual(s, 'big')}<div class="pips">${pips}</div><span>${esc(s.name)}</span>${state === 'ready' && sk.sp >= (s.unlock.sp_per_level || 1) ? '<b class="plus">+</b>' : ''}</div>`;
    }).join('');
    this.root.querySelectorAll('.node').forEach((n) => this.bindNode(n));
    if (!this.pan[this.tree]) { const vw = this.view.clientWidth, vh = this.view.clientHeight; this.zoom = Math.max(0.55, Math.min(1.25, (vh - 40) / (h + NODE + 60), (vw - 40) / (w + NODE))); this.pan[this.tree] = { x: Math.max(20, (vw - (w + NODE) * this.zoom) / 2), y: 10 }; }
    this.applyPan(); this.renderCard();
  }

  renderRole(all) {
    const sk = this.g.skills; const list = all.filter((s) => rolesOf(s).includes(this.role));
    this.root.querySelector('#stLines').innerHTML = '';
    const view = this.root.querySelector('#stView'); view.classList.add('rolemode');
    this.canvas.style.transform = 'none';
    this.root.querySelector('#stNodes').innerHTML = `<h3 style="color:${ROLE_COL[this.role]}">${ROLE_NAME[this.role]} · ${list.length} skills across all trees</h3><div class="rgrid">` + list.map((s) => {
      const L = sk.learned[s.id] || 0, lock = sk.lockReason(s.id); const state = L ? 'have' : lock ? 'locked' : 'ready';
      const T = SKILL_DATA.trees.find((t) => t.id === TREE_OF[s.id]);
      return `<div class="node rnode ${state} ${s.type} ${this.sel === s.id ? 'sel' : ''} ${sk.reqMet(s) ? '' : 'noweap'}" data-id="${s.id}">${skillVisual(s, 'big')}<span>${esc(s.name)}</span><small style="color:${TREE_COL[T.id]}">${esc(T.name)}</small></div>`;
    }).join('') + '</div>';
    this.root.querySelectorAll('.node').forEach((n) => this.bindNode(n));
    this.renderCard();
  }

  bindNode(n) {
    const id = n.dataset.id; let start = null, ghost = null;
    n.onpointerdown = (e) => { start = { x: e.clientX, y: e.clientY }; n.setPointerCapture(e.pointerId); };
    n.onpointermove = (e) => {
      if (!start) return; const s = SKILLS[id];
      if (!ghost && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8 && this.g.skills.learned[id] && s.type !== 'passive') { ghost = document.createElement('div'); ghost.className = 'dragGhost'; ghost.innerHTML = skillVisual(s, 'big'); document.body.appendChild(ghost); document.body.classList.add('dragging'); }
      if (ghost) { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; const over = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList?.contains('hs')); document.querySelectorAll('.hs').forEach((h) => h.classList.toggle('drop', h === over)); }
    };
    n.onpointerup = (e) => {
      if (ghost) { const over = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.classList?.contains('hs')); ghost.remove(); ghost = null; document.body.classList.remove('dragging'); document.querySelectorAll('.hs').forEach((h) => h.classList.remove('drop'));
        if (over) { this.g.skills.hotbar[+over.dataset.i] = { kind: 'skill', id }; this.hud.toast(`Slot ${+over.dataset.i + 1}: ${SKILLS[id].name}`); this.g.sfx.tone(660, 0.06, 0.06); } }
      else if (start) { this.sel = id; this.more = false; if (this.role) this.render(); else { this.tree = TREE_OF[id] || this.tree; this.render(); } }
      start = null;
    };
  }

  renderCard() {
    const card = this.root.querySelector('#stCard'); const sk = this.g.skills;
    if (!this.sel) {
      const T = SKILL_DATA.trees.find((t) => t.id === this.tree);
      card.innerHTML = `<h2 style="color:${TREE_COL[T.id]}">${esc(T.name)}</h2><p class="lead">${esc(T.fantasy || '')}</p><p class="hint">Tap a skill to see it. Glowing <b>+</b> = you can learn it now.</p>${this.attrsHTML()}`;
      this.bindAttrs(card); return;
    }
    const s = SKILLS[this.sel], L = sk.learned[s.id] || 0, lock = sk.lockReason(s.id), met = sk.mastery(s);
    const req = s.weapon_req === 'any' ? '<span class="tag ok">Any weapon</span>' : `<span class="tag ${met ? 'ok' : 'mastery'}" title="Works with any weapon. With this weapon: +15% damage, -15% cooldown, signature move">${met ? '★ Mastery: ' : 'Best with '}${[].concat(s.weapon_req).map((w) => w.replace('_', ' ')).join(' / ')}</span>`;
    const tagInfo = (s.combo_tags || []).map((t) => `<li><b>${t}</b> — ${esc(SKILL_DATA.combo.tags.find((x) => x.id === t)?.effect || '')}</li>`).join('');
    const nums = [];
    if (s.damage) nums.push(`Damage ${s.damage.base} + ${s.damage.ratio}× ${s.damage.scale.toUpperCase()}${s.damage.element !== 'neutral' ? ' (' + s.damage.element + ')' : ''}`);
    for (const st of s.status || []) nums.push(`${st.chance > 1 ? st.chance : Math.round(st.chance * 100)}% ${st.id} for ${st.duration}s`);
    if (s.shape?.stats) nums.push(Object.entries(s.shape.stats).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v > 0 ? '+' : ''}${v}${s.type === 'passive' ? '/lv' : ''}`).join(', '));
    if (s.shape?.radius) nums.push(`Radius ${s.shape.radius}m`); if (s.shape?.range) nums.push(`Range ${s.shape.range}m`);
    if (s.cast_time) nums.push(`Cast ${s.cast_time}s`); if (s.stamina_cost) nums.push(`${s.stamina_cost} stamina`);
    card.innerHTML = `<div class="chead">${skillVisual(s, 'huge')}<div><h2>${esc(s.name)}</h2><div class="lv">Level ${L} / ${s.level_max}</div></div></div>
      <p class="lead">${esc(summary(s))}</p>${req} ${rolesOf(s).map((r) => `<span class="rtag" style="--c:${ROLE_COL[r]}">${ROLE_NAME[r]}</span>`).join(' ')}
      <p class="short">${esc(s.desc)}</p>
      <button class="more" id="stMore">${this.more ? '▴ Less' : '▾ Details'}</button>
      ${this.more ? `<ul class="nums">${nums.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>${tagInfo ? `<p class="hint">Chain tags</p><ul class="tags">${tagInfo}</ul>` : ''}` : ''}
      <div class="cact">${lock ? `<div class="why">${esc(lock)}</div>` : `<button class="learn" id="stLearn">${L ? 'UPGRADE' : 'LEARN'} <small>${s.unlock.sp_per_level || 1} SP</small></button>`}</div>
      ${L && s.type !== 'passive' ? `<p class="hint">Drag the icon to the hotbar, or tap a slot:</p><div class="slots">${[0, 1, 2, 3, 4, 5].map((k) => `<button data-k="${k}" class="${sk.hotbar[k]?.id === s.id ? 'on' : ''}">${k + 1}</button>`).join('')}</div>` : ''}`;
    card.querySelector('#stMore').onclick = () => { this.more = !this.more; this.renderCard(); };
    const lb = card.querySelector('#stLearn'); if (lb) lb.onclick = () => { if (sk.learn(s.id)) { if (sk.learned[s.id] === 1 && s.type !== 'passive') { const f = sk.hotbar.findIndex((h) => !h); if (f >= 0) sk.hotbar[f] = { kind: 'skill', id: s.id }; } this.g.onLearn(); this.render(); } };
    card.querySelectorAll('.slots button').forEach((b) => (b.onclick = () => { sk.hotbar[+b.dataset.k] = { kind: 'skill', id: s.id }; this.renderCard(); }));
  }
  attrsHTML() {
    const sk = this.g.skills, st = this.g.player.stats; const tip = { might: 'Sword & greatsword power', mind: 'Magic power and MP', vigor: 'Health and defense', agility: 'Attack speed and stamina', focus: 'Bow power, crits, casting speed' };
    return `<div class="attrs"><h3>Attributes ${sk.statPts ? `<span class="pts">${sk.statPts} pts</span>` : ''}</h3>${Object.entries(sk.attrs).map(([k, v]) => `<div class="attr" title="${tip[k]}"><span>${k}</span><em>${v}</em>${sk.statPts ? `<button data-attr="${k}">+</button>` : ''}<small>${tip[k]}</small></div>`).join('')}
      <p class="statsum">HP ${st.maxhp} · MP ${st.maxmp} · ATK ${Math.round(st.atk)} · MATK ${Math.round(st.matk)} · DEF ${Math.round(st.def)}</p></div>`;
  }
  bindAttrs(el) { el.querySelectorAll('[data-attr]').forEach((b) => (b.onclick = () => { this.g.skills.raise(b.dataset.attr); this.renderCard(); })); }
}
