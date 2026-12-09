// Item database (gear.json), loot rolls, inventory + equipment + derived stats.
import data from '../data/gear.json';

export const ITEMS = Object.fromEntries(data.items.map((i) => [i.id, i]));
export const LOOT = data.lootTables;
export const START = data.startingLoadouts;
export const ENEMY_OUTFITS = data.enemyOutfits;
export const SETS = data.sets || [];
export const SLOTS = ['main', 'sub', 'head', 'body', 'hands', 'legs', 'feet', 'cape', 'charm'];
// set by game/loot.js (kept separate to avoid a circular import): scaled stats of an item instance
export const GEAR = { stats: null };

export function hash(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

export function rollLoot(table, seed, maxN = 3) {
  const t = LOOT[table] || LOOT.village; let s = seed >>> 0 || 7;
  const r = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  if (!t?.length || r() < 0.18) return [];
  const n = 1 + Math.floor(r() * maxN); const total = t.reduce((a, e) => a + e.w, 0); const out = [];
  for (let i = 0; i < n; i++) {
    let x = r() * total; const e = t.find((e) => (x -= e.w) < 0) || t[0]; const it = ITEMS[e.id]; if (!it) continue;
    const ex = out.find((o) => o.id === e.id && it.stack > 1 && o.qty < it.stack);
    if (ex) ex.qty++; else out.push({ id: e.id, qty: 1 });
  }
  return out;
}

export class Inventory {
  constructor() { this.items = []; this.equip = Object.fromEntries(SLOTS.map((s) => [s, null])); this.coins = 0; this.capacity = 40; }
  get weight() { return this.items.reduce((a, e) => a + (ITEMS[e.id]?.weight || 0) * e.qty, 0); }
  count(id) { return this.items.filter((e) => e.id === id).reduce((a, e) => a + e.qty, 0); }
  add(entry) {
    const it = ITEMS[entry.id]; if (!it) return false;
    if (it.type === 'key' && entry.id === 'coin') { this.coins += entry.qty; return true; }
    if (this.weight + it.weight * entry.qty > this.capacity + 0.001) return false;
    const ex = !entry.aff && this.items.find((e) => e.id === entry.id && it.stack > 1 && e.qty + entry.qty <= it.stack);
    if (ex) ex.qty += entry.qty; else this.items.push({ ...entry });
    return true;
  }
  take(index, qty = 1) { const e = this.items[index]; if (!e) return null; if (e.qty > qty) { e.qty -= qty; return { ...e, qty }; } this.items.splice(index, 1); return e; }
  takeId(id, qty = 1) { const i = this.items.findIndex((e) => e.id === id); return i >= 0 ? this.take(i, qty) : null; }
  mainType() { return ITEMS[this.equip.main?.id]?.weapon?.weaponType || 'unarmed'; }
  subType() { return ITEMS[this.equip.sub?.id]?.weapon?.weaponType || 'none'; }
  // Aggregate gear stats
  gearStats() {
    const s = { atk: 0, matk: 0, def: 0, mdef: 0, aspd: 1, range: 1.2, element: 'neutral', resist: {}, mods: {} };
    const st = (e) => (e ? (GEAR.stats ? GEAR.stats(e) : { atk: ITEMS[e.id]?.weapon?.atk || 0, matk: ITEMS[e.id]?.weapon?.matk || 0, def: ITEMS[e.id]?.armor?.def || 0, mdef: ITEMS[e.id]?.armor?.mdef || 0 }) : null);
    const main = ITEMS[this.equip.main?.id]?.weapon, sub = ITEMS[this.equip.sub?.id]?.weapon, ms = st(this.equip.main), ss = st(this.equip.sub);
    if (main) { s.atk += ms.atk; s.matk += ms.matk; s.aspd = main.aspd; s.range = main.range; s.element = main.element; s.statusOnHit = main.statusOnHit; }
    else { s.atk += 6; s.aspd = 1.4; s.range = 1.1; }
    if (sub && sub.weaponType !== 'shield') { s.atk += Math.round(ss.atk * 0.4); s.matk += Math.round(ss.matk * 0.6); }
    for (const sl of SLOTS) { const e = this.equip[sl]; const a = ITEMS[e?.id]?.armor; if (a) { const x = st(e); s.def += x.def; s.mdef += x.mdef; for (const [k, v] of Object.entries(a.resist || {})) s.resist[k] = (s.resist[k] || 0) + v; }
      for (const [k, v] of e?.aff || []) s.mods[k] = (s.mods[k] || 0) + v; }
    const ids = new Set(SLOTS.map((sl) => this.equip[sl]?.id).filter(Boolean));
    s.sets = SETS.filter((st2) => st2.pieces.every((p) => ids.has(p))).map((st2) => st2.name);
    return s;
  }
  save() { return { items: this.items, equip: this.equip, coins: this.coins }; }
  load(s) { this.items = s.items; this.equip = { ...this.equip, ...s.equip }; this.coins = s.coins || 0; }
}
