// Bag screen: paper-doll equipment, big-icon bag grid with category tabs, item card with compare,
// drag & drop (bag <-> equipment <-> container <-> hotbar), double-click / right-click quick actions.
import { ITEMS, SLOTS } from '../game/items.js';
import { power as gpower, rarityOf, levelOf, nameOf, affixLines, itemStats, isGear, upgradeCost, UP_CHANCE, salvageYield, gearScore } from '../game/loot.js';
import { iconURL } from './hud.js';

const ICON_DATA = Object.values(import.meta.glob('../data/item_icons.json', { eager: true, import: 'default' }))[0];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const icache = new Map();
function lighten(hex, k) { const n = parseInt(hex.slice(1), 16); const f = (v) => Math.round(v + (255 - v) * k); return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`; }
// painted per-item icons (public/assets/icons/<id>.png, listed in data/icon_files.json); pixel-map icons as fallback
const ICON_FILES = new Set(Object.values(import.meta.glob('../data/icon_files.json', { eager: true, import: 'default' }))[0] || []);
export function itemIcon(it) {
  if (!it) return ''; if (ICON_FILES.has(it.id)) return `assets/icons/${it.id}.png`;
  const key = it.icon + it.color + it.color2; if (icache.has(key)) return icache.get(key);
  const map = ICON_DATA?.icons?.[it.icon] || ICON_DATA?.icons?.misc;
  if (!map) return iconURL(it.icon, it.color);
  const pal = { ...ICON_DATA.palette, 1: it.color || '#8a7a6a', 2: it.color2 || '#4a4038', 3: lighten(it.color || '#8a7a6a', 0.35) };
  const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d');
  map.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.' && pal[ch]) { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); } }));
  const u = c.toDataURL(); icache.set(key, u); return u;
}

const SLOT_LAYOUT = ['charm', 'head', 'cape', 'main', 'body', 'sub', 'hands', 'legs', 'feet'];
const SLOT_NAME = { main: 'Weapon', sub: 'Off-hand', head: 'Head', body: 'Body', hands: 'Hands', legs: 'Legs', feet: 'Feet', cape: 'Cape', charm: 'Charm' };
const TABS = [['all', 'ALL'], ['gear', 'WEAPONS'], ['wear', 'ARMOR'], ['use', 'USE'], ['mat', 'OTHER']];
const CAT = (it) => it.type === 'weapon' ? 'gear' : (it.type === 'armor' || it.type === 'clothing' || it.type === 'accessory') ? 'wear' : (it.use || it.throw || it.tool || it.type === 'skill_tome') ? 'use' : 'mat';
const RANK = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4 };
const hotbarable = (it) => !!(it.use || it.throw || it.tool);
const power = (e) => gpower(e);

export class InventoryUI {
  constructor(hud) {
    this.hud = hud; this.g = hud.g; this.tab = 'all'; this.sel = null; this.container = null; this.drag = null;
    const el = $('inv'); el.innerHTML = `
      <div class="ivDoll"><h3>EQUIPPED</h3><div id="ivSlots"></div><div id="ivStats"></div></div>
      <div class="ivBag"><div class="ivHead"><h3>BAG</h3><div id="ivTabs">${TABS.map(([k, l]) => `<button data-t="${k}">${l}</button>`).join('')}</div><button id="ivSort" title="Sort">SORT</button></div>
        <div class="ivWeight"><div><i id="ivWbar"></i></div><span id="ivWt"></span><span id="ivCoins"></span></div>
        <div id="ivGrid" class="ivGrid"></div>
        <p class="ivHint">Click: select · Double-click or right-click: equip / use · Drag onto a slot, the hotbar, or a chest</p></div>
      <div class="ivSide"><div id="ivCont"><div class="ivHead"><h3 id="ivContName">CHEST</h3><button id="ivTakeAll">TAKE ALL</button></div><div id="ivContGrid" class="ivGrid small"></div></div><div id="ivCard"></div></div>
      <button id="ivClose" title="Close (B / Esc)">✕</button>
      <div id="ivTip"></div>`;
    $('ivTabs').onclick = (e) => { const t = e.target.dataset.t; if (t) { this.tab = t; this.render(); } };
    $('ivSort').onclick = () => { this.sort(); this.render(); };
    $('ivTakeAll').onclick = () => this.hud.takeAll();
    $('ivClose').onclick = () => this.hud.closeAll();
    // drop targets that never re-render: bag grid / container grid / hotbar
    this.dropZone($('ivGrid'), (d) => { if (d.where === 'eq') this.g.unequip(d.i); else if (d.where === 'cont') this.act('take', d); });
    this.dropZone($('ivContGrid'), (d) => { if (d.where === 'mine' && this.container) { const e = this.g.inv.take(d.i, this.g.inv.items[d.i].qty); this.g.dropEntry(e, this.container); } });
    document.querySelectorAll('#hotbar .hs').forEach((hs) => this.dropZone(hs, () => this.hud.toast('Potions and bombs go on the belt (Q R F G) on the right'), true));
    document.querySelectorAll('#belt .hs').forEach((hs) => this.dropZone(hs, (d) => { const e = this.entry(d); const it = e && ITEMS[e.id]; if (!it || !hotbarable(it)) return this.hud.toast('Only usable items go on the belt'); const k = +hs.dataset.i - 6; const b = this.g.skills.belt; const old = b.indexOf(e.id); if (old >= 0) b[old] = null; b[k] = e.id; this.hud.toast(`${it.name} → ${'QRFG'[k]}`); }, true));
    addEventListener('mousemove', (e) => { const t = $('ivTip'); if (t.style.display === 'block') { t.style.left = Math.min(innerWidth - t.offsetWidth - 8, e.clientX + 18) + 'px'; t.style.top = Math.min(innerHeight - t.offsetHeight - 8, e.clientY + 14) + 'px'; } });
  }

  open(container) { this.container = container; this.sel = null; this.render(); }
  entry(s) { if (!s) return null; if (s.where === 'eq') return this.g.inv.equip[s.i]; if (s.where === 'mine') return this.g.inv.items[s.i]; return this.container?.items[s.i]; }

  dropZone(el, fn, isHotbar = false) {
    el.addEventListener('dragover', (e) => { if (this.drag && (!isHotbar || document.body.classList.contains('invOpen'))) { e.preventDefault(); el.classList.add('dropOk'); } });
    el.addEventListener('dragleave', () => el.classList.remove('dropOk'));
    el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('dropOk'); const d = this.drag; this.drag = null; if (d) { fn(d); this.sel = null; this.render(); } });
  }

  cell(e, where, i) {
    const it = ITEMS[e.id]; if (!it) return ''; const sel = this.sel && this.sel.where === where && this.sel.i === i ? ' sel' : '';
    const eq = it.slot && this.g.inv.equip[it.slot]; const better = where !== 'eq' && isGear(it) && power(e) > power(eq) ? '<b class="up">▲</b>' : '';
    const lvTag = isGear(it) ? `<em class="lv">${e.up ? '+' + e.up : levelOf(e)}</em>` : '';
    return `<div class="ivCell r-${rarityOf(e)}${sel}" draggable="true" data-w="${where}" data-i="${i}"><img src="${itemIcon(it)}" draggable="false">${e.qty > 1 ? `<em>${e.qty}</em>` : lvTag}${better}</div>`;
  }

  render() {
    this.tip(null); const inv = this.g.inv, st = this.g.player.stats;
    $('ivSlots').innerHTML = SLOT_LAYOUT.filter((s) => SLOTS.includes(s)).map((s) => {
      const e = inv.equip[s], it = e && ITEMS[e.id], sel = this.sel?.where === 'eq' && this.sel.i === s ? ' sel' : '';
      return `<div class="ivSlot${sel}${it ? ' r-' + rarityOf(e) : ''}" data-w="eq" data-i="${s}" ${it ? 'draggable="true"' : ''}>${it ? `<img src="${itemIcon(it)}" draggable="false">` : ''}<label>${SLOT_NAME[s]}</label></div>`;
    }).join('');
    const row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
    $('ivStats').innerHTML = row('ATK', Math.round(st.atk)) + row('MATK', Math.round(st.matk)) + row('DEF', Math.round(st.def)) + row('MDEF', Math.round(st.mdef)) + row('CRIT', Math.round(st.crit * 100) + '%') + row('HP', Math.round(st.maxhp)) + row('GEAR', gearScore(inv)) + (st.gear.sets.length ? `<p class="set">SET · ${esc(st.gear.sets.join(', '))}</p>` : '');
    document.querySelectorAll('#ivTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === this.tab));
    const items = inv.items.map((e, i) => [e, i]).filter(([e]) => ITEMS[e.id] && (this.tab === 'all' || CAT(ITEMS[e.id]) === this.tab));
    const empty = Math.max(0, 30 - items.length);
    $('ivGrid').innerHTML = items.map(([e, i]) => this.cell(e, 'mine', i)).join('') + '<div class="ivCell blank"></div>'.repeat(empty);
    const w = inv.weight / inv.capacity; $('ivWbar').style.width = Math.min(100, w * 100) + '%'; $('ivWbar').className = w > 0.9 ? 'heavy' : '';
    $('ivWt').textContent = `${inv.weight.toFixed(1)} / ${inv.capacity} kg`; $('ivCoins').textContent = `${inv.coins} ◉`;
    const c = this.container; $('ivCont').style.display = c ? '' : 'none';
    if (c) { $('ivContName').textContent = c.label.toUpperCase(); $('ivContGrid').innerHTML = c.items.map((e, i) => this.cell(e, 'cont', i)).join('') || '<p class="empty">Nothing here.</p>'; }
    this.bind(); this.card();
  }

  bind() {
    document.querySelectorAll('#inv [data-w]').forEach((el) => {
      const d = () => ({ where: el.dataset.w, i: el.dataset.w === 'eq' ? el.dataset.i : +el.dataset.i });
      el.onclick = () => { this.sel = d(); this.render(); };
      el.ondblclick = () => { this.sel = d(); this.primary(); };
      el.oncontextmenu = (e) => { e.preventDefault(); this.sel = d(); this.primary(); };
      el.ondragstart = (e) => { this.drag = d(); e.dataTransfer.effectAllowed = 'move'; const img = el.querySelector('img'); if (img) e.dataTransfer.setDragImage(img, 24, 24); document.body.classList.add('ivDragging'); this.tip(null); };
      el.ondragend = () => { document.body.classList.remove('ivDragging'); this.drag = null; };
      el.onmouseenter = () => this.tip(this.entry(d()), d());
      el.onmouseleave = () => this.tip(null);
      if (el.dataset.w === 'eq') this.dropZone(el, (src) => { const e = this.entry(src); const it = e && ITEMS[e.id]; if (src.where === 'mine' && it?.slot === el.dataset.i) this.g.equipItem(src.i); else if (it) this.hud.toast(`${it.name} doesn't go there`); });
    });
  }

  statsOf(e) {
    const it = ITEMS[e.id], out = [], w = it.weapon, a = it.armor, x = itemStats(e);
    if (isGear(it)) out.push(['Item level', levelOf(e) + (e.up ? ` · +${e.up}` : '')]);
    if (w) { out.push(['Type', w.weaponType + (w.twoHanded ? ' · 2H' : '')]); if (x.atk) out.push(['ATK', x.atk]); if (x.matk) out.push(['MATK', x.matk]); if (w.element && w.element !== 'neutral') out.push(['Element', w.element]); if (w.statusOnHit) out.push(['On hit', w.statusOnHit.id || w.statusOnHit]); }
    if (a) { if (x.def) out.push(['DEF', x.def]); if (x.mdef) out.push(['MDEF', x.mdef]); }
    if (it.use) { if (it.use.hp) out.push(['Heals', `${it.use.hp} HP`]); if (it.use.mp) out.push(['Restores', `${it.use.mp} MP`]); if (it.use.stamina) out.push(['Stamina', `+${it.use.stamina}`]); if (it.use.cure?.length) out.push(['Cures', it.use.cure.join(', ')]); }
    if (it.throw) { out.push(['Throw', `${it.throw.radius} m`]); if (it.throw.damage) out.push(['Damage', it.throw.damage]); if (it.throw.status?.id) out.push(['Applies', it.throw.status.id]); }
    return out;
  }
  affHtml(e) { const L = affixLines(e); return L.length ? `<div class="ivAff">${L.map((l) => `<div>${esc(l)}</div>`).join('')}</div>` : ''; }
  compare(e) {
    const it = ITEMS[e.id]; if (!isGear(it)) return ''; const cur = this.g.inv.equip[it.slot]; if (!cur || cur === e) return '';
    const d = power(e) - power(cur); if (!d) return `<p class="cmp">Same power as ${esc(nameOf(cur))}</p>`;
    return `<p class="cmp ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲ +' : '▼ '}${d} power vs ${esc(nameOf(cur))}</p>`;
  }
  tip(e, s) {
    const t = $('ivTip'); if (!e || (this.sel && s && this.sel.where === s.where && this.sel.i === s.i)) { t.style.display = 'none'; return; }
    const it = ITEMS[e.id], r = rarityOf(e); t.innerHTML = `<b class="r-${r}">${esc(nameOf(e))}</b><small>${r} · ${esc(it.type.replace('_', ' '))}</small>${this.statsOf(e).map(([k, v]) => `<div class="kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}${this.affHtml(e)}${this.compare(e)}`;
    t.style.display = 'block';
  }

  card() {
    const e = this.entry(this.sel), d = $('ivCard');
    if (!e) { d.innerHTML = `<div class="ivEmpty">Select an item</div>`; return; }
    const it = ITEMS[e.id], s = this.sel, btns = [], r = rarityOf(e);
    if (s.where === 'cont') btns.push(['take', 'TAKE', 'main']);
    if (s.where === 'mine') {
      if (it.slot) btns.push(['equip', 'EQUIP', 'main']);
      if (it.use) btns.push(['use', 'USE', 'main']);
      if (it.type === 'skill_tome') btns.push(['read', 'READ', 'main']);
      if (isGear(it)) btns.push(['salvage', 'SALVAGE', '']);
      btns.push(['drop', this.container ? 'STORE' : 'DROP', '']);
    }
    if (s.where === 'eq') btns.push(['unequip', 'UNEQUIP', 'main']);
    let forge = '';
    if (s.where !== 'cont' && isGear(it)) { const near = this.g.nearSmith(); if ((e.up || 0) < 10) { const c = upgradeCost(e); forge = `<div class="ivForge"><b>FORGE ${near ? '' : '· visit Marta the blacksmith'}</b><small>+${(e.up || 0) + 1}: ${c.coins} ◉ · ${c.mats.map((m) => `${m.qty} ${ITEMS[m.id].name} (${this.g.inv.count(m.id)})`).join(' · ')} · ${Math.round(UP_CHANCE[e.up || 0] * 100)}% success</small></div>`; if (near) btns.push(['upgrade', 'UPGRADE', 'main']); } }
    const salv = s.where === 'mine' && isGear(it) ? `<p class="ivMeta">Salvage: ${salvageYield(e).map((m) => `${m.qty} ${ITEMS[m.id].name}`).join(', ')}</p>` : '';
    const hb = s.where === 'mine' && hotbarable(it) ? `<div class="ivHb"><span>Belt</span>${[0, 1, 2, 3].map((k) => `<button data-a="hb${k}" class="${this.g.skills.belt[k] === it.id ? 'on' : ''}">${'QRFG'[k]}</button>`).join('')}</div>` : '';
    d.innerHTML = `<div class="ivTop"><img src="${itemIcon(it)}" class="r-${r}"><div><b class="r-${r}">${esc(nameOf(e))}</b><small>${r} · ${esc(it.type.replace('_', ' '))}${e.qty > 1 ? ' · ×' + e.qty : ''}</small></div></div>
      <div class="ivKv">${this.statsOf(e).map(([k, v]) => `<div><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>${this.affHtml(e)}${this.compare(e)}
      <p class="ivDesc">${esc(it.desc)}</p><p class="ivMeta">${it.weight} kg · worth ${it.value} ◉</p>${salv}${forge}
      <div class="ivBtns">${btns.map(([a, l, c]) => `<button data-a="${a}" class="${c}">${l}</button>`).join('')}</div>${hb}`;
    d.querySelectorAll('button').forEach((b) => (b.onclick = () => this.act(b.dataset.a)));
  }

  primary() {
    const e = this.entry(this.sel); if (!e) return; const it = ITEMS[e.id], w = this.sel.where;
    if (w === 'cont') return this.act('take'); if (w === 'eq') return this.act('unequip');
    if (it.slot) return this.act('equip'); if (it.use) return this.act('use'); if (it.type === 'skill_tome') return this.act('read');
  }
  act(a, s = this.sel) {
    const g = this.g, inv = g.inv; if (!s) return;
    if (a === 'take') { const e = this.container.items[s.i]; if (inv.add({ ...e })) { this.container.items.splice(s.i, 1); g.sfx.pickup(); } else this.hud.toast('Too heavy.'); }
    if (a === 'equip') g.equipItem(s.i);
    if (a === 'unequip') g.unequip(s.i);
    if (a === 'use') g.useItem(s.i);
    if (a === 'read') g.readTome(s.i);
    if (a === 'salvage') g.salvage(s.i);
    if (a === 'upgrade') { g.upgrade(s.where, s.i); this.render(); return; }
    if (a.startsWith('hb')) { const k = +a[2], id = inv.items[s.i].id, b = g.skills.belt; const old = b.indexOf(id); if (old >= 0) b[old] = null; b[k] = id; this.hud.toast(`Set to ${'QRFG'[k]}`); this.render(); return; }
    if (a === 'drop') { const e = inv.take(s.i, inv.items[s.i].qty); g.dropEntry(e, this.container); }
    this.sel = null; this.render();
  }
  sort() {
    const inv = this.g.inv; const order = { gear: 0, wear: 1, use: 2, mat: 3 };
    inv.items.sort((a, b) => { const A = ITEMS[a.id], B = ITEMS[b.id]; return order[CAT(A)] - order[CAT(B)] || (RANK[rarityOf(b)] || 0) - (RANK[rarityOf(a)] || 0) || power(b) - power(a) || A.name.localeCompare(B.name); });
  }
}
