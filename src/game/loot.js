// Equipment v2: every dropped piece is an instance with rarity, item level, random affixes and an upgrade level.
// Bag entries keep the base id plus: r (rarity), lv (item level), aff [[key, value]...], up (0-10).
import { ITEMS, GEAR } from './items.js';

export const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
export const RARITY_COL = { common: '#c8c0b0', uncommon: '#7ad86a', rare: '#5aa8ff', epic: '#c87aff', legendary: '#ff9a2a' };
const R_MUL = { common: 1, uncommon: 1.06, rare: 1.14, epic: 1.24, legendary: 1.36 };
const N_AFF = { common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4 };

// [label, min at lv1, max at lv1, growth per item level, decimals]
export const AFFIX = {
  atk_pct: ['Attack', 3, 6, 0.22, 0, '%'], matk_pct: ['Magic', 3, 6, 0.22, 0, '%'], skill_dmg_pct: ['Skill damage', 4, 8, 0.25, 0, '%'],
  crit_pct: ['Crit chance', 1.5, 3, 0.07, 1, '%'], crit_dmg_pct: ['Crit damage', 8, 14, 0.45, 0, '%'],
  aspd_pct: ['Attack speed', 3, 6, 0.12, 0, '%'], cspd_pct: ['Cast speed', 3, 6, 0.12, 0, '%'], cdr_pct: ['Cooldown reduction', 2, 4, 0.08, 0, '%'],
  max_hp_pct: ['Max HP', 4, 8, 0.2, 0, '%'], def_pct: ['Defense', 5, 9, 0.22, 0, '%'], hp_regen_per_s: ['HP regen', 0.4, 1.2, 0.07, 1, '/s'],
  lifesteal_pct: ['Life steal', 1, 2.5, 0.05, 1, '%'], move_speed_pct: ['Move speed', 3, 6, 0.08, 0, '%'],
  element_dmg_fire_pct: ['Fire damage', 6, 12, 0.3, 0, '%'], element_dmg_frost_pct: ['Frost damage', 6, 12, 0.3, 0, '%'], element_dmg_storm_pct: ['Storm damage', 6, 12, 0.3, 0, '%'],
  element_dmg_holy_pct: ['Holy damage', 6, 12, 0.3, 0, '%'], element_dmg_shadow_pct: ['Shadow damage', 6, 12, 0.3, 0, '%'], dmg_vs_boss_pct: ['Damage vs bosses', 6, 12, 0.3, 0, '%'],
};
const WEAPON_AFF = ['atk_pct', 'matk_pct', 'skill_dmg_pct', 'crit_pct', 'crit_dmg_pct', 'aspd_pct', 'cspd_pct', 'lifesteal_pct', 'element_dmg_fire_pct', 'element_dmg_frost_pct', 'element_dmg_storm_pct', 'element_dmg_holy_pct', 'element_dmg_shadow_pct', 'dmg_vs_boss_pct'];
const ARMOR_AFF = ['max_hp_pct', 'def_pct', 'hp_regen_per_s', 'cdr_pct', 'move_speed_pct', 'crit_pct', 'skill_dmg_pct', 'lifesteal_pct', 'atk_pct', 'matk_pct'];

// upgrade materials (added to the item database at load)
export const MATS = {
  scrap_iron: { id: 'scrap_iron', name: 'Scrap Iron', type: 'material', rarity: 'common', weight: 0.1, stack: 99, value: 2, icon: 'ore', color: '#8a8a90', color2: '#4a4a50', desc: 'Salvaged from broken gear. The smith turns it into upgrades.' },
  arcane_dust: { id: 'arcane_dust', name: 'Arcane Dust', type: 'material', rarity: 'rare', weight: 0.05, stack: 99, value: 10, icon: 'misc', color: '#5aa8ff', color2: '#2a4a8a', desc: 'Glittering residue of enchanted gear. Needed for upgrades +5 and up.' },
  ember_core: { id: 'ember_core', name: 'Ember Core', type: 'material', rarity: 'epic', weight: 0.1, stack: 99, value: 40, icon: 'flask', color: '#ff7a2a', color2: '#8a2a0a', desc: 'A still-warm heart pulled from epic gear. Needed for upgrades +8 and up.' },
};
for (const m of Object.values(MATS)) ITEMS[m.id] = m;

export const isGear = (it) => !!it && !!it.slot && (it.weapon || it.armor || it.type === 'accessory');
export const rarityOf = (e) => e?.r || ITEMS[e?.id]?.rarity || 'common';
export const levelOf = (e) => e?.lv || 1;
export const nameOf = (e) => (ITEMS[e.id]?.name || e.id) + (e.up ? ` +${e.up}` : '');
const fmt = (k, v) => { const A = AFFIX[k]; return A ? `+${A[4] ? v.toFixed(A[4]) : Math.round(v)}${A[5]} ${A[0]}` : `${k} ${v}`; };
export const affixLines = (e) => (e.aff || []).map(([k, v]) => fmt(k, v));

// base stat multiplier: item level, rarity and upgrades
export const statMul = (e) => (1 + 0.06 * (levelOf(e) - 1)) * R_MUL[rarityOf(e)] * (1 + 0.08 * (e.up || 0));
export function itemStats(e) {
  const it = ITEMS[e.id]; if (!it) return {}; const k = isGear(it) ? statMul(e) : 1, w = it.weapon, a = it.armor;
  return { atk: w ? Math.round((w.atk || 0) * k) : 0, matk: w ? Math.round((w.matk || 0) * k) : 0, def: a ? Math.round((a.def || 0) * k) : 0, mdef: a ? Math.round((a.mdef || 0) * k) : 0 };
}
export function power(e) { if (!e) return 0; const s = itemStats(e); return Math.round(s.atk + s.matk + s.def + s.mdef + (e.aff?.length || 0) * 4 * (1 + levelOf(e) / 20)); }
export function gearScore(inv) { return Object.values(inv.equip).reduce((a, e) => a + (e ? power(e) : 0), 0); }

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296); }

export function rollRarity(r, ilvl, minTier = 0, luck = 0) {
  const w = [55, 28, 12, 4, 1].map((x, i) => x * (i ? 1 + (ilvl / 12 + luck) * i * 0.35 : 1));
  let t = r() * w.reduce((a, b) => a + b, 0), i = 0; while ((t -= w[i]) > 0 && i < 4) i++;
  return RARITIES[Math.max(i, minTier)];
}
export function rollAffixes(it, rar, ilvl, r) {
  const pool = [...(it.weapon && it.slot === 'main' ? WEAPON_AFF : ARMOR_AFF)]; const out = [];
  for (let n = 0; n < N_AFF[rar] && pool.length; n++) { const k = pool.splice(Math.floor(r() * pool.length), 1)[0]; const A = AFFIX[k]; const v = (A[1] + (A[2] - A[1]) * r()) + A[3] * (ilvl - 1); out.push([k, +v.toFixed(A[4] || 0)]); }
  return out;
}
// a fresh piece of gear for an item id
export function makeGear(id, ilvl, seed, opts = {}) {
  const it = ITEMS[id], r = rng(seed); const rar = opts.rarity || rollRarity(r, ilvl, opts.minTier || 0, opts.luck || 0);
  return { id, qty: 1, r: rar, lv: Math.max(1, Math.round(ilvl)), aff: rollAffixes(it, rar, ilvl, r), up: 0 };
}
// random gear drop for an enemy of a level; higher levels favour better base items
const GEAR_POOL = () => Object.values(ITEMS).filter((it) => isGear(it) && it.type !== 'clothing' && it.weapon?.weaponType !== 'quiver');
export function dropGear(ilvl, seed, opts = {}) {
  const r = rng(seed ^ 0x9e3779b9), pool = GEAR_POOL(); const want = Math.min(3, ilvl / 10);
  const scored = pool.map((it) => [it, Math.max(0.15, 2 - Math.abs(({ common: 0, uncommon: 1, rare: 2, epic: 3 }[it.rarity] || 0) - want))]);
  let t = r() * scored.reduce((a, [, w]) => a + w, 0); const pick = scored.find(([, w]) => (t -= w) < 0)?.[0] || pool[0];
  return makeGear(pick.id, ilvl, seed, opts);
}

// ---------- salvage & upgrade ----------
export function salvageYield(e) {
  const t = RARITIES.indexOf(rarityOf(e)), lv = levelOf(e), out = [{ id: 'scrap_iron', qty: 2 + Math.floor(lv / 6) + t * 2 + (e.up || 0) }];
  if (t >= 2) out.push({ id: 'arcane_dust', qty: t - 1 + Math.floor(lv / 15) }); if (t >= 3) out.push({ id: 'ember_core', qty: t - 2 });
  return out;
}
export const UP_CHANCE = [1, 1, 1, 1, 1, 0.85, 0.7, 0.55, 0.42, 0.3];
export function upgradeCost(e) {
  const u = e.up || 0, lv = levelOf(e); const c = { coins: Math.round(25 * (u + 1) * (1 + lv / 8)), mats: [{ id: 'scrap_iron', qty: 2 + u * 2 }] };
  if (u >= 4) c.mats.push({ id: 'arcane_dust', qty: u - 3 }); if (u >= 7) c.mats.push({ id: 'ember_core', qty: u - 6 }); return c;
}

GEAR.stats = itemStats;
