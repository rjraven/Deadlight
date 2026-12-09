// ADMIN MODE (development only). Set ADMIN to false — or remove the import in main.js — before release.
// Starts every character at max level with every skill learned at max rank, and adds an admin panel (F10 / ADM button).
export const ADMIN = true;

import { ITEMS } from './game/items.js';
import { dropGear } from './game/loot.js';

const KEY = 'deadlight_admin';
const WEAPONS = { 'Sword + Shield': ['rusty_sword', 'wooden_buckler'], 'Sword + Dagger': ['rusty_sword', 'butchers_knife'], Greatsword: ['pitted_claymore'], Dagger: ['butchers_knife'], Gauntlets: ['iron_knuckles'], Bow: ['hunting_bow', 'leather_quiver'], Staff: ['oak_staff'], Tome: ['apprentice_primer'] };

export class Admin {
  constructor(g) {
    this.g = g; this.on = ADMIN; this.flags = { god: true, nocd: false, inf: true };
    try { Object.assign(this.flags, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* defaults */ }
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.flags)); } catch { /* */ } }
  get god() { return this.on && this.flags.god; }

  // max level, every skill at max rank, a full kit of weapons and consumables
  boost() {
    if (!this.on) return; const g = this.g, S = g.skills, inv = g.inv, cap = S.levelCap || 40;
    S.level = cap; S.xp = 0;
    for (const id of Object.keys(S.allSkills())) { const s = S.allSkills()[id]; S.learned[id] = s.level_max || 5; }
    S.sp = Math.max(S.sp, 90); if (!g._adminStats) { S.statPts = Math.max(S.statPts, 78); g._adminStats = true; }
    inv.capacity = Math.max(inv.capacity || 0, 400); inv.coins = Math.max(inv.coins || 0, 9999);
    const have = (id) => inv.items.some((e) => e?.id === id) || Object.values(inv.equip).some((e) => e?.id === id);
    for (const it of Object.values(ITEMS)) {
      if (it.weapon && !have(it.id)) inv.add({ id: it.id, qty: 1 });
      if ((it.type === 'consumable' || it.type === 'throwable') && !have(it.id)) inv.add({ id: it.id, qty: Math.min(20, it.stack || 1) });
    }
    S.applyPlayerStats(); const p = g.player; if (p) { p.hp = p.stats.maxhp; p.mp = p.stats.maxmp; p.st = p.stats.maxst; }
  }

  update() {
    if (!this.on || !this.g.player) return; const p = this.g.player, S = this.g.skills;
    if (this.flags.inf) { p.mp = p.stats.maxmp; p.st = p.stats.maxst; }
    if (this.flags.nocd) { for (const k in S.cds) S.cds[k] = 0; p.dashCd = 0; }
    if (this.flags.god && p.hp < p.stats.maxhp * 0.2) p.hp = p.stats.maxhp;
  }

  equip(name) {
    const g = this.g, inv = g.inv; for (const slot of ['main', 'sub']) { const e = inv.equip[slot]; if (e) { inv.items.push(e); inv.equip[slot] = null; } }
    for (const id of WEAPONS[name]) { let i = inv.items.findIndex((e) => e?.id === id); if (i < 0) { inv.add({ id, qty: 1 }); i = inv.items.findIndex((e) => e?.id === id); } if (i >= 0) g.equipItem(i); }
    g.hud.toast('Equipped ' + name);
  }

  // ---------- panel ----------
  mount() {
    if (!this.on) return; const g = this.g;
    const btns = document.getElementById('btns'); const b = document.createElement('button'); b.id = 'btnAdm'; b.title = 'Admin (F10)'; b.textContent = 'ADM'; b.onclick = () => this.toggle(); btns.appendChild(b);
    const el = document.createElement('div'); el.id = 'admin'; el.className = 'panel hidden';
    el.innerHTML = `<div class="mapHead"><h3>ADMIN MODE</h3><button id="admClose">✕</button></div>
      <p class="admNote">Development only. Level 40, every skill at max rank. K opens skills — tap a slot number to put any skill on the hotbar.</p>
      <h4>CHEATS</h4><div class="admRow">
        <label><input type="checkbox" data-f="god"> God mode</label>
        <label><input type="checkbox" data-f="inf"> Infinite MP &amp; stamina</label>
        <label><input type="checkbox" data-f="nocd"> No cooldowns</label></div>
      <h4>WEAPON</h4><div class="admRow">${Object.keys(WEAPONS).map((w) => `<button data-w="${w}">${w}</button>`).join('')}</div>
      <h4>WORLD</h4><div class="admRow">
        <button data-a="spawn">Spawn training undead</button><button data-a="clear">Clear enemies</button><button data-a="boss">Go to boss</button>
        <button data-a="loot">Roll 8 gear</button><button data-a="mats">+ Upgrade mats</button><button data-a="smith">Go to smith</button><button data-a="heal">Full heal</button><button data-a="stats">Max all stats</button>
        <button data-a="breach">Open breach</button><button data-a="champ">Spawn champion</button><button data-a="blood">Blood Moon</button><button data-a="noon">Noon</button><button data-a="night">Midnight</button><button data-a="clearsky">Clear sky</button><button data-a="rain">Rain</button></div>`;
    document.getElementById('ui').appendChild(el);
    el.querySelector('#admClose').onclick = () => g.hud.closeAll();
    el.querySelectorAll('input[data-f]').forEach((c) => { c.checked = !!this.flags[c.dataset.f]; c.onchange = () => { this.flags[c.dataset.f] = c.checked; this.save(); }; });
    el.querySelectorAll('button[data-w]').forEach((x) => (x.onclick = () => this.equip(x.dataset.w)));
    el.querySelectorAll('button[data-a]').forEach((x) => (x.onclick = () => this.act(x.dataset.a)));
  }
  toggle() { const el = document.getElementById('admin'); if (!el) return; const open = el.classList.contains('hidden'); this.g.hud.closeAll(); if (open) { el.classList.remove('hidden'); this.g.paused = true; } }
  act(a) {
    const g = this.g, p = g.player, S = g.skills;
    if (a === 'spawn') { g.hud.closeAll(); g.spawnTraining(); }
    if (a === 'clear') { for (const e of g.area.enemies) if (!e.dead && !e.boss) { e.hp = 0; g.onKill(e, p); } g.hud.toast('Cleared'); }
    if (a === 'boss') { const b = g.boss; if (!b || b.dead) return g.hud.toast('The Warden is dead'); if (g.area.indoor) return g.hud.toast('Go outside first'); p.pos.set(b.pos.x + 9, 0, b.pos.z + 9); g.hud.closeAll(); g.hud.toast('Teleported near the Warden'); }
    if (a === 'loot') { for (let i = 0; i < 8; i++) g.inv.add(dropGear(S.level, (Math.random() * 1e9) | 0, { luck: 1 })); g.hud.toast('8 random pieces of gear added'); }
    if (a === 'mats') { g.inv.add({ id: 'scrap_iron', qty: 99 }); g.inv.add({ id: 'arcane_dust', qty: 40 }); g.inv.add({ id: 'ember_core', qty: 20 }); g.inv.coins += 20000; g.hud.toast('Upgrade materials added'); }
    if (a === 'smith') { const s = g.npcs.find((n) => /smith/i.test(n.npc.role)); if (s) { if (g.area.indoor) return g.hud.toast('Go outside first'); p.pos.set(s.pos.x + 1.5, 0, s.pos.z + 1.5); g.hud.closeAll(); } }
    if (a === 'breach' && g.events) { if (g.events.breach) g.events.closeBreach(false); g.events.openBreach(); const B = g.events.breach; p.pos.set(B.pos.x + 16, 0, B.pos.z + 16); g.hud.closeAll(); }
    if (a === 'champ' && g.events) { g.events.spawnChampion(); const u = g.events.champ.u; p.pos.set(u.pos.x + 8, 0, u.pos.z + 8); g.hud.closeAll(); }
    if (a === 'blood') { g.weather.day = Math.ceil(g.weather.day / 3) * 3; g.weather.hour = 22; g.hud.closeAll(); }
    if (a === 'heal') { p.hp = p.stats.maxhp; p.mp = p.stats.maxmp; p.st = p.stats.maxst; p.status = {}; }
    if (a === 'stats') { for (const k of Object.keys(S.attrs)) S.attrs[k] = 40; S.applyPlayerStats(); p.hp = p.stats.maxhp; p.mp = p.stats.maxmp; g.hud.toast('All attributes 40'); }
    if (a === 'noon') g.weather.hour = 12; if (a === 'night') g.weather.hour = 0;
    if (a === 'clearsky') g.weather.set('clear'); if (a === 'rain') g.weather.set('rain');
  }
}
export const ADMIN_PANEL_IDS = ['admin'];
