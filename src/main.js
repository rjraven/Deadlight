import './ui/style.css';
import * as THREE from 'three';
import { PixelRenderer } from './core/pixel.js';
import { Sfx } from './core/audio.js';
import { buildVillage, tryLoadSplat } from './world/village.js';
import { buildRegions } from './world/regions.js';
import { buildRoom } from './world/rooms.js';
import { Weather, LightPool } from './world/weather.js';
import { WetReflection } from './world/reflect.js';
import { PaintProjector } from './world/paint.js';
import VILLAGE from './data/village.json';
import { loadBase } from './actors/vrm.js';
import { Actor, collide, collidersNear } from './actors/actor.js';
import { Undead } from './actors/undead.js';
import { Boss } from './actors/boss.js';
import { Horse } from './actors/horse.js';
import { Rig, COMBOS, ACTIONS, SKILL_ANIMS } from './actors/rig.js';
import * as RIG from './actors/rig.js'; // optional tables (DASH_ANIMS, IDLE_FIDGETS, NPC_IDLES) when the animator provides them
import { ITEMS, START, Inventory, rollLoot, hash } from './game/items.js';
import { Combat } from './game/combat.js';
import { Skills, SKILL_DATA, SKILLS } from './game/skills.js';
import { Summon, Trap } from './game/summons.js';
import { Indicator } from './game/indicator.js';
import { Plates } from './ui/plates.js';
import { Streamer } from './world/stream.js';
import { Events } from './game/events.js';
import { Quests } from './game/quests.js';
import QUEST_DATA from './data/quests.json';
import { dropGear, salvageYield, upgradeCost, UP_CHANCE, isGear, nameOf, rarityOf } from './game/loot.js';
import { Admin } from './admin.js'; // development cheats — remove for release
import { Camps, scaleEnemy, makeChampion, killXP, villageLevel, VARIANTS } from './game/progression.js';
import { onCounter } from './game/mechanics.js';
import { VFX } from './game/vfx.js';
import { HUD } from './ui/hud.js';

const SAVE_KEY = 'deadlight_knight_v1';
const V = new THREE.Vector3();
const WEAP = SKILL_DATA.stats.weapons_main_starter;
// Starting weapon kits (chosen on the title screen)
const KITS = {
  sword: { label: 'Sword & Shield', items: ['rusty_sword', 'wooden_buckler'], tip: 'Balanced. Block with the shield, combo up close.' },
  dagger: { label: 'Sword & Dagger', items: ['rusty_sword', 'butchers_knife'], tip: 'Fast. Extra dagger stab on every finisher.' },
  greatsword: { label: 'Greatsword', items: ['pitted_claymore'], tip: 'Slow, wide, heavy. Big finishers.' },
  gauntlet: { label: 'Gauntlets', items: ['iron_knuckles'], tip: 'Rapid punches and dash strikes.' },
  bow: { label: 'Bow', items: ['hunting_bow', 'leather_quiver'], tip: 'Hold to draw, release to shoot. Keep distance.' },
  staff: { label: 'Staff', items: ['oak_staff'], tip: 'Magic bolts and burst casts.' },
  tome: { label: 'Tome', items: ['apprentice_primer'], tip: 'Long-range spells, weak up close.' },
};
const DASH_CD = 1.1; // seconds to recharge one dash
const DASH_MAX = 3; // charges: up to three dashes back to back, each with its own move
// Zones (checked in order). First combat zone: Old Graveyard Fields, guarded by the Barrow Warden on Barrow Hill.
const REGION_FILES = import.meta.glob('./data/regions.json', { eager: true, import: 'default' });
export const REGIONS = Object.values(REGION_FILES)[0]?.regions || [];
export const ZONES = [
  { id: 'barrow', name: 'Barrow Hill', sub: 'Mini-boss · The Barrow Warden', lvl: '5+', test: (x, z) => Math.hypot(x + 51, z + 47) < 12, color: '#c84a4a' },
  { id: 'graveyard', name: 'Old Graveyard Fields', sub: 'First hunting ground · restless dead by day', lvl: '1-4', test: (x, z) => x < -30 && z < -18, color: '#b08a5a' },
  { id: 'village', name: 'Wickhollow', sub: 'Safe by day · lanterns keep the dead away', lvl: '', test: (x, z) => Math.hypot(x, z + 4) < 34, color: '#e8c66a' },
  { id: 'eastwatch', name: 'East Watch', sub: 'The broken palisade', lvl: '3-6', test: (x) => x > 40, color: '#8aa0c8' },
  { id: 'meadows', name: 'Southern Meadows', sub: 'Misty hills and the old barn', lvl: '2-5', test: (x, z) => z > 30, color: '#8ac87a' },
  { id: 'pinewood', name: 'Northern Pinewood', sub: 'Wraiths drift between the trees at night', lvl: '3-6', test: (x, z) => z < -36, color: '#6a9a8a' },
  { id: 'outskirts', name: 'Wickhollow Outskirts', sub: '', lvl: '1-3', test: () => true, color: '#a8a8a0' },
];
{ // the far regions come first so their borders win over the broad village zones
  const inPoly = (P, x, z) => { let ins = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, zi] = P[i], [xj, zj] = P[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins; } return ins; };
  for (const R of [...REGIONS].reverse()) ZONES.unshift({ id: R.id, name: R.name, sub: R.sub || '', lvl: `${R.lvl[0]}-${R.lvl[1]}`, color: R.color || '#c8b8a0', region: R,
    test: R.area.type === 'circle' ? (x, z) => Math.hypot(x - R.area.x, z - R.area.z) < R.area.r : (x, z) => inPoly(R.area.pts, x, z) });
}
export const zoneAt = (x, z) => ZONES.find((zn) => zn.test(x, z));
const UNARMED = { basic_interval: 0.45, basic_ratio: 0.7, basic_scale: 'atk', mp_on_basic_hit: 2 };
const OBJ = [
  { id: 'talk', text: 'Speak with Brother Osric at the chapel' },
  { id: 'learn', text: 'Learn a skill (K)' },
  { id: 'slay', text: 'Lay 6 of the restless dead to rest' },
  { id: 'chain', text: 'Land a 3-step chain' },
  { id: 'horse', text: 'Find a horse (rare)' },
  { id: 'barrow', text: 'Face what waits at the barrow' },
];

class Game {
  constructor() {
    this.canvas = document.getElementById('c');
    this.px = new PixelRenderer(this.canvas);
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#0a0810');
    this.sfx = new Sfx(); this.keys = new Set(); this.paused = false; this.mode = 'loading'; this.time = 0;
    this.inv = new Inventory(); this.containers = new Map(); this.done = new Set(); this.examined = new Set(); this.kills = 0;
    this.mouse = new THREE.Vector2(0, 0); this.joy = { x: 0, z: 0 }; this.tapT = {}; this.summonList = []; this.trapList = []; this.horses = []; this.npcs = [];
    this.skillData = SKILL_DATA; this.zones = ZONES; this.zoneAt = zoneAt;
  }

  async boot() {
    const status = document.getElementById('loading');
    this.refl = new WetReflection(); this.weather = new Weather(this.scene); this.lightPool = new LightPool(this.scene, 14);
    this.fill = new THREE.PointLight('#c8b8ff', 2, 7, 2); this.scene.add(this.fill);
    this.fxLights = Array.from({ length: 5 }, () => { const l = new THREE.PointLight('#fff', 0, 5, 2); l.userData.free = true; this.scene.add(l); return l; });
    this.areas = { village: buildVillage(VILLAGE, this.refl) };
    buildRegions(this.areas.village, REGIONS); // outer regions (notes/regions.md)
    for (const b of VILLAGE.buildings) if (b.enterable) this.areas[b.id] = buildRoom(b, VILLAGE.interiors[b.id]);
    for (const A of Object.values(this.areas)) A.enemies = [];
    status.textContent = 'Waking the wanderers…';
    const [male, female] = await Promise.all([loadBase('models/male.vrm', 'male'), loadBase('models/female.vrm', 'female')]);
    this.bases = { male, female };
    for (const id of Object.keys(this.areas)) tryLoadSplat(this.areas[id], `assets/splats/${id}.spz`);
    // Reflections: every frame when the ground is wet, every 3rd frame when only the stream reflects.
    this.px.preRender = (r, s, c) => { r.shadowMap.needsUpdate = true; this.reflTick = ((this.reflTick || 0) + 1) % 3; if (!this.area?.indoor && (this.weather.wet > 0.3 || this.reflTick === 0)) this.refl.render(r, s, c, this.px.rw, this.px.rh); };
    this.px.renderer.shadowMap.autoUpdate = false;
    await this.initPaint();
    this.skills = new Skills(this);
    this.hud = new HUD(this); this.admin = new Admin(this); this.admin.mount(); this.plates = new Plates(this); this.streamer = new Streamer(this);
    this.combat = new Combat(this); this.vfx = new VFX(this); this.indicator = new Indicator(this); this.aiming = null;
    this.bindInput();
    status.remove();
    this.title();
    let last = performance.now();
    const loop = (t) => { const dt = Math.min(0.05, (t - last) / 1000); last = t; try { this.frame(dt); } catch (e) { console.error(e); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  // ---------- painted village (Google Flow tiles, see notes/painted-village.md) ----------
  async initPaint() {
    const V = this.areas.village, P = (this.paint = new PaintProjector(this.px.yaw, this.px.pitch));
    P.applyTree(V.placeholder); P.bakeDepth(this.px.renderer, V.placeholder);
    this.waterMats = []; V.placeholder.traverse((o) => { if (o.material?.userData?.water && !this.waterMats.includes(o.material)) this.waterMats.push(o.material); });
    try {
      const list = await (await fetch('assets/paint/manifest.json', { cache: 'no-cache' })).json();
      await P.load(list.map((t) => ({ i: t.i, j: t.j, url: `assets/paint/${t.file}` })));
    } catch { /* no paintings yet */ }
  }
  // Top-down picture of the (painted) village for the map screen. Rendered once; markers are drawn on top.
  renderTopMap(size = 1024, half = 236) {
    const r = this.px.renderer, cam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 300);
    cam.position.set(0, 150, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    const hidden = []; for (const o of this.scene.children) if (o !== this.area.group && !o.isLight && o.visible) { o.visible = false; hidden.push(o); }
    const W = this.weather, keep = [W.hemi.intensity, W.sun.intensity]; W.hemi.intensity = 2.2; W.sun.intensity = 1.2;
    const pool = this.lightPool.lights.map((l) => l.intensity); for (const l of this.lightPool.lights) l.intensity = 0;
    const fades = (this.area.fades || []).flatMap((f) => f.mats.map((m) => [m, m.userData.fade.value])); for (const [m] of fades) m.userData.fade.value = 1;
    const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType }); r.setRenderTarget(rt); r.clear(); r.render(this.scene, cam); r.setRenderTarget(null);
    for (const o of hidden) o.visible = true; W.hemi.intensity = keep[0]; W.sun.intensity = keep[1]; this.lightPool.lights.forEach((l, k) => (l.intensity = pool[k])); for (const [m, v] of fades) m.userData.fade.value = v;
    const buf = new Uint16Array(size * size * 4); r.readRenderTargetPixels(rt, 0, 0, size, size, buf); rt.dispose();
    const cv = document.createElement('canvas'); cv.width = cv.height = size; const ctx = cv.getContext('2d'), im = ctx.createImageData(size, size), h2f = THREE.DataUtils.fromHalfFloat;
    const aces = (x) => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const si = ((size - 1 - y) * size + x) * 4, di = (y * size + x) * 4; for (let k = 0; k < 3; k++) im.data[di + k] = Math.pow(aces(h2f(buf[si + k])), 1 / 2.2) * 255; im.data[di + 3] = 255; }
    ctx.putImageData(im, 0, 0); this.mapImage = cv; this.mapHalf = half; return cv;
  }

  // Art tool: render the padded guide for tile (i,j) as a PNG data URL (no characters, rain or HUD).
  // Semantic guide: flat class colours (road yellow, dirt orange, water blue, grass green, everything else red).
  renderSemantic(i, j, size = 512) {
    const P = this.paint, r = this.px.renderer, cam = P.tileCamera(i, j), swaps = [];
    const C = { road: new THREE.MeshBasicMaterial({ color: '#ffd000' }), dirt: new THREE.MeshBasicMaterial({ color: '#ff6000' }), water: new THREE.MeshBasicMaterial({ color: '#0050ff' }), ground: new THREE.MeshBasicMaterial({ color: '#00b000' }), other: new THREE.MeshBasicMaterial({ color: '#ff0000' }) };
    for (const m of Object.values(C)) m.toneMapped = false;
    this.area.group.traverse((o) => { if (!o.isMesh || !o.visible) return; const u = o.material?.userData || {};
      const k = o.material?.isShaderMaterial ? null : u.road ? 'road' : u.dirt ? 'dirt' : u.water ? 'water' : u.ground ? 'ground' : 'other';
      if (!k) { o.visible = false; swaps.push([o, null]); return; } swaps.push([o, o.material]); o.material = C[k]; });
    const hidden = []; for (const o of this.scene.children) if (o !== this.area.group && o.visible) { o.visible = false; hidden.push(o); }
    const bg = this.scene.background; this.scene.background = new THREE.Color('#000000');
    const rt = new THREE.WebGLRenderTarget(size, size); r.setRenderTarget(rt); r.clear(); r.render(this.scene, cam); r.setRenderTarget(null);
    this.scene.background = bg; for (const o of hidden) o.visible = true;
    for (const [o, m] of swaps) { if (m) o.material = m; else o.visible = true; }
    const buf = new Uint8Array(size * size * 4); r.readRenderTargetPixels(rt, 0, 0, size, size, buf); rt.dispose();
    const cv = document.createElement('canvas'); cv.width = cv.height = size; const ctx = cv.getContext('2d'), im = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) im.data.set(buf.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    ctx.putImageData(im, 0, 0); return cv.toDataURL('image/png');
  }
  renderGuide(i, j, size = 1024) {
    const P = this.paint, r = this.px.renderer, cam = P.tileCamera(i, j), c = P.tileCenter(i, j);
    const on = P.uniforms.uPOn.value; P.uniforms.uPOn.value = 0;
    this.lightPool.update(this.area.lights, c, this.time, this.weather.grade?.night ?? 0);
    this.weather.update(0.0001, c, this.px.yaw, this.area.colliders); r.shadowMap.needsUpdate = true;
    // flat bright daylight so the layout reads clearly for the painter
    const W = this.weather, keep = { hc: W.hemi.color.clone(), hg: W.hemi.groundColor.clone(), hi: W.hemi.intensity, si: W.sun.intensity, sc: W.sun.color.clone() };
    W.hemi.color.set('#ffffff'); W.hemi.groundColor.set('#9a9a9a'); W.hemi.intensity = 2.4; W.sun.intensity = 1.6; W.sun.color.set('#fff4e0');
    W.sun.position.copy(c).add(new THREE.Vector3(-8, 25, -14)); W.sun.target.position.copy(c);
    const pool = this.lightPool.lights.map((l) => l.intensity); for (const l of this.lightPool.lights) l.intensity = 0;
    const waters = []; this.area.group.traverse((o) => { if (o.material?.userData?.water) waters.push([o.material, o.material.color.getHex(), o.material.metalness, o.material.map]); if (o.material?.userData?.road && !waters.some((w) => w[0] === o.material)) waters.push([o.material, o.material.color.getHex(), o.material.metalness, o.material.map, 'road']); });
    for (const [m, , , , kind] of waters) { if (kind === 'road') { m.color.set('#f0d8b0'); continue; } m.color.set('#5ab8c8'); m.metalness = 0; m.map = null; m.needsUpdate = true; }
    const overlays = []; this.area.group.traverse((o) => { if (o.isMesh && o.material?.isShaderMaterial && o.visible) { o.visible = false; overlays.push(o); } });
    const hidden = []; for (const o of this.scene.children) if (o !== this.area.group && !o.isLight && o.visible) { o.visible = false; hidden.push(o); }
    const fx = this.fill.intensity; this.fill.intensity = 0;
    const fades = (this.area.fades || []).flatMap((f) => f.mats.map((m) => [m, m.userData.fade.value])); for (const [m] of fades) m.userData.fade.value = 1;
    const rt = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType });
    r.setRenderTarget(rt); r.clear(); r.render(this.scene, cam); r.setRenderTarget(null);
    for (const o of hidden) o.visible = true; for (const [m, v] of fades) m.userData.fade.value = v; this.fill.intensity = fx; P.uniforms.uPOn.value = on;
    for (const o of overlays) o.visible = true; for (const [m, c, mt, mp] of waters) { m.color.setHex(c); m.metalness = mt; m.map = mp; m.needsUpdate = true; } W.hemi.color.copy(keep.hc); W.hemi.groundColor.copy(keep.hg); W.hemi.intensity = keep.hi; W.sun.intensity = keep.si; W.sun.color.copy(keep.sc); this.lightPool.lights.forEach((l, k) => (l.intensity = pool[k]));
    const buf = new Uint16Array(size * size * 4); r.readRenderTargetPixels(rt, 0, 0, size, size, buf); rt.dispose();
    const cv = document.createElement('canvas'); cv.width = cv.height = size; const ctx = cv.getContext('2d'), im = ctx.createImageData(size, size);
    const h2f = THREE.DataUtils.fromHalfFloat, ex = 1.0;
    const aces = (x) => { x *= ex; return Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14))); };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const si = ((size - 1 - y) * size + x) * 4, di = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) im.data[di + k] = Math.round(Math.pow(aces(h2f(buf[si + k])), 1 / 2.2) * 255);
      im.data[di + 3] = 255;
    }
    ctx.putImageData(im, 0, 0); return cv.toDataURL('image/png');
  }

  // ---------- title ----------
  title() {
    this.mode = 'title'; this.setArea('village'); document.body.classList.add('intitle');
    document.getElementById('townName').textContent = `${VILLAGE.name.toUpperCase()} · ${VILLAGE.region}`;
    this.preview = {}; const sp = VILLAGE.playerSpawn;
    for (const [i, s] of ['male', 'female'].entries()) {
      const a = new Actor(this.bases[s]); a.dress(this.loadoutEquip(s)); a.pos.set(sp.x - 0.7 + i * 1.4, 0, sp.z); a.yaw = Math.PI / 4; a.group.rotation.y = a.yaw;
      this.scene.add(a.group); this.preview[s] = a;
    }
    this.camTarget = new THREE.Vector3(sp.x, 0.9, sp.z); this.pick = 'male';
    const btns = document.querySelectorAll('#pick button'); const sel = (s) => { this.pick = s; btns.forEach((b) => b.classList.toggle('on', b.dataset.s === s)); };
    btns.forEach((b) => (b.onclick = () => sel(b.dataset.s))); sel('male');
    const kitEl = document.getElementById('kit'); this.kit = 'sword';
    kitEl.innerHTML = Object.entries(KITS).map(([k, v]) => `<button data-k="${k}">${v.label.toUpperCase()}</button>`).join('') + '<p id="kitTip"></p>';
    const pickKit = (k) => { this.kit = k; kitEl.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k)); document.getElementById('kitTip').textContent = KITS[k].tip;
      for (const [s2, a] of Object.entries(this.preview)) { a.dress(this.loadoutEquip(s2, k)); } };
    kitEl.querySelectorAll('button').forEach((b) => (b.onclick = () => pickKit(b.dataset.k))); pickKit('sword');
    document.getElementById('btnStart').onclick = () => this.start(null);
    const save = localStorage.getItem(SAVE_KEY); const cb = document.getElementById('btnCont'); cb.style.display = save ? '' : 'none'; cb.onclick = () => this.start(JSON.parse(save));
    document.getElementById('btnRetry').onclick = () => this.respawn();
  }
  loadoutEquip(sex, kit = this.kit || 'sword') {
    const eq = {}; for (const id of START['wanderer_' + sex] || []) { const it = ITEMS[id]; if (it?.slot && !eq[it.slot] && it.slot !== 'main' && it.slot !== 'sub') eq[it.slot] = { id, qty: 1 }; }
    for (const id of KITS[kit]?.items || []) { const it = ITEMS[id]; if (it?.slot) eq[it.slot] = { id, qty: 1 }; }
    return eq;
  }

  start(save) {
    this.sfx.start(); document.getElementById('title').classList.add('hidden'); document.body.classList.remove('intitle');
    for (const a of Object.values(this.preview)) this.scene.remove(a.group);
    const sex = save?.sex || this.pick;
    const p = (this.player = new Actor(this.bases[sex], { mask: 1 }));
    Object.assign(p, { sex, team: 'player', actor: p, status: {}, radius: 0.32, iframes: 0, basicCd: 0, combo: 0, comboT: 0, lockT: 0, st: 100, mp: 60, hp: 120, ward: 0 });
    this.scene.add(p.group);
    if (save) this.load(save);
    else {
      const eq = this.loadoutEquip(sex); Object.assign(this.inv.equip, eq);
      for (const id of START['wanderer_' + sex] || []) { const it = ITEMS[id]; if (!it?.slot) this.inv.add({ id, qty: 1 }); }
      p.pos.set(VILLAGE.playerSpawn.x, 0, VILLAGE.playerSpawn.z); this.areaId = 'village';
      this.hud.dialog(VILLAGE.name, VILLAGE.tagline, 6000);
    }
    p.dress(this.inv.equip); this.skills.applyPlayerStats();
    if (!save) { p.hp = p.stats.maxhp; p.mp = p.stats.maxmp; p.st = p.stats.maxst; }
    this.admin.boost();
    this.spawnWorld(); this.quests.load(this.pendingQuests); this.quests.init();
    this.setArea(this.areaId || 'village', p.pos.clone());
    this.mode = 'play'; this.autosave = 0;
  }

  // ---------- test tools (F8 kit, F9 enemies, F2 fps) ----------
  testKit() {
    const sk = this.skills, inv = this.inv; sk.level = Math.max(sk.level, 15); sk.sp += 60; sk.statPts += 20; inv.capacity = 300; inv.coins += 500;
    const seen = new Set();
    for (const it of Object.values(ITEMS)) {
      const wt = it.weapon?.weaponType; if (wt && !seen.has(wt)) { seen.add(wt); inv.add({ id: it.id, qty: 1 }); }
      if (it.type === 'consumable' || it.type === 'throwable' || it.type === 'tool') inv.add({ id: it.id, qty: Math.min(5, it.stack || 1) });
      if (it.type === 'skill_tome') inv.add({ id: it.id, qty: 1 });
    }
    sk.applyPlayerStats(); const p = this.player; p.hp = p.stats.maxhp; p.mp = p.stats.maxmp; p.st = p.stats.maxst;
    this.spawnTraining(); this.hud.banner('TEST KIT');
    this.hud.toast('+60 SP, LV 15, every weapon type, potions, throwables, tomes'); this.hud.toast('K: learn skills · B: equip & drag items to 1–6 · F9: more enemies');
  }
  spawnTraining() {
    if (this.area.indoor) return this.hud.toast('Go outside first');
    const p = this.player, A = this.area, types = ['ghoul', 'ghoul', 'ghoul', 'revenant', 'wraith'];
    types.forEach((t, k) => {
      const seed = hash('train' + this.time + k), ang = k / types.length * Math.PI * 2, r = 6 + (k % 2) * 2;
      const u = new Undead(this.bases[seed % 2 ? 'male' : 'female'], t, seed, { x: p.pos.x + Math.cos(ang) * r, z: p.pos.z + Math.sin(ang) * r, nightOnly: false, spawnId: 'train:' + seed });
      u.training = true; A.enemies.push(u); this.scene.add(u.group);
    });
    this.hud.toast('Training undead spawned');
  }
  toggleFps() {
    let el = document.getElementById('fps');
    if (el) { el.remove(); this.fpsOn = false; return; }
    el = document.createElement('div'); el.id = 'fps'; document.body.appendChild(el); this.fpsOn = true;
    const gl = this.px.renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpuName = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    this.fpsAcc = 0; this.fpsN = 0;
  }

  spawnAdds(pos, n) {
    for (let k = 0; k < n; k++) { const seed = hash('add' + this.time + k), a = k / n * Math.PI * 2;
      const u = new Undead(this.bases[seed % 2 ? 'male' : 'female'], 'ghoul', seed, { x: pos.x + Math.cos(a) * 3, z: pos.z + Math.sin(a) * 3, spawnId: 'add:' + seed });
      u.state = 'chase'; u.actor.rig.play('z_rise', 1.2); this.area.enemies.push(u); this.scene.add(u.group); }
  }
  updateZone(dt) {
    const p = this.player, z = zoneAt(p.pos.x, p.pos.z); if (this.area.indoor) return;
    if (z.id !== this.zoneId) { const first = this.zoneId == null; this.zoneId = z.id; if (!first) { this.hud.banner(z.name.toUpperCase()); if (z.sub) this.hud.toast(z.sub + (z.lvl ? ` · LV ${z.lvl}` : '')); } }
  }

  // ---------- world population ----------
  spawnWorld() {
    const A = this.areas.village; const dead = this.deadSpawns || new Set();
    VILLAGE.enemySpawns.forEach((s, si) => {
      for (let k = 0; k < s.count; k++) {
        const seed = hash(`e${si}:${k}`); const ang = (seed % 628) / 100, r = (seed % 100) / 100 * s.radius;
        const id = `${si}:${k}`; const sex = seed % 3 ? 'male' : 'female';
        const isBoss = s.type === 'revenant' && Math.hypot(s.x + 52, s.z + 48) < 4;
        const o = { x: s.x + Math.cos(ang) * r, z: s.z + Math.sin(ang) * r, nightOnly: s.night_only, spawnId: id, dead: dead.has(id) };
        const u = isBoss ? new Boss(this.bases.male, seed, { ...o, x: s.x, z: s.z }) : new Undead(this.bases[sex], s.type, seed, o);
        if (isBoss) this.boss = u;
        u.xpBase = SKILL_DATA.progression.xp_curve.enemy_xp?.[s.type] || 15; if (!isBoss) { scaleEnemy(u, villageLevel(o.x, o.z)); if (hash('champ' + id + this.weather.day) % 100 < 5) makeChampion(u, seed); } else { u.lvl = 8; u.xp = u.D.xp; }
        if (u.dead) u.group.visible = false; A.enemies.push(u);
      }
    });
    if (!this.camps) { this.camps = new Camps(this); this.camps.load(REGIONS); this.events = new Events(this, REGIONS); this.quests = this.quests || new Quests(this, REGIONS, QUEST_DATA); }
    if (!this.boardBuilt) { this.boardBuilt = true; // bounty board at the edge of the square (built once)
      const bx = VILLAGE.plaza.x + 7.5, bz = VILLAGE.plaza.z + 3; const wood = new THREE.MeshStandardMaterial({ color: '#5a3e28', roughness: 0.9 }), paper = new THREE.MeshStandardMaterial({ color: '#e8dcc0', roughness: 1 });
      const b = new THREE.Group(); for (const dx of [-0.7, 0.7]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2, 0.12), wood); post.position.set(dx, 1, 0); b.add(post); }
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1, 0.08), wood); board.position.y = 1.45; b.add(board);
      for (let i = 0; i < 4; i++) { const n = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.38), paper); n.position.set(-0.55 + i * 0.36, 1.45 + (i % 2) * 0.08, 0.05); n.rotation.z = (i - 1.5) * 0.06; b.add(n); }
      b.position.set(bx, 0, bz); b.rotation.y = -Math.PI / 4; A.group.add(b); A.colliders.push({ t: 'b', x0: bx - 0.5, x1: bx + 0.5, z0: bz - 0.5, z1: bz + 0.5 });
      A.interact.push({ kind: 'board', pos: new THREE.Vector3(bx, 0, bz), radius: 1.8, label: 'Bounty Board', id: 'board' });
    }
    // NPCs
    const npcOutfits = [['priest_vestments', 'priest_circlet'], ['smith_apron', 'worn_trousers', 'worn_boots'], ['patched_tunic', 'worn_trousers', 'straw_hat']];
    VILLAGE.npcs.forEach((n, i) => {
      const a = new Actor(this.bases[i === 1 ? 'female' : 'male'], { kind: 'npc', mask: 3 }); const eq = {};
      for (const id of npcOutfits[i % 3]) { const it = ITEMS[id] || Object.values(ITEMS).find((x) => x.slot === 'body' && x.type === 'clothing'); if (it?.slot) eq[it.slot] = { id: it.id, qty: 1 }; }
      a.dress(eq); a.pos.set(n.x, 0, n.z); a.yaw = Math.PI / 4; a.group.rotation.y = a.yaw; A.group.add(a.group);
      Object.assign(a, { npc: n, line: 0 }); this.npcs.push(a);
      A.interact.push({ kind: 'talk', pos: a.pos, radius: 1.6, label: n.name, npc: a, id: 'npc:' + n.id });
    });
    // Horses: rare, rolled per day
    const day = this.weather.day;
    VILLAGE.horseSpawns.forEach((h, i) => {
      const owned = this.ownedHorse === i; const r = (hash(`horse${i}:${day}`) % 1000) / 1000;
      if (!owned && r > h.chance) return;
      const coats = ['#6a4a32', '#3a2a22', '#a89a88', '#8a6a4a']; const hs = new Horse(coats[i % 4]); hs.pos.set(h.x, 0, h.z); hs.yaw = (i * 1.3) % 6; hs.group.rotation.y = hs.yaw; hs.setMask(3);
      hs.home = hs.pos.clone(); hs.idx = i; hs.note = h.note; A.group.add(hs.group); this.horses.push(hs);
      A.interact.push({ kind: 'horse', pos: hs.pos, radius: 2.0, label: 'Horse', horse: hs, id: 'horse:' + i });
    });
  }

  // ---------- areas ----------
  setArea(id, spawn = null) {
    if (this.area) this.scene.remove(this.area.group);
    for (const e of this.area?.enemies || []) this.scene.remove(e.group);
    this.areaId = id; this.area = this.areas[id]; this.scene.add(this.area.group);
    for (const e of this.area.enemies) this.scene.add(e.group);
    this.weather.indoor = !!this.area.indoor;
    if (this.paint) this.paint.uniforms.uPOn.value = id === 'village' && this.paint.count ? 1 : 0;
    this.scene.background.set(this.area.indoor ? '#040306' : '#0a0810');
    for (const s of this.summonList) s.group.visible = !this.area.indoor || s.fly;
    if (spawn && this.player) this.player.pos.copy(spawn);
    if (this.player) this.camTarget = this.player.pos.clone().setY(0.9);
  }
  enter(bid) { if (this.player.mounted) return this.hud.toast('Dismount first'); const A = this.areas[bid]; this.sfx.door(); this.px.grade.uniforms.flash.value = -0.6; this.setArea(bid, A.exit.clone()); if (A.tagline) this.hud.toast(A.tagline); this.save(true); }
  leave() { const door = this.areas.village.interact.find((i) => i.target === this.area.building.id); this.sfx.door(); this.px.grade.uniforms.flash.value = -0.6; this.setArea('village', door.pos.clone()); this.save(true); }

  // ---------- helpers used by combat/skills ----------
  get enemies() { return this.area.enemies.filter((e) => !e.dead && e.group.parent); }
  targetsFor(team) { if (team === 'player') return this.enemies; const out = this.player && !this.player.dead ? [this.player] : []; return out.concat(this.summonList.filter((s) => !s.dead)); }
  enemiesNear(pos, r, team = 'player') { return this.targetsFor(team).filter((e) => e.pos.distanceTo(pos) < r); }
  blocked(pos) { for (const c of collidersNear(this.area.colliders, pos.x, pos.z, 0.5)) if (c.t === 'b' && pos.x > c.x0 && pos.x < c.x1 && pos.z > c.z0 && pos.z < c.z1 && pos.y < 4) return true; return false; }
  collide(pos, r) { collide(pos, r, this.area.colliders); }
  flashLight(pos, color, intensity, distance) { const l = this.fxLight(pos, color, intensity, distance); l.position.y = 1.6; setTimeout(() => (l.userData.free = true), 70); return l; }
  // brief freeze on heavy impacts: makes hits feel weighty
  hitStop(s) { this.hitStopT = Math.max(this.hitStopT || 0, s); }
  fxLight(pos, color, intensity, distance) { const l = this.fxLights.find((l) => l.userData.free) || this.fxLights[0]; l.userData.free = false; l.color.set(color); l.intensity = intensity; l.distance = distance; l.position.copy(pos); return l; }
  spawnSummon(kind, dur, cap) { const live = this.summonList.filter((s) => !s.dead); if (live.length >= cap) live[0].remove(); this.summonList.push(new Summon(this, kind, dur)); }
  placeTrap(pos, sh, hit, statuses, cap) { const live = this.trapList.filter((t) => !t.dead); if (live.length >= cap) live[0].remove(); this.trapList.push(new Trap(this, pos, sh, hit, statuses)); }
  // Albion-style aiming: skills show where they land while the key is held; release (or LMB) casts, RMB/Esc cancels.
  startAim(i, key) {
    const d = this.skills.slotDef(i); if (!d) return;
    const t = d.shape?.type; if (!t || ['potion', 'buff_self', 'counter', 'toggle', 'heal', 'summon', 'passive'].includes(t)) return this.skills.use(i);
    if (!this.skills.usable(i)) return this.skills.use(i); // lets use() show the 'not ready' feedback
    this.aiming = { slot: i, key, t0: this.time }; this.indicator.show(d); this.sfx.play?.('ui_click');
  }
  releaseAim() { const a = this.aiming; if (!a) return; this.aiming = null; this.indicator.hide(); this.skills.use(a.slot, { held: this.time - a.t0 }); }
  cancelAim() { this.aiming = null; this.indicator.hide(); }

  aimPoint() {
    const p = this.player;
    if (this.usingTouch || this.mouseIdle) { const e = this.enemies.filter((e) => e.pos.distanceTo(p.pos) < 14).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0]; if (e) return e.pos.clone(); return p.pos.clone().add(new THREE.Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw)).multiplyScalar(4)); }
    const rc = new THREE.Raycaster(); rc.setFromCamera(this.mouse, this.px.cam);
    const t = -rc.ray.origin.y / rc.ray.direction.y; return rc.ray.origin.clone().addScaledVector(rc.ray.direction, t).setY(0);
  }
  noise(r) { this.lastNoise = { r, pos: this.player.pos.clone() }; }

  // ---------- input ----------
  bindInput() {
    const MOVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
    addEventListener('keydown', (e) => {
      if (['Tab', 'Space', 'F5', 'F9', 'F10'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (this.mode === 'title' && e.code === 'Enter') return this.start(null);
      if (this.mode !== 'play') return;
      if (MOVE.includes(e.code)) { const now = performance.now(); if (now - (this.tapT[e.code] || 0) < 280) this.sprintLatch = true; this.tapT[e.code] = now; }
      if (e.code === 'Escape' && this.aiming) { this.cancelAim(); return; }
      if (e.code === 'Escape') { const was = this.hud.anyOpen; this.hud.closeAll(); this.hud.hideDialog(); if (!was) this.hud.toggleSettings(); return; }
      if (e.code === 'KeyO') return this.hud.toggleSettings();
      if (e.code === 'F10' && this.admin.on) { e.preventDefault(); return this.admin.toggle(); }
      if (e.code === 'KeyB' || e.code === 'KeyI' || e.code === 'Tab') return this.hud.toggleInv(null);
      if (e.code === 'KeyK') return this.hud.toggleSkills();
      if (e.code === 'KeyJ') return this.hud.toggleJournal();
      if (e.code === 'KeyM') return this.hud.toggleMap();
      if (this.hud.anyOpen) return;
      if (e.code === 'KeyE') this.interact();
      if (e.code === 'Space') this.roll();
      if (e.code.startsWith('Digit')) { const n = +e.code.slice(5); if (n >= 1 && n <= 6) this.startAim(n - 1, e.code); }
      { const b = ['KeyQ', 'KeyR', 'KeyF', 'KeyG'].indexOf(e.code); if (b >= 0) this.startAim(6 + b, e.code); }
      if (e.code === 'F5') { this.save(); }
      if (e.code === 'F8') this.testKit();
      if (e.code === 'F9') this.spawnTraining();
      if (e.code === 'F2') this.toggleFps();
      if (e.code === 'F4') { const u = this.px.grade.uniforms; u.paint.value = u.paint.value ? 0 : 1; u.ink.value = u.paint.value * 0.45; this.hud.toast(u.paint.value ? 'Painted look on' : 'Painted look off'); }
      if (e.code === 'F3' && this.area.splat) this.area.placeholder.visible = !this.area.placeholder.visible;
    });
    addEventListener('keyup', (e) => { if (this.aiming && this.aiming.key === e.code) this.releaseAim(); this.keys.delete(e.code); if (!MOVE.some((k) => this.keys.has(k))) this.sprintLatch = false; });
    addEventListener('blur', () => { this.keys.clear(); this.sprintLatch = false; });
    addEventListener('mousemove', (e) => { const r = this.canvas.getBoundingClientRect(); this.mouse.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); this.mouseIdle = false; this.usingTouch = false; });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('mousedown', (e) => { if (this.mode !== 'play' || this.hud.anyOpen) return; if (this.aiming) { if (e.button === 0) this.releaseAim(); else if (e.button === 2) this.cancelAim(); return; } if (e.button === 0) { this.lmb = true; this.basicAttack(true); } if (e.button === 2) this.rmb = true; });
    addEventListener('mouseup', (e) => { if (e.button === 0) { this.lmb = false; this.releaseBow(); } if (e.button === 2) this.rmb = false; });
    addEventListener('wheel', (e) => { if (this.hud?.anyOpen) return; this.px.viewHeight = THREE.MathUtils.clamp(this.px.viewHeight + Math.sign(e.deltaY), 7, 14); this.px.updateFrustum(); }, { passive: true });
    // touch
    const joy = document.getElementById('joy'), knob = document.getElementById('knob');
    addEventListener('touchstart', () => { document.body.classList.add('touch'); this.usingTouch = true; }, { passive: true });
    let jid = null, jc = null;
    joy.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; jid = t.identifier; const r = joy.getBoundingClientRect(); jc = [r.left + r.width / 2, r.top + r.height / 2]; e.preventDefault(); }, { passive: false });
    addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === jid) { let dx = t.clientX - jc[0], dy = t.clientY - jc[1]; const m = Math.hypot(dx, dy), R = joy.offsetWidth / 2; if (m > R) { dx *= R / m; dy *= R / m; } knob.style.transform = `translate(${dx}px,${dy}px)`; this.joy = { x: dx / R, z: dy / R }; } });
    addEventListener('touchend', (e) => { for (const t of e.changedTouches) if (t.identifier === jid) { jid = null; knob.style.transform = ''; this.joy = { x: 0, z: 0 }; } });
  }

  // ---------- player actions ----------
  weaponInfo() { const m = this.inv.mainType(); return WEAP[m] || UNARMED; }
  basicAttack(fromClick) {
    const p = this.player; if (!p || p.dead || p.rolling || p.mounted || this.paused || p.lockT > 0 || !this.combat.canAct(p)) return;
    const main = this.inv.mainType(), W = this.weaponInfo(), s = p.stats;
    if (main === 'bow') { if (fromClick && !p.drawing) { p.drawing = 0.0001; p.actor.rig.aim = 1; p.actor.rig.play('bow_draw'); } return; }
    if (p.basicCd > 0) return;
    const interval = W.basic_interval / (1 + s.aspd / 100); p.basicCd = interval;
    const aim = this.aimPoint(); const yaw = Math.atan2(aim.x - p.pos.x, aim.z - p.pos.z); p.actor.yaw = yaw; p.actor.group.rotation.y = yaw;
    const el = s.element; const hit = { base: 0, scale: W.basic_scale || 'atk', ratio: W.basic_ratio, element: el, statuses: s.gear.statusOnHit ? [s.gear.statusOnHit] : [], basic: true };
    // Data-driven combos (rig.js COMBOS): each step has its own animation, lunge, hit shape and timing.
    const ckey = main === 'unarmed' && this.inv.subType() === 'tome' ? 'tome' : main; // an off-hand tome with an empty main hand casts
    const steps = COMBOS[ckey] || COMBOS.unarmed;
    if (p.comboT <= 0) p.combo = 0; const n = p.combo++ % steps.length, step = steps[n], last = n === steps.length - 1;
    const spd = 1 / (1 + s.aspd / 100) * (W.basic_interval / 0.55), dur = Math.max(0.22, step.dur * spd);
    p.basicCd = dur * (last ? 1.0 : 0.78); p.comboT = dur + 0.55;
    p.actor.rig.play(step.anim, dur);
    hit.mult = step.mult || 1; hit.swingDir = n % 2 ? -1 : 1;
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), range = s.range * (step.range || 1);
    if (step.lunge > 0) setTimeout(() => { if (!p.dead) { const t = Math.max(0.05, (step.lungeLen || 0.2) * dur); p.lunge = { v: fwd.clone().multiplyScalar(step.lunge / t), t }; } }, (step.lungeAt || 0) * dur * 1000);
    const fire = (k = 0) => {
      if (p.dead) return; const y = p.actor.yaw; let hits = [];
      if (step.shape === 'projectile') { this.combat.projectile(p, p.pos.clone(), new THREE.Vector3(Math.sin(y + k * 0.15), 0, Math.cos(y + k * 0.15)), { speed: 15, range: (ckey === 'tome' ? 11 : 9) * (step.range || 1), onHit: () => this.basicHit(1) }, hit, 'player'); this.sfx.cast(el); return; }
      if (step.shape === 'circle') hits = this.combat.burst(p.pos.clone().addScaledVector(fwd, step.lunge ? 0.6 : 0), range, hit, 'player', el, p);
      else hits = this.combat.arc(p, p.pos, y, step.shape === 'line' ? range * 1.35 : range, step.shape === 'line' ? 45 : (step.arc || 110), hit, 'player');
      if ((ckey === 'tome' || ckey === 'staff') && step.shape === 'circle') this.sfx.cast(el); else this.sfx.swing(main);
      if (this.inv.subType() === 'dagger' && last) this.combat.arc(p, p.pos, y, range, 90, { base: 0, scale: 'atk', ratio: 0.4 }, 'player');
      if (hits.length) { // weighty contact: sparks on every target, a short freeze, harder on finishers
        const vel = el || 'neutral';
        for (const t of hits) this.vfx.burst(t.pos.clone().setY((t.pos.y || 0) + 1.0), vel, last ? 1.3 : 0.7);
        this.hitStop(last ? 0.09 : 0.045);
      }
      if (step.shake) this.shake = Math.max(this.shake || 0, step.shake * (hits.length ? 1 : 0.4));
      this.basicHit(hits.length);
    };
    const evs = ACTIONS[step.anim]?.evs; const times = step.shape === 'projectile' && evs ? evs : [step.hit ?? Rig.EVENTS[step.anim] ?? 0.45];
    times.forEach((f, k) => setTimeout(() => fire(k), f * dur * 1000));
    this.noise(main === 'staff' || main === 'tome' ? 4 : 5);
  }
  basicHit(n) {
    if (!n) return; const p = this.player, W = this.weaponInfo();
    p.mp = Math.min(p.stats.maxmp, p.mp + (W.mp_on_basic_hit || 2) + Math.min(2, n - 1) + (p.stats.mods.mp_on_basic_hit || 0) + (this.inv.subType() === 'quiver' ? 1 : 0));
    this.skills.basicLanded(); this.combatT = 0;
  }
  releaseBow() {
    const p = this.player; if (!p?.drawing) return; const k = THREE.MathUtils.clamp(p.drawing / 0.6, 0.35, 1); p.drawing = 0; p.actor.rig.aim = 0;
    if (p.basicCd > 0) return; const W = this.weaponInfo(); p.basicCd = W.basic_interval / (1 + p.stats.aspd / 100) * 0.6;
    const aim = this.aimPoint(); const yaw = Math.atan2(aim.x - p.pos.x, aim.z - p.pos.z); p.actor.yaw = yaw; p.actor.group.rotation.y = yaw; { const st = COMBOS.bow?.[k >= 0.95 ? 1 : 0]; p.actor.rig.play(st && ACTIONS[st.anim] ? st.anim : 'bow_release', st ? Math.min(st.dur, 0.6) : undefined); if (k >= 0.95) this.shake = Math.max(this.shake || 0, 0.25); }
    this.combat.projectile(p, p.pos.clone(), new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), { speed: 14 + 16 * k, range: 10 + 12 * k, arrow: true, onHit: () => this.basicHit(1) }, { base: 0, scale: 'atk', ratio: W.basic_ratio * (0.5 + 0.6 * k), element: p.stats.element, crit: k >= 1 ? 0.1 : 0, basic: true }, 'player');
    this.sfx.bow(); this.noise(3);
  }
  // Space: quick dash with a cooldown (i-frames at the start). Direction = movement input, else facing.
  roll() {
    const p = this.player; if (!p || p.dead || p.rolling || p.mounted || this.paused || !this.combat.canAct(p)) return;
    if (p.dashCharges === undefined) p.dashCharges = DASH_MAX;
    if (p.dashCharges <= 0 || (p.dashGap || 0) > 0) return;
    const cost = 12 * (1 + (p.stats.mods.dodge_stamina_cost_pct || 0) / 100);
    if (p.st < cost || p.stExhausted) return this.hud.toast('Too tired');
    p.st -= cost; p.stRegenDelay = 0.5; p.dashCharges--; p.dashGap = 0.2; if (!(p.dashCd > 0)) p.dashCd = DASH_CD;
    p.dashChain = (p.dashChainT || 0) > 0 ? (p.dashChain || 0) + 1 : 0; p.dashChainT = 0.9;
    const { wx, wz } = this.moveInput(); const dir = Math.hypot(wx, wz) > 0.1 ? new THREE.Vector3(wx, 0, wz).normalize() : new THREE.Vector3(Math.sin(p.actor.yaw), 0, Math.cos(p.actor.yaw));
    p.actor.yaw = Math.atan2(dir.x, dir.z); p.actor.group.rotation.y = p.actor.yaw;
    p.rolling = p.rollMax = 0.24; p.rollDir = dir; p.iframes = 0.28 + (p.stats.mods.dodge_iframes_s || 0);
    { const L = RIG.DASH_ANIMS || []; const nm = L.length ? L[p.dashChain % L.length] : (Rig.DURATIONS.dash ? 'dash' : 'roll'); p.actor.rig.play(ACTIONS[nm] ? nm : 'roll', 0.3, { force: true }); } p.basicCd = Math.min(p.basicCd, 0.05); this.sfx.roll();
    this.combat.ring(p.pos, 0.6, '#d8d0c0', 0.25); this.dashTrail = 0.24;
  }
  // random idle fidgets for the player and villagers (tables come from rig.js when present)
  idleLife(dt) {
    const p = this.player, F = RIG.IDLE_FIDGETS || [], N = RIG.NPC_IDLES || F; if (!p) return;
    const { wx, wz } = this.moveInput(); const still = Math.hypot(wx, wz) < 0.1 && !p.actor.rig.action && !p.drawing && !p.rolling && !p.mounted && !p.blocking && this.combatT > 4 && !this.aiming;
    p.idleT = still ? (p.idleT || 0) + dt : 0;
    if (F.length && p.idleT > 6 + (p.fidgetWait || 0)) { const nm = F[Math.floor(Math.random() * F.length)]; if (ACTIONS[nm]) p.actor.rig.play(nm, undefined, { force: true }); p.idleT = 0; p.fidgetWait = Math.random() * 6; }
    if (N.length) for (const a of this.npcs) { if (!a.group.visible) continue; a.fidT = (a.fidT ?? 3 + Math.random() * 8) - dt; if (a.fidT < 0) { a.fidT = 5 + Math.random() * 9; const nm = N[Math.floor(Math.random() * N.length)]; if (ACTIONS[nm] && !a.rig.action) a.rig.play(nm); } }
  }
  moveInput() {
    const k = this.keys; let ix = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + this.joy.x;
    let iz = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) + this.joy.z;
    const m = Math.hypot(ix, iz); if (m > 1) { ix /= m; iz /= m; }
    const cs = Math.cos(this.px.yaw), sn = Math.sin(this.px.yaw); return { wx: ix * cs + iz * sn, wz: -ix * sn + iz * cs, mag: Math.min(1, m) };
  }

  // ---------- interaction ----------
  nearest() {
    const p = this.player.pos; let best = null, bd = 1e9;
    for (const it of this.area.interact) { if (it.kind === 'horse' && (it.horse.rider || !it.horse.group.parent)) continue; const d = Math.hypot(it.pos.x - p.x, it.pos.z - p.z); if (d < it.radius + 0.4 && d < bd) { bd = d; best = it; } }
    for (const e of this.area.enemies) if (e.dead && e.group.visible && !e.looted) { const d = e.pos.distanceTo(p); if (d < 1.5 && d < bd) { bd = d; best = { kind: 'corpse', e, pos: e.pos, label: e.type, id: `corpse:${e.spawnId}:${this.weather.day}` }; } }
    return best;
  }
  interact() {
    const p = this.player; if (this.mode !== 'play' || p.dead) return;
    if (p.mounted) return this.dismount();
    const it = this.nearest(); if (!it) return;
    if (it.kind === 'door') return this.enter(it.target);
    if (it.kind === 'exit') return this.leave();
    if (it.kind === 'examine') { this.hud.dialog(it.label, it.text); if (!this.examined.has(it.id)) { this.examined.add(it.id); if (this.examined.size % 3 === 0) this.hud.toast('Journal: a memory of the village'); } return; }
    if (it.kind === 'board') { this.hud.dialog('BOUNTY BOARD · today\'s contracts', this.events.boardText(), 14000); return; }
    if (it.kind === 'talk' && this.quests?.talk(it.npc)) { const a = it.npc; a.yaw = Math.atan2(p.pos.x - a.pos.x, p.pos.z - a.pos.z); a.group.rotation.y = a.yaw; return; }
    if (it.kind === 'qspot') return this.quests.interactSpot(it);
    if (it.kind === 'talk') { const a = it.npc; const lines = a.npc.lines; this.hud.dialog(`${a.npc.name} · ${a.npc.role}`, lines[a.line % lines.length]); a.line++; a.yaw = Math.atan2(p.pos.x - a.pos.x, p.pos.z - a.pos.z); a.group.rotation.y = a.yaw; if (/osric/i.test(a.npc.name) || a.npc.role.match(/priest/i)) this.complete('talk'); return; }
    if (it.kind === 'horse') return this.mount(it.horse);
    if (it.kind === 'loot' || it.kind === 'corpse') {
      const c = this.getContainer(it); p.actor.rig.play('pickup'); this.sfx.rummage(); this.hud.toggleInv(c);
      if (it.kind === 'corpse') it.e.looted = !c.items.length;
    }
  }
  getContainer(it) {
    if (!this.containers.has(it.id)) {
      const items = it.kind === 'corpse' ? rollLoot(it.e.D.loot, it.e.seed + this.weather.day, it.e.boss ? 5 : 2) : it.table ? rollLoot(it.table, hash(it.id)) : [];
      if (it.kind === 'corpse') items.push(...this.gearDrops(it.e, hash(it.id + ':' + this.weather.day + ':' + this.time.toFixed(1))));
      this.containers.set(it.id, { id: it.id, label: it.label, items: items.filter((e) => ITEMS[e.id]), area: this.areaId, pos: [it.pos.x, it.pos.z] });
      if (it.kind === 'corpse') this.inv.coins += 2 + (it.e.seed % 6);
    }
    return this.containers.get(it.id);
  }
  // equipment drops: level of the enemy, better odds from champions, bosses and Blood Moon
  gearDrops(e, seed) {
    const lvl = e.lvl || 1, bm = this.events?.bloodMoon, out = [], r = (k) => ((hash(seed + ':' + k) % 1000) / 1000);
    if (e.boss) { out.push(dropGear(lvl + 2, seed, { minTier: 3, luck: 1 }), dropGear(lvl + 2, seed + 1, { minTier: 2, luck: 1 }), dropGear(lvl + 2, seed + 2, { minTier: 2, luck: 1 })); return out; }
    if (e.champion) { out.push(dropGear(lvl + 1, seed, { minTier: 2, luck: 0.5 })); if (r(1) < 0.35) out.push(dropGear(lvl, seed + 7, { luck: 0.5 })); return out; }
    if (r(2) < (bm ? 0.3 : 0.14)) out.push(dropGear(lvl, seed, { luck: bm ? 0.6 : 0 }));
    return out;
  }
  salvage(i) {
    const e = this.inv.items[i]; if (!e || !isGear(ITEMS[e.id])) return; const got = salvageYield(e); this.inv.items.splice(i, 1);
    for (const m of got) this.inv.add({ ...m }); this.sfx.play('hit_metal', 0.5, 0.8); this.hud.toast('Salvaged: ' + got.map((m) => `${m.qty} ${ITEMS[m.id].name}`).join(', '));
  }
  nearSmith() { return this.npcs.some((a) => /smith/i.test(a.npc.role) && a.pos.distanceTo(this.player.pos) < 6); }
  upgrade(where, key) {
    const inv = this.inv, e = where === 'eq' ? inv.equip[key] : inv.items[key]; if (!e || !isGear(ITEMS[e.id])) return;
    if ((e.up || 0) >= 10) return this.hud.toast('Already +10');
    if (!this.nearSmith()) return this.hud.toast('Bring it to Marta the blacksmith');
    const c = upgradeCost(e); if (inv.coins < c.coins) return this.hud.toast(`Needs ${c.coins} coins`);
    for (const m of c.mats) if (inv.count(m.id) < m.qty) return this.hud.toast(`Needs ${m.qty} ${ITEMS[m.id].name}`);
    inv.coins -= c.coins; for (const m of c.mats) { let left = m.qty; while (left > 0) { const t = inv.takeId(m.id, left); if (!t) break; left -= t.qty; } }
    const ok = Math.random() < UP_CHANCE[e.up || 0];
    if (ok) { e.up = (e.up || 0) + 1; this.hud.toast(`${nameOf(e)} — upgrade succeeded!`); this.sfx.play('counter_parry', 0.7, 0.9); this.vfx.burst(this.player.pos.clone().setY(1.2), 'fire', 1.2); }
    else { this.hud.toast('The metal cracks — upgrade failed (materials lost)'); this.sfx.play('hit_metal', 0.6, 0.6); }
    if (where === 'eq') { this.player.dress(inv.equip); } this.skills.applyPlayerStats();
  }
  dropEntry(e, container) {
    if (container) { container.items.push(e); return; }
    const id = `${this.areaId}:pile:${Math.round(this.player.pos.x * 10)}:${Math.round(this.player.pos.z * 10)}`;
    let c = this.containers.get(id); if (!c) { c = { id, label: 'Ground', items: [], area: this.areaId, pos: [this.player.pos.x, this.player.pos.z] }; this.containers.set(id, c); this.addPile(c); }
    c.items.push(e); this.hud.toast('Dropped ' + ITEMS[e.id].name);
  }
  addPile(c) { const A = this.areas[c.area]; A.interact.push({ kind: 'loot', pos: new THREE.Vector3(c.pos[0], 0, c.pos[1]), radius: 0.9, label: 'Ground', id: c.id }); const m = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.2, 0.3), new THREE.MeshStandardMaterial({ color: '#5a4a3a' })); m.position.set(c.pos[0], 0.1, c.pos[1]); A.group.add(m); }
  equipItem(i) {
    const e = this.inv.items[i]; const it = ITEMS[e.id]; if (!it.slot) return;
    let slot = it.slot; const inv = this.inv;
    if (slot === 'main' && it.weapon?.twoHanded && inv.equip.sub && !(it.weapon.weaponType === 'bow' && ITEMS[inv.equip.sub.id]?.weapon?.weaponType === 'quiver')) { inv.items.push(inv.equip.sub); inv.equip.sub = null; }
    if (slot === 'sub' && ITEMS[inv.equip.main?.id]?.weapon?.twoHanded && !(it.weapon?.weaponType === 'quiver' && inv.mainType() === 'bow')) { this.hud.toast('Main weapon is two-handed'); return; }
    inv.items.splice(i, 1); const prev = inv.equip[slot]; inv.equip[slot] = e; if (prev) inv.items.push(prev);
    this.player.dress(inv.equip); this.skills.applyPlayerStats(); this.sfx.equip(it.armor?.metal); this.player.combo = 0; this.player.comboT = 0;
  }
  unequip(slot) { const e = this.inv.equip[slot]; if (!e) return; this.inv.equip[slot] = null; this.inv.items.push(e); this.player.dress(this.inv.equip); this.skills.applyPlayerStats(); }
  useItem(i) {
    const e = this.inv.items[i]; const it = ITEMS[e.id]; const u = it.use; if (!u) return; const p = this.player;
    p.hp = Math.min(p.stats.maxhp, p.hp + (u.hp || 0)); p.mp = Math.min(p.stats.maxmp, p.mp + (u.mp || 0)); p.st = Math.min(p.stats.maxst, p.st + (u.stamina || 0));
    for (const c of u.cure || []) delete p.status[c];
    if (u.buff) this.skills.buffs.push({ stats: { [u.buff.stat]: u.buff.value }, t: u.buff.duration || 20 });
    this.inv.take(i, 1); this.sfx.drink(); this.skills.applyPlayerStats();
  }
  readTome(i) {
    const it = ITEMS[this.inv.items[i].id]; const [tree, name] = (it.teaches || '').split(':'); const alias = { holy: 'faith', ranger: 'shot', summon: 'conjury' };
    const T = SKILL_DATA.trees.find((t) => t.id === (alias[tree] || tree)); const words = (name || '').split('_');
    const s = T?.skills.find((s) => words.some((w) => s.name.toLowerCase().includes(w))) || T?.skills[0];
    this.inv.take(i, 1); this.skills.sp += 1;
    if (s && !this.skills.learned[s.id]) { this.skills.learned[s.id] = 1; this.hud.toast(`Learned ${s.name}`); } else this.hud.toast('+1 SP');
    this.skills.applyPlayerStats();
  }
  onLearn() { this.complete('learn'); this.quests?.flag('learn'); }
  complete(id) { if (this.done.has(id)) return; this.done.add(id); const o = OBJ.find((o) => o.id === id); this.hud.banner('✓ ' + o.text); this.sfx.tone(660, 0.1, 0.1); setTimeout(() => this.sfx.tone(990, 0.15, 0.1), 110); }
  objective() { if (this.quests) return this.quests.objective(); const o = OBJ.find((o) => !this.done.has(o.id)); if (!o) return 'The night is long. Keep the lanterns lit.'; return o.id === 'slay' ? `${o.text} (${Math.min(6, this.kills)}/6)` : o.text; }
  journalHTML() {
    const lore = VILLAGE.lore.slice(0, Math.min(VILLAGE.lore.length, 1 + Math.floor(this.examined.size / 2)));
    return `<h3>◇ JOURNAL — ${VILLAGE.name}</h3>${this.quests ? this.quests.journalHTML() : ''}<hr>${lore.map((l) => `<p class="hint">“${l}”</p>`).join('')}<p class="hint">Day ${this.weather.day} · Laid to rest ${this.kills} · Esc to close</p>`;
  }

  // ---------- mounts ----------
  mount(h) {
    const p = this.player; p.mounted = h; h.rider = p; h.group.add(p.group); p.group.position.copy(h.seat()); p.group.position.y -= p.actor.rig.hipsY; p.group.rotation.set(0, 0, 0); p.actor.rig.riding = true; p.actor.rig.play('mount');
    if (this.ownedHorse !== h.idx) { this.ownedHorse = h.idx; this.hud.toast('The horse trusts you now'); this.complete('horse'); }
    this.sfx.neigh();
  }
  dismount() {
    const p = this.player, h = p.mounted; h.group.remove(p.group); this.area.group.parent ? this.scene.add(p.group) : this.scene.add(p.group);
    p.group.position.copy(h.pos).add(new THREE.Vector3(Math.cos(h.yaw) * 1.2, 0, -Math.sin(h.yaw) * 1.2)); this.collide(p.group.position, 0.3);
    p.group.rotation.set(0, p.actor.yaw, 0); p.actor.rig.riding = false; p.actor.rig.play('dismount'); h.rider = null; p.mounted = null;
  }
  updateHorse(dt) {
    const p = this.player, h = p.mounted;
    for (const hs of this.horses) if (hs !== h) { hs.t2 = (hs.t2 || 0) - dt; if (hs.t2 < 0) { hs.t2 = 4 + Math.random() * 6; hs.goal = Math.random() < 0.5 ? null : hs.home.clone().add(new THREE.Vector3(Math.random() * 6 - 3, 0, Math.random() * 6 - 3)); } let sp = 0; if (hs.goal) { const v = hs.goal.clone().sub(hs.pos); if (v.length() > 0.5) { v.normalize(); hs.pos.addScaledVector(v, 1.2 * dt); hs.yaw = Math.atan2(v.x, v.z); hs.group.rotation.y = hs.yaw; sp = 1.2; } } hs.update(dt, sp); }
    if (!h) return;
    const { wx, wz, mag } = this.moveInput(); const gallop = this.sprintLatch || this.keys.has('ShiftLeft');
    const target = mag * (gallop ? 9.5 : 4); h.v = (h.v || 0) + (target - (h.v || 0)) * Math.min(1, dt * 2.5);
    if (mag > 0.1) { let d = Math.atan2(wx, wz) - h.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); h.yaw += d * Math.min(1, dt * 3); }
    h.group.rotation.y = h.yaw; h.pos.x += Math.sin(h.yaw) * h.v * dt; h.pos.z += Math.cos(h.yaw) * h.v * dt; collide(h.pos, 0.8, this.area.colliders);
    h.update(dt, h.v); p.group.position.copy(h.seat()); p.group.position.y -= p.actor.rig.hipsY; p.actor.yaw = h.yaw; p.actor.animate(dt, h.v, false, this.time);
    if (h.v > 5) for (const e of this.enemies) if (e.pos.distanceTo(h.pos) < 1.3 && !(e.trampled > this.time)) { e.trampled = this.time + 1; this.combat.strike(p, e, { base: 20, scale: 'atk', ratio: 0.5, knockback: 4 }); this.sfx.hit(); }
    if (h.v > 0.5) this.noise(h.v > 5 ? 12 : 5);
  }

  // ---------- combat hooks ----------
  enemyHits(enemy, target, hit) {
    const p = this.player;
    if (target !== p) { this.combat.strike(enemy, target, hit); return; }
    if (p.dead) return;
    if (p.iframes > 0) { if (!p.perfect) { p.perfect = true; p.mp = Math.min(p.stats.maxmp, p.mp + (SKILL_DATA.stats.mp.perfect_dodge_mp || 6)); this.combat.text(p, 'PERFECT', '#e8c66a'); } return; }
    const toE = new THREE.Vector3().subVectors(enemy.pos, p.pos).setY(0).normalize(); const front = toE.dot(new THREE.Vector3(Math.sin(p.actor.yaw), 0, Math.cos(p.actor.yaw))) > 0.25;
    if (p.counter && front) { const c = p.counter; p.counter = null; enemy.stagger = c.on.stagger_duration || 1; enemy.actor.rig.play('stagger'); p.mp = Math.min(p.stats.maxmp, p.mp + (c.on.mp_restore || 0)); if (c.hit) this.combat.strike(p, enemy, c.hit); this.combat.text(p, 'COUNTER', '#e8c66a');
      onCounter(this, c, enemy);
      const rip = SKILL_ANIMS[c.ctx?.d?.id]?.counter; if (rip && ACTIONS[rip.anim]) { p.actor.rig.play(rip.anim, rip.dur, { force: true }); if (rip.lunge) { const y = p.actor.yaw, t = Math.max(0.05, rip.lungeLen * rip.dur); setTimeout(() => { p.lunge = { v: new THREE.Vector3(Math.sin(y), 0, Math.cos(y)).multiplyScalar(rip.lunge / t), t }; }, rip.lungeAt * rip.dur * 1000); } } else p.actor.rig.play('parry');
      this.sfx.play('counter_parry', 0.8) || this.sfx.parry(); this.vfx.burst(enemy.pos.clone().setY(1.1), 'holy', 1.2); this.vfx.shockwave(p.pos, 2, 'holy', 0.3); this.hitStop(0.12); this.shake = Math.max(this.shake || 0, 0.45); return; }
    let mult = 1;
    if (p.blocking && front && !p.stExhausted) {
      const shield = this.inv.subType() === 'shield'; const red = Math.min(0.9, (shield ? 0.7 : this.inv.mainType() === 'greatsword' ? 0.5 : 0.4) + (p.stats.mods.block_dmg_reduction_pct || 0) / 100);
      const est = this.combat.calc(enemy, p, hit).dmg; p.st -= est * red * 0.3 * (1 + (p.stats.mods.block_stamina_cost_pct || 0) / 100); p.stRegenDelay = 0.8;
      p.mp = Math.min(p.stats.maxmp, p.mp + 2); mult = 1 - red; this.sfx.block(shield); hit = { ...hit, knockback: (hit.knockback || 0) * 0.3, statuses: [] };
      if (p.st <= 0) { p.st = 0; p.stExhausted = true; p.blocking = false; p.actor.rig.play('stagger'); this.skills.interrupt(); }
    }
    const dealt = this.combat.strike(enemy, p, { ...hit, mult: (hit.mult ?? 1) * mult });
    if (dealt > 0 && enemy.lifesteal) { enemy.hp = Math.min(enemy.maxhp, enemy.hp + dealt * enemy.lifesteal); this.combat.text(enemy, '+' + Math.round(dealt * enemy.lifesteal), '#c83a4a', false, true); }
    if (dealt > 0) { this.sfx.hurt(); document.body.animate([{ boxShadow: 'inset 0 0 120px rgba(180,0,20,.55)' }, { boxShadow: 'inset 0 0 0 rgba(0,0,0,0)' }], { duration: 420 }); if (mult === 1 && !(p.ward > 0)) { p.actor.rig.play(enemy.heavy ? 'stagger' : 'hit'); if (enemy.heavy) this.skills.interrupt(); } this.combatT = 0; }
    if (p.knock && p.mounted) p.knock = null;
  }
  onKill(t, src) {
    if (t === this.player) return this.die();
    if (t instanceof Summon || t.kind) { t.dead = true; return; }
    if (t.status?.marked && src === this.player) { const p = this.player; p.hp = Math.min(p.stats.maxhp, p.hp + p.stats.maxhp * 0.15); p.mp = Math.min(p.stats.maxmp, p.mp + 15); this.combat.text(p, 'QUARRY', '#ff6a6a'); }
    t.dead = true; t.air = null; t.actor.rig.play('die'); t.status = {}; this.kills++; if (this.kills >= 6) this.complete('slay');
    const xp = t.boss ? t.D.xp : killXP(this, t); this.skills.gainXP(xp); this.events?.onKill(t); this.quests?.onKill(t);
    if (t.splits && !t.splitDone) { t.splitDone = true; for (let i = 0; i < t.splits; i++) this.camps.spawnAt('ghoul', t.pos.x + (i ? 0.8 : -0.8), t.pos.z, Math.max(1, (t.lvl || 1) - 2), { props: { title: 'Spawnling', xpBase: 4 } }); this.combat.text(t, 'SPLIT', '#9ad86a'); } if (t.boss) { this.hud.banner('WARDEN FALLEN'); this.shake = 1; }
    p_mpOnKill(this, src);
    this.deadSpawns = this.deadSpawns || new Set(); this.deadSpawns.add(t.spawnId); this.sfx.groan(0.25, t.type, true);
    if (t.type === 'revenant' && t.home.distanceTo(new THREE.Vector3(-52, 0, -48)) < 8) this.complete('barrow');
  }

  die() {
    const p = this.player; if (p.dead) return; p.dead = true; p.hp = 0; if (p.mounted) this.dismount(); p.actor.rig.play('die'); this.skills.endChain();
    const lost = Math.floor(this.inv.coins * 0.25); this.inv.coins -= lost;
    document.getElementById('deadInfo').textContent = `Day ${this.weather.day} · Lv ${this.skills.level} · ${lost} coins lost in the mud`;
    setTimeout(() => document.getElementById('dead').classList.remove('hidden'), 1400);
  }
  respawn() {
    const p = this.player; document.getElementById('dead').classList.add('hidden');
    const chapel = this.areas.village.interact.find((i) => i.target === 'chapel'); this.setArea('village', (chapel?.pos || new THREE.Vector3(VILLAGE.playerSpawn.x, 0, VILLAGE.playerSpawn.z)).clone());
    p.dead = false; p.status = {}; p.actor.rig.stop(); p.hp = p.stats.maxhp * 0.6; p.mp = p.stats.maxmp * 0.5; p.st = p.stats.maxst; p.actor.rig.play('z_rise', 1.2); p.iframes = 2; this.save(true);
  }

  // ---------- frame ----------
  frame(dt) {
    this.time += dt;
    if (this.fpsOn) { const now = performance.now(); this.fpsN++; if (now - (this.fpsT || 0) > 500) { const el = document.getElementById('fps'); if (el) el.textContent = `${Math.round(this.fpsN * 1000 / (now - (this.fpsT || now - 500)))} FPS · ${this.drawCalls || 0} draws · ${this.gpuName}`; this.fpsT = now; this.fpsN = 0; } }
    if (this.mode === 'play' && !this.paused) { let pd = dt; if (this.hitStopT > 0) { this.hitStopT -= dt; pd = dt * 0.08; } this.updatePlay(pd); this.vfx.update(pd); this.indicator.update(dt); this.admin.update(); this.camps?.update(pd); this.events?.update(pd); this.quests?.update(pd); this.streamer.update(dt); this.idleLife(pd); this.plates.update(); }
    else if (this.mode === 'title') { this.weather.update(dt * 0.2, this.camTarget, this.px.yaw); for (const a of Object.values(this.preview)) a.animate(dt, 0, false, this.time); }
    else if (this.mode === 'play' && this.paused) this.combat.update(0);
    const center = this.mode === 'play' ? this.player.pos : this.camTarget;
    const want = this.mode === 'play' ? V.copy(this.player.mounted ? this.player.mounted.pos : this.player.pos).setY(0.9) : this.camTarget;
    this.camTarget.lerp(want, 1 - Math.exp(-dt * 6));
    if (this.shake > 0.01) { this.shake *= Math.exp(-dt * 7); const k = this.shake * 0.25; this.px.follow(V.copy(this.camTarget).add(new THREE.Vector3((Math.random() - 0.5) * k, 0, (Math.random() - 0.5) * k))); } else this.px.follow(this.camTarget);
    this.lightPool.update(this.area.lights, center, this.time, this.weather.grade?.night ?? 1);
    this.fill.position.copy(this.px.cam.position).sub(this.camTarget).setLength(2.2).add(this.camTarget).add(V.set(0, 1.2, 0)); this.fill.intensity = (this.weather.grade?.night ?? 1) * 2.2 + 0.4;
    for (const l of this.fxLights) if (l.userData.free) l.intensity = Math.max(0, l.intensity - dt * 30);
    for (const s of this.area.spinners || []) s.m.rotation[s.ax] += s.v * dt;
    this.updateFades(dt); this.updateGrade(dt);
    if (this.paint) { this.paint.uniforms.uPTime.value = this.time; for (const m of this.waterMats || []) if (m.map) m.map.offset.y = -this.time * 0.12; }
    this.refl.uniforms.time.value = this.time; this.refl.uniforms.rain.value = this.weather.rain; this.refl.uniforms.wet.value = this.area.indoor ? 0 : Math.max(0.25, this.weather.wet);
    this.sfx.ambience(this.weather, this.area.indoor, this.areaId);
    const RI = this.px.renderer.info; RI.autoReset = false; RI.reset(); this.px.render(this.scene, this.time); this.drawCalls = RI.render.calls;
    if (this.mode === 'play') {
      this.combat.update(this.paused ? 0 : dt);
      const n = this.player.dead || this.player.mounted ? null : this.nearest(); let prompt = null;
      if (this.player.mounted) prompt = { ...this.px.toScreen(V.copy(this.player.mounted.pos).setY(2.8)), verb: 'Dismount', label: 'Horse' };
      else if (n) { const s = this.px.toScreen(V.copy(n.pos).setY(n.kind === 'door' ? 2.6 : 1.6)); prompt = { ...s, verb: { door: 'Enter', exit: 'Leave', examine: 'Examine', loot: 'Search', corpse: 'Search', talk: 'Talk', horse: 'Mount', board: 'Read', qspot: 'Search' }[n.kind], label: n.label }; }
      this.hud.update(prompt);
    }
  }

  updateGrade(dt) {
    const g = this.px.grade.uniforms, w = this.weather.grade; if (!w) return; const indoor = this.area.indoor;
    g.exposure.value = indoor ? 1.15 : w.exposure; g.shadowTint.value.copy(w.shadowTint);
    g.hazeColor.value.copy(indoor ? new THREE.Color('#1a1420') : w.haze); g.haze.value = indoor ? 0 : 1.6 + w.fog * 8; g.rainFog.value = indoor ? 0 : w.fog * 0.5;
    g.saturation.value = indoor ? 1.0 : 1.05 - w.cloud * 0.15;
    g.flash.value = g.flash.value < 0 ? Math.min(0, g.flash.value + dt * 2) : Math.max(0, g.flash.value - dt);
    if (this.weather.flash && !indoor) g.flash.value = Math.max(g.flash.value, this.weather.flash * 0.35);
    if (this.mode === 'play') g.playerDepth.value = this.px.depthOf(this.player.pos);
    this.px.setBloom(indoor ? 0.4 : 0.28 + w.night * 0.35, indoor ? 0.78 : 0.74);
  }
  updateFades(dt) {
    const p = this.mode === 'play' ? this.player.pos : this.camTarget;
    const d = new THREE.Vector3().subVectors(this.px.cam.position, this.camTarget).normalize(); const o = new THREE.Vector3(p.x, 1.0, p.z);
    for (const f of this.area.fades) {
      let hit;
      if (f.kind === 'tree') { const t = Math.max(0, ((f.x - o.x) * d.x + (f.z - o.z) * d.z) / (d.x * d.x + d.z * d.z)); hit = o.y + d.y * t < f.h + 1 && Math.hypot(o.x + d.x * t - f.x, o.z + d.z * t - f.z) < f.r; }
      else hit = rayBox(o, d, f.x0, f.minY ?? 0, f.z0, f.x1, f.h, f.z1);
      f.cur += ((hit ? 0.18 : 1) - f.cur) * Math.min(1, dt * 8); for (const m of f.mats) m.userData.fade.value = f.cur;
    }
  }

  updatePlay(dt) {
    const p = this.player, W = this.weather, cb = this.combat, sk = this.skills, s = p.stats;
    W.update(dt, p.pos, this.px.yaw, this.area.colliders);
    // night-only undead rise and sink
    const night = W.isNight;
    for (const e of this.areas.village.enemies) { if (!e.nightOnly || e.dead) continue; const vis = night; if (vis && !e.group.parent && this.areaId === 'village') { this.scene.add(e.group); e.actor.rig.play('z_rise', 1.5); } if (!vis && e.group.parent) this.scene.remove(e.group); }
    if (W.day !== this.lastDay) { if (this.lastDay) this.newDay(); this.lastDay = W.day; }
    // rain makes everyone outdoors wet
    if ((this.wetT = (this.wetT || 0) - dt) < 0) { this.wetT = 1; if (W.rain > 0.2 && !this.area.indoor) { cb.apply(p, 'wet', 8); for (const e of this.enemies) cb.apply(e, 'wet', 8); } }
    cb.tickStatus(p, dt);
    if (p.dead) { p.actor.animate(dt, 0, false, this.time); return; }
    sk.update(dt);
    p.iframes = Math.max(0, p.iframes - dt); if (p.iframes <= 0) p.perfect = false;
    p.basicCd -= dt; p.comboT -= dt; p.lockT = Math.max(0, p.lockT - dt); if (p.counter && (p.counter.t -= dt) <= 0) { p.counter = null; }
    if (!sk.chain) p.ward = 0;
    this.combatT = (this.combatT ?? 99) + dt;
    // resources
    this.updateZone(dt);
    p.stRegenDelay = Math.max(0, (p.stRegenDelay || 0) - dt); p.dashGap = Math.max(0, (p.dashGap || 0) - dt); p.dashChainT = Math.max(0, (p.dashChainT || 0) - dt);
    if (p.dashCharges === undefined) p.dashCharges = DASH_MAX; if (p.dashCharges < DASH_MAX) { p.dashCd = (p.dashCd || DASH_CD) - dt; if (p.dashCd <= 0) { p.dashCharges++; p.dashCd = p.dashCharges < DASH_MAX ? DASH_CD : 0; } } else p.dashCd = 0;
    const sprinting = !p.mounted && (this.sprintLatch || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || Math.hypot(this.joy.x, this.joy.z) > 0.97) && !p.stExhausted;
    const { wx, wz, mag } = this.moveInput();
    if (sprinting && mag > 0.1) { p.st -= (SKILL_DATA.stats.stamina.sprint_cost_per_s || 9) * (1 + (s.mods.sprint_stamina_cost_pct || 0) / 100) * dt; p.stRegenDelay = 0.5; }
    else if (p.stRegenDelay <= 0 && !p.blocking) p.st = Math.min(s.maxst, p.st + (SKILL_DATA.stats.stamina.regen_per_s || 20) * (1 + (s.mods.stamina_regen_pct || 0) / 100) * dt);
    if (p.st <= 0) { p.st = 0; p.stExhausted = true; } if (p.stExhausted && p.st >= 25) p.stExhausted = false;
    const ooc = this.combatT > (SKILL_DATA.stats.mp.out_of_combat_after_s || 5);
    p.mp = Math.min(s.maxmp, p.mp + ((ooc ? SKILL_DATA.stats.mp.out_of_combat_regen_per_s : SKILL_DATA.stats.mp.passive_regen_per_s) + (s.mods.mp_regen_per_s || 0)) * dt);
    p.hp = Math.min(s.maxhp, p.hp + ((ooc && this.combatT > 8 ? 1.5 : 0) + (s.mods.hp_regen_per_s || 0)) * dt);
    if (p.mounted) { this.updateHorse(dt); this.updateWorld(dt); return; }
    this.updateHorse(dt);
    // block / aim
    const stance = p.actor.rig.stance; const aimer = ['bow', 'staff', 'tome'].includes(stance);
    p.blocking = (this.rmb && !aimer && !p.stExhausted && !p.rolling) || !!p.counter;
    p.actor.rig.aim = aimer ? (this.rmb || p.drawing ? 1 : 0) : 0;
    if (p.blocking && p.actor.rig.action !== 'block' && !p.counter && !p.actor.rig.action) p.actor.rig.play('block');
    if (!p.blocking && p.actor.rig.action === 'block') p.actor.rig.stop();
    if (p.drawing) p.drawing += dt;
    if (this.lmb && !p.drawing) this.basicAttack(false);
    // movement
    let speed = 0;
    if (p.rolling > 0) { p.rolling -= dt; const k = 15 * (0.45 + 0.55 * Math.max(0, p.rolling) / (p.rollMax || 0.24)); p.move(p.rollDir.x * k * dt, p.rollDir.z * k * dt, this.area.colliders); speed = k; if (p.rolling <= 0) p.rolling = 0; }
    else if (p.lunge && p.lunge.t > 0) { p.lunge.t -= dt; p.move(p.lunge.v.x * dt, p.lunge.v.z * dt, this.area.colliders); }
    else if (cb.canAct(p)) {
      const base = sprinting ? 5.6 : 3.4;
      const slow = (p.blocking ? 0.45 : 1) * (p.actor.rig.aim ? 0.55 : 1) * (p.lockT > 0 ? 0.3 : 1) * (p.casting > 0 ? 0.2 : 1) * cb.speedMul(p) * (1 + (s.mods.move_speed_pct || 0) / 100);
      speed = base * mag * slow;
      if (speed > 0.01) { p.move(wx / Math.max(mag, 1e-3) * speed * dt, wz / Math.max(mag, 1e-3) * speed * dt, this.area.colliders); if (p.lockT <= 0 && !p.blocking && !p.actor.rig.aim) p.actor.face(Math.atan2(wx, wz), dt); }
      if ((p.actor.rig.aim || p.blocking) && !this.usingTouch) { const a = this.aimPoint(); p.actor.face(Math.atan2(a.x - p.pos.x, a.z - p.pos.z), dt, 14); }
    }
    p.casting = Math.max(0, (p.casting || 0) - dt);
    if (p.knock) { p.move(p.knock.x * dt * 6, p.knock.z * dt * 6, this.area.colliders); p.knock.multiplyScalar(Math.max(0, 1 - dt * 6)); if (p.knock.length() < 0.05) p.knock = null; }
    p.actor.animate(dt, speed, sprinting, this.time);
    if (speed > 0.3) { p.stepT = (p.stepT || 0) - dt * speed * 0.55; if (p.stepT <= 0) { p.stepT = 1; this.sfx.step(W.wet > 0.3 && !this.area.indoor, this.area.indoor, !!this.inv.equip.body && ITEMS[this.inv.equip.body.id]?.armor?.metal); } this.noise(sprinting ? 8 : 3); }
    if (sk.chain && sk.chain.steps >= 3) this.complete('chain');
    this.updateWorld(dt);
  }
  updateWorld(dt) {
    for (const e of this.area.enemies) if (e.group.parent) e.update(dt, this);
    this.lastNoise = null;
    for (const s of this.summonList) if (!s.dead) s.update(dt); this.summonList = this.summonList.filter((s) => !s.dead);
    for (const t of this.trapList) if (!t.dead) t.update(dt); this.trapList = this.trapList.filter((t) => !t.dead);
    for (const n of this.npcs) if (n.group.visible) n.animate(dt, 0, false, this.time);
    if ((this.autosave += dt) > 60) { this.autosave = 0; this.save(true); }
  }
  newDay() {
    // the dead return each day; horses may wander in
    this.deadSpawns = new Set(); const A = this.areas.village;
    for (const e of A.enemies) { this.scene.remove(e.group); A.group.remove(e.group); } A.enemies = [];
    for (const c of this.camps?.list || []) { c.units = []; c.live = false; c.cleared = false; c.timer = 0; }
    if (this.events?.breach) this.events.closeBreach(false); if (this.events) this.events.champ = null;
    for (const h of this.horses) if (!h.rider) { A.group.remove(h.group); A.interact = A.interact.filter((i) => i.horse !== h); }
    // village folk are re-rolled each day; quest characters out in the regions stay put
    const vIds = new Set(VILLAGE.npcs.map((n) => n.id)); const village = this.npcs.filter((n) => vIds.has(n.npc.id));
    this.horses = this.horses.filter((h) => h.rider); for (const n of village) A.group.remove(n.group); this.npcs = this.npcs.filter((n) => !vIds.has(n.npc.id)); A.interact = A.interact.filter((i) => !(i.kind === 'talk' && vIds.has(i.npc?.npc?.id)));
    this.spawnWorld(); this.quests?.respawnNamed(); if (this.areaId === 'village') for (const e of A.enemies) if (!e.nightOnly || this.weather.isNight) this.scene.add(e.group);
    this.containers.forEach((c, k) => { if (k.startsWith('corpse')) this.containers.delete(k); });
  }

  // ---------- save / load ----------
  save(quiet) {
    const p = this.player; if (!p || p.dead) return;
    const s = { v: 1, sex: p.sex, area: this.areaId, pos: [p.pos.x, p.pos.z], stats: { hp: p.hp, mp: p.mp, st: p.st }, inv: this.inv.save(), skills: this.skills.save(), weather: this.weather.save(),
      containers: [...this.containers.values()], dead: [...(this.deadSpawns || [])], done: [...this.done], examined: [...this.examined], kills: this.kills, horse: this.ownedHorse ?? null, quests: this.quests?.save() };
    localStorage.setItem(SAVE_KEY, JSON.stringify(s)); if (!quiet) this.hud.toast('Saved');
  }
  load(s) {
    const p = this.player; Object.assign(p, s.stats); p.pos.set(s.pos[0], 0, s.pos[1]);
    this.inv.load(s.inv); this.skills.load(s.skills); this.weather.load(s.weather); this.lastDay = this.weather.day;
    for (const c of s.containers) { this.containers.set(c.id, c); if (c.label === 'Ground') this.addPile(c); }
    this.deadSpawns = new Set(s.dead); this.done = new Set(s.done); this.examined = new Set(s.examined); this.kills = s.kills; this.ownedHorse = s.horse ?? undefined; this.pendingQuests = s.quests;
    this.areaId = this.areas[s.area] ? s.area : 'village';
  }
}

function p_mpOnKill(g, src) { if (src === g.player) g.player.mp = Math.min(g.player.stats.maxmp, g.player.mp + (g.player.stats.mods.mp_on_kill || 0)); }
function rayBox(o, d, x0, y0, z0, x1, y1, z1) {
  let tmin = 0, tmax = 60;
  for (const [oo, dd, a, b] of [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1], [o.z, d.z, z0, z1]]) {
    if (Math.abs(dd) < 1e-6) { if (oo < a || oo > b) return false; continue; }
    let t1 = (a - oo) / dd, t2 = (b - oo) / dd; if (t1 > t2) [t1, t2] = [t2, t1]; tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) return false;
  }
  return true;
}

const game = new Game(); window.game = game;
game.boot().catch((e) => { console.error(e); const l = document.getElementById('loading'); if (l) l.textContent = 'Error: ' + e.message; });
