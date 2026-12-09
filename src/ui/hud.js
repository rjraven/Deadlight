// Pixel HUD: objective/clock, compass, vitals, 6-slot hotbar with chain display, bag, skills, journal, title/death.
import { ITEMS, SLOTS } from '../game/items.js';
import { SKILL_DATA } from '../game/skills.js';
import { SkillTree, skillVisual } from './skilltree.js';
import { InventoryUI, itemIcon } from './inventory.js';

const ICONS = {
  sword: ['......##', '.....##.', '....##..', '#..##...', '.###....', '..#.....', '.#.#....', '#.......'],
  greatsword: ['.....###', '....###.', '...###..', '#.###...', '.###....', '.##.....', '#.#.....', '........'],
  bow: ['.###....', '#..#....', '#...#...', '#....#..', '#....#..', '#...#...', '#..#....', '.###....'],
  staff: ['......##', '.....###', '.....##.', '....#...', '...#....', '..#.....', '.#......', '#.......'],
  tome: ['.######.', '.#....#.', '.#.##.#.', '.#....#.', '.#.##.#.', '.#....#.', '.######.', '........'],
  gauntlet: ['.#.#.#..', '.#.#.#..', '.#####..', '.######.', '.#####..', '..###...', '..###...', '........'],
  shield: ['.######.', '########', '###..###', '##....##', '###..###', '.######.', '..####..', '...##...'],
  dagger: ['........', '......#.', '.....##.', '....##..', '..###...', '.##.....', '#.#.....', '........'],
  quiver: ['..#.#.#.', '..#.#.#.', '..#####.', '..#####.', '..#####.', '..#####.', '..#####.', '...###..'],
  bell: ['...##...', '..####..', '..####..', '.######.', '.######.', '########', '...##...', '........'],
  totem: ['..####..', '.#.##.#.', '..####..', '...##...', '..####..', '...##...', '...##...', '..####..'],
  helm: ['..####..', '.######.', '########', '##.##.##', '########', '##....##', '##....##', '........'],
  hood: ['...##...', '..####..', '.######.', '.##..##.', '.#....#.', '.#....#.', '##....##', '........'],
  hat: ['....#...', '...###..', '...###..', '..#####.', '..#####.', '########', '........', '........'],
  armor: ['.##..##.', '########', '########', '.######.', '.#.##.#.', '.######.', '.######.', '........'],
  robe: ['.##..##.', '########', '.######.', '.######.', '.######.', '########', '########', '........'],
  tunic: ['.##..##.', '########', '########', '.######.', '.######.', '.######.', '.######.', '........'],
  pants: ['.######.', '.######.', '.##..##.', '.##..##.', '.##..##.', '.##..##.', '.##..##.', '........'],
  boots: ['........', '.##..##.', '.##..##.', '.##..##.', '.###.###', '.###.###', '........', '........'],
  gloves: ['........', '.#.#.#..', '.#####..', '.######.', '.#####..', '..###...', '..###...', '........'],
  cape: ['.######.', '########', '########', '########', '########', '########', '#.#.#.#.', '........'],
  ring: ['........', '..####..', '.#....#.', '.#....#.', '.#....#.', '..####..', '........', '........'],
  amulet: ['.#....#.', '..#..#..', '...##...', '..####..', '.######.', '..####..', '...##...', '........'],
  potion_red: ['...##...', '...##...', '..####..', '.######.', '.#....#.', '.######.', '.######.', '..####..'],
  flask: ['...##...', '...##...', '..#..#..', '.#....#.', '.######.', '.######.', '.######.', '..####..'],
  bomb: ['.....#..', '....#...', '..####..', '.######.', '.######.', '.######.', '..####..', '........'],
  scroll: ['.######.', '#......#', '.#####..', '.#...#..', '.#####..', '.#...#..', '#......#', '.######.'],
  key: ['........', '.###....', '#...####', '#...#.#.', '.###....', '........', '........', '........'],
  misc: ['........', '..####..', '.##..##.', '....##..', '...##...', '........', '...##...', '........'],
};
const ALIAS = { potion_blue: 'potion_red', potion_green: 'potion_red', herb: 'misc', bone: 'misc', ore: 'misc', cloth: 'misc', coin: 'ring' };
const icache = new Map();
export function iconURL(icon, color) {
  const key = icon + color; if (icache.has(key)) return icache.get(key);
  const map = ICONS[icon] || ICONS[ALIAS[icon]] || ICONS.misc;
  const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d');
  map.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === '#') { g.fillStyle = color; g.fillRect(x, y, 1, 1); } }));
  g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(0, 0, 8, 2);
  const u = c.toDataURL(); icache.set(key, u); return u;
}
const ECOL = { fire: '#ff7a2a', frost: '#8ae0ff', storm: '#c8a8ff', holy: '#ffe08a', shadow: '#b07aff', neutral: '#e8dcc0' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class HUD {
  constructor(game) {
    this.g = game; this.sel = null; this.container = null; this.tree = 'wanderer';
    $('ui').innerHTML = `
      <div id="obj" class="panel"><div id="objText"></div><div id="clock"></div></div>
      <div id="compass"><div id="needle"><b>N</b><i>E</i><i>S</i><i>W</i></div></div>
      <div id="vitals" class="panel">
        <div id="lvl"></div>
        <div class="bar"><span>HP</span><div><i id="bHP"></i></div><em id="tHP"></em></div>
        <div class="bar"><span>MP</span><div><i id="bMP"></i></div><em id="tMP"></em></div>
        <div class="bar"><span>ST</span><div><i id="bST"></i></div></div>
        <div class="bar xp"><div><i id="bXP"></i></div></div>
        <div id="dash"><span>DASH</span><div class="pips"><i></i><i></i><i></i></div><div><i id="bDash"></i></div></div>
        <div id="flags"></div>
      </div>
      <div id="hotbar">${[0, 1, 2, 3, 4, 5].map((i) => `<div class="hs" data-i="${i}"><kbd>${i + 1}</kbd><div class="hi"></div><div class="cd"></div></div>`).join('')}<div id="chain"><span id="chainN"></span><div><i id="chainBar"></i></div></div>
      <div id="belt" title="Consumables — drag potions and bombs here from the bag">${["Q", "R", "F", "G"].map((k, i) => `<div class="hs bs" data-i="${6 + i}"><kbd>${k}</kbd><div class="hi"></div><div class="cd"></div></div>`).join("")}</div></div>
      <div id="btns"><button id="btnInv" title="Bag (B)">BAG</button><button id="btnSk" title="Skills (K)">SKL</button><button id="btnJournal" title="Journal (J)">LOG</button><button id="btnMap" title="Map (M)">MAP</button><button id="btnSet" title="Settings (O)">SET</button></div>
      <div id="touchBtns"><button id="tAtk">⚔</button><button id="tRoll">↻</button><button id="tAct">◇</button></div>
      <div id="bossbar"><b id="bossName"></b><div><i id="bBoss"></i><i id="bBossLag"></i></div></div>
      <div id="prompt"></div>
      <div id="dialog" class="panel"><div id="dlgTitle"></div><div id="dlgText"></div></div>
      <div id="toast"></div><div id="banner"></div>
      <div id="inv" class="panel hidden"></div>
      <div id="skills" class="panel hidden"></div>
      <div id="journal" class="panel hidden"></div>
      <div id="settings" class="panel hidden"><div class="mapHead"><h3>SETTINGS</h3><button id="setClose">✕</button></div>
        <h4>SOUND</h4>
        <label>Master<input type="range" min="0" max="100" data-vol="master"><span></span></label>
        <label>Ambience · rain, wind, birds, fire<input type="range" min="0" max="100" data-vol="amb"><span></span></label>
        <label>Effects · combat, skills, steps<input type="range" min="0" max="100" data-vol="sfx"><span></span></label>
        <p class="setHint">Saved automatically · O or Esc to open/close</p></div>
      <div id="map" class="panel hidden"><div class="mapHead"><h3 id="mapTitle">WICKHOLLOW · THE LANTERN MARCHES</h3><span id="mapZone"></span><button id="mapClose">✕</button></div><canvas id="mapCv" width="900" height="900"></canvas><div id="mapLegend"></div></div>
      <div id="title" class="screen"><h1>DEADLIGHT</h1><p class="sub" id="townName"></p>
        <div id="pick"><button data-s="male">◁ WANDERER A</button><button data-s="female">WANDERER B ▷</button></div>
        <p class="sub">STARTING WEAPON</p><div id="kit"></div>
        <div id="titleBtns"><button id="btnStart">NEW JOURNEY</button><button id="btnCont">CONTINUE</button></div>
        <p class="hint">WASD move · double-tap W (or Shift) sprint · LMB attack · RMB block/aim · Space dash · 1–6 skills · E interact · B bag · K skills</p></div>
      <div id="dead" class="screen hidden"><h1>FALLEN</h1><p id="deadInfo"></p><button id="btnRetry">RISE AGAIN</button></div>
      <div id="joy"><div id="knob"></div></div>`;
    $('btnInv').onclick = () => this.toggleInv(); $('btnSk').onclick = () => this.toggleSkills(); $('btnJournal').onclick = () => this.toggleJournal(); $('btnMap').onclick = () => this.toggleMap(); $('mapClose').onclick = () => this.closeAll(); $('btnSet').onclick = () => this.toggleSettings(); $('setClose').onclick = () => this.closeAll();
    for (const r of document.querySelectorAll('#settings input[data-vol]')) { const k = r.dataset.vol, out = r.nextElementSibling; const show = () => { out.textContent = r.value + '%'; };
      r.value = Math.round((this.g.sfx.vol[k] ?? 1) * 100); show(); r.oninput = () => { this.g.sfx.setVol(k, r.value / 100); show(); }; r.onkeydown = (e) => { if (e.code === 'Escape' || e.code === 'KeyO') r.blur(); else e.stopPropagation(); }; }
    $('dialog').onclick = () => this.hideDialog();
    document.querySelectorAll('#hotbar .hs, #belt .hs').forEach((el) => { el.onclick = () => game.skills.use(+el.dataset.i); });
    this.st = new SkillTree(this); this.iv = new InventoryUI(this);
    $('tAtk').ontouchstart = (e) => { e.preventDefault(); game.basicAttack(true); }; $('tRoll').ontouchstart = (e) => { e.preventDefault(); game.roll(); }; $('tAct').ontouchstart = (e) => { e.preventDefault(); game.interact(); };
  }
  get anyOpen() { return ['inv', 'skills', 'journal', 'map', 'settings', 'admin'].some((k) => $(k) && !$(k).classList.contains('hidden')); }
  closeAll() { ['inv', 'skills', 'journal', 'map', 'settings', 'admin'].forEach((k) => $(k)?.classList.add('hidden')); document.body.classList.remove('skillsOpen', 'invOpen'); this.container = null; this.g.paused = false; }

  // ---------- per frame ----------
  update(prompt) {
    const g = this.g, p = g.player, w = g.weather, sk = g.skills;
    $('objText').innerHTML = `<span class="dia">◇</span> ${esc(g.objective())}`;
    const hh = Math.floor(w.hour), mm = Math.floor((w.hour % 1) * 60);
    $('clock').innerHTML = `<span class="dia">◷</span> ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · DAY ${w.day} <span class="wx">${w.state.toUpperCase()}</span>`;
    const s = p.stats;
    $('lvl').innerHTML = `LV ${sk.level} <small>${sk.sp ? `· ${sk.sp} SP` : ''}${sk.statPts ? ` · ${sk.statPts} PTS` : ''}</small>`;
    $('bHP').style.width = (p.hp / s.maxhp * 100) + '%'; $('bMP').style.width = (p.mp / s.maxmp * 100) + '%'; $('bST').style.width = (p.st / s.maxst * 100) + '%';
    $('bST').classList.toggle('empty', !!p.stExhausted);
    $('tHP').textContent = Math.ceil(p.hp); $('tMP').textContent = Math.floor(p.mp);
    $('bXP').style.width = (sk.xp / sk.xpToNext() * 100) + '%';
    { const b = g.questBoss && !g.questBoss.dead && g.questBoss.aggro ? g.questBoss : g.boss, on = b && b.aggro && !b.dead && b.group.parent && b.pos.distanceTo(p.pos) < 32; $('bossbar').classList.toggle('on', !!on);
      if (on) { const f = b.hp / b.maxhp * 100; $('bossName').textContent = b.name.toUpperCase() + (b.phase === 2 ? ' · ENRAGED' : ''); $('bBoss').style.width = f + '%'; this.bossLag = Math.max(f, (this.bossLag ?? 100) - 0.4); $('bBossLag').style.width = this.bossLag + '%'; } }
    { const P = g.player, n = P.dashCharges ?? 3, cd = P.dashCd || 0; $('bDash').style.width = (n >= 3 ? 100 : 100 - cd / 1.1 * 100) + '%'; $('dash').classList.toggle('ready', n > 0); $('dash').querySelectorAll('.pips i').forEach((e, k) => e.classList.toggle('on', k < n)); }
    $('flags').innerHTML = Object.keys(p.status || {}).map((k) => `<b class="st st-${k}">${k.toUpperCase()}</b>`).join(' ') + (p.mounted ? ' <b>RIDING</b>' : '');
    // hotbar
    const ch = sk.chain;
    document.querySelectorAll('#hotbar .hs, #belt .hs').forEach((el) => {
      const i = +el.dataset.i; const d = sk.slotDef(i); const hi = el.querySelector('.hi'), cd = el.querySelector('.cd');
      const key = d ? (d.invId ? 'item:' + d.invId : d.id) : null;
      if (el._k !== key + ':' + (d?.invId ? g.inv.count(d.invId) : '')) {
        el._k = key + ':' + (d?.invId ? g.inv.count(d.invId) : '');
        hi.innerHTML = !d ? '' : d.invId ? `<img src="${itemIcon(ITEMS[d.invId])}"><em>${g.inv.count(d.invId)}</em>` : skillVisual(d);
        el.title = d ? d.name : 'Empty slot';
      }
      const c = d ? sk.cds[key] || 0 : 0; const tot = d?.cooldown || 1;
      cd.style.height = c > 0 ? Math.min(100, c / tot * 100) + '%' : '0';
      el.classList.toggle('off', !!d && !sk.usable(i) && !(c > 0));
      el.classList.toggle('used', !!ch && ch.used.has(i));
      el.classList.toggle('next', !!ch && ch.window > 0 && ch.window < 50 && !ch.used.has(i) && !!d && sk.usable(i));
    });
    $('chain').style.opacity = ch && ch.steps ? 1 : 0;
    if (ch) { $('chainN').textContent = `CHAIN ${ch.steps}`; $('chainBar').style.width = (ch.window < 50 ? Math.max(0, ch.window / 2) * 100 : 100) + '%'; }
    const pe = $('prompt');
    if (prompt && !this.anyOpen) { pe.style.display = 'block'; pe.style.left = prompt.x + 'px'; pe.style.top = prompt.y + 'px'; pe.innerHTML = `<b>E</b> ${esc(prompt.verb)} <small>(${esc(prompt.label)})</small>`; }
    else pe.style.display = 'none';
  }
  chainChanged() {}

  dialog(title, text, ms = 7000) { $('dlgTitle').textContent = title; $('dlgText').textContent = text; $('dialog').style.display = 'block'; clearTimeout(this.dt); if (ms) this.dt = setTimeout(() => this.hideDialog(), ms); }
  hideDialog() { $('dialog').style.display = 'none'; }
  toast(msg, cls = '') { const t = $('toast'); const d = document.createElement('div'); d.textContent = msg; if (cls) d.className = cls; t.appendChild(d); while (t.children.length > 5) t.firstChild.remove(); setTimeout(() => d.remove(), 2600); }
  banner(msg) { const b = $('banner'); b.textContent = msg; b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); }

  // ---------- bag (see inventory.js) ----------
  toggleInv(container = null) {
    const open = $('inv').classList.contains('hidden') || !!container;
    this.closeAll(); if (!open) return;
    $('inv').classList.remove('hidden'); document.body.classList.add('invOpen'); this.container = container; this.iv.open(container); this.g.paused = true;
  }
  renderInv() { if (!$('inv').classList.contains('hidden')) this.iv.render(); }
  takeAll() { const c = this.container; if (!c) return; let n = 0; for (let i = c.items.length - 1; i >= 0; i--) if (this.g.inv.add({ ...c.items[i] })) { c.items.splice(i, 1); n++; } this.toast(n ? `Took ${n} item${n > 1 ? 's' : ''}` : 'Too heavy.'); if (n) this.g.sfx.pickup(); this.iv.sel = null; this.iv.render(); }

  // ---------- skills ----------
  toggleSkills() { const open = $('skills').classList.contains('hidden'); this.closeAll(); if (!open) return; $('skills').classList.remove('hidden'); document.body.classList.add('skillsOpen'); this.g.paused = true; this.st.render(); }
  // ---------- map ----------
  toggleSettings() { const open = $('settings').classList.contains('hidden'); this.closeAll(); if (!open) return; $('settings').classList.remove('hidden'); this.g.paused = true; }
  toggleMap() { const open = $('map').classList.contains('hidden'); this.closeAll(); if (!open) return; if (this.g.area.indoor) return this.toast('Step outside to read the map'); $('map').classList.remove('hidden'); this.g.paused = true; this.drawMap(); }
  drawMap() {
    const g = this.g, cv = $('mapCv'), ctx = cv.getContext('2d'), N = cv.width; if (!g.mapImage) g.renderTopMap();
    const half = g.mapHalf, toPx = (x, z) => [(x + half) / (2 * half) * N, (z + half) / (2 * half) * N];
    ctx.imageSmoothingEnabled = false; ctx.drawImage(g.mapImage, 0, 0, N, N);
    ctx.fillStyle = 'rgba(20,14,24,.18)'; ctx.fillRect(0, 0, N, N);
    const V = g.areas.village.data; ctx.textAlign = 'center'; ctx.font = '600 15px "Pixelify Sans", monospace';
    // zone labels
    const zl = { barrow: [-51, -47], graveyard: [-44, -30], village: [0, -2], eastwatch: [51, 6], meadows: [8, 44], pinewood: [-6, -54] };
    for (const z of g.zones) { const c = zl[z.id]; if (!c) continue; const [x, y] = toPx(c[0], c[1]);
      if (z.id === 'barrow') { ctx.strokeStyle = 'rgba(220,60,60,.8)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 12 / (2 * half) * N, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
      ctx.font = '700 17px "Pixelify Sans", monospace'; ctx.lineWidth = 4; ctx.strokeStyle = '#000'; ctx.strokeText(z.name.toUpperCase(), x, y); ctx.fillStyle = z.color; ctx.fillText(z.name.toUpperCase(), x, y);
      if (z.lvl) { ctx.font = '13px "Pixelify Sans", monospace'; ctx.strokeText('LV ' + z.lvl, x, y + 16); ctx.fillStyle = '#e8e0d0'; ctx.fillText('LV ' + z.lvl, x, y + 16); } }
    for (const z of g.zones) { if (!z.region) continue; const R = z.region, pts = R.area.pts || [[R.area.x, R.area.z]]; const c = pts.reduce((a, [x, y]) => [a[0] + x / pts.length, a[1] + y / pts.length], [0, 0]); const [x, y] = toPx(c[0], c[1]);
      const known = g.quests?.disc.has(R.id); ctx.font = '700 19px "Pixelify Sans", monospace'; ctx.lineWidth = 4; ctx.strokeStyle = '#000'; const nm = known ? R.name.toUpperCase() : '? ? ?'; ctx.strokeText(nm, x, y); ctx.fillStyle = known ? z.color : '#a8a090'; ctx.fillText(nm, x, y);
      ctx.font = '13px "Pixelify Sans", monospace'; ctx.strokeText('LV ' + z.lvl, x, y + 17); ctx.fillStyle = '#e8e0d0'; ctx.fillText('LV ' + z.lvl, x, y + 17);
      if (known) for (const L of R.landmarks || []) { const [lx, ly] = toPx(L.x, L.z); const seen = g.quests.lms.has(R.id + ':' + L.id); ctx.fillStyle = seen ? '#e8dcc8' : '#8a8070'; ctx.fillRect(lx - 3, ly - 3, 6, 6); if (seen) { ctx.font = '11px "Pixelify Sans", monospace'; ctx.lineWidth = 3; ctx.strokeText(L.name, lx, ly - 7); ctx.fillStyle = '#e8dcc8'; ctx.fillText(L.name, lx, ly - 7); } } }
    // buildings you can enter
    ctx.font = '12px "Pixelify Sans", monospace';
    for (const b of V.buildings) { if (!b.enterable) continue; const [x, y] = toPx(b.x, b.z); ctx.fillStyle = '#e8c66a'; ctx.fillRect(x - 3, y - 3, 6, 6); ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.strokeText(b.name, x, y - 8); ctx.fillStyle = '#fff4d8'; ctx.fillText(b.name, x, y - 8); }
    // boss, npcs, horses
    const mark = (x, z, col, r) => { const [a, b] = toPx(x, z); ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(a, b, r + 2, 0, 7); ctx.fill(); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(a, b, r, 0, 7); ctx.fill(); };
    if (g.boss && !g.boss.dead) { const [a, b] = toPx(g.boss.pos.x, g.boss.pos.z); ctx.fillStyle = '#000'; ctx.fillRect(a - 9, b - 9, 18, 18); ctx.fillStyle = '#d83a2a'; ctx.fillRect(a - 7, b - 7, 14, 14); ctx.strokeStyle = '#fff2e0'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(a - 4, b - 4); ctx.lineTo(a + 4, b + 4); ctx.moveTo(a + 4, b - 4); ctx.lineTo(a - 4, b + 4); ctx.stroke(); }
    for (const n of g.npcs) mark(n.pos.x, n.pos.z, '#5ad0c8', 4);
    for (const m of [...(g.events?.markers() || []), ...(g.quests?.markers() || [])]) { mark(m.x, m.z, m.col, 8); const [a, b] = toPx(m.x, m.z); ctx.font = '600 13px "Pixelify Sans", monospace'; ctx.lineWidth = 4; ctx.strokeStyle = '#000'; ctx.strokeText(m.label, a, b - 14); ctx.fillStyle = m.col; ctx.fillText(m.label, a, b - 14); }
    { const bb = g.areas.village.interact.find((i) => i.kind === 'board'); if (bb) { mark(bb.pos.x, bb.pos.z, '#e8c66a', 5); } }
    for (const h of g.horses || []) mark(h.pos.x, h.pos.z, '#c8a070', 4);
    // player arrow
    const p = g.player, [px, py] = toPx(p.pos.x, p.pos.z), yaw = p.actor.yaw;
    ctx.save(); ctx.translate(px, py); ctx.rotate(-yaw + Math.PI); ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(7, 8); ctx.lineTo(0, 4); ctx.lineTo(-7, 8); ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
    // north marker
    ctx.font = '700 18px "Pixelify Sans", monospace'; ctx.fillStyle = '#e8c66a'; ctx.strokeStyle = '#000'; ctx.lineWidth = 4; ctx.strokeText('N ▲', N - 40, 30); ctx.fillText('N ▲', N - 40, 30);
    const z = g.zoneAt(p.pos.x, p.pos.z); $('mapZone').textContent = 'You are in: ' + z.name;
    $('mapLegend').innerHTML = '<span><i style="background:#fff"></i>You</span><span><i style="background:#5ad0c8"></i>Villagers</span><span><i style="background:#e8c66a"></i>Buildings</span><span><i style="background:#d83a2a"></i>Mini-boss</span><span><i style="background:#c8a070"></i>Horse</span>';
  }
  toggleJournal() { const open = $('journal').classList.contains('hidden'); this.closeAll(); if (!open) return; $('journal').classList.remove('hidden'); $('journal').innerHTML = this.g.journalHTML(); this.g.paused = true; $('journal').querySelectorAll('.jq').forEach((d) => (d.onclick = () => { this.g.quests.tracked = d.dataset.q; $('journal').innerHTML = this.g.journalHTML(); this.closeAll(); this.toggleJournal(); })); }
}
