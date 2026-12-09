// Cutaway medieval interiors built from village.json "interiors" furniture lists.
import * as THREE from 'three';
import { T, flowTex } from '../core/tex.js';
import { Area, std, emissive, box, mesh } from './build.js';

const FLOOR = { chapel: () => flowTex('stone'), smithy: () => flowTex('dirt'), barn: () => flowTex('dirt'), mill: () => flowTex('planks'), watchtower: () => flowTex('planks') };
const LIGHT = { warm: '#ffb46a', candle: '#ffc47a', cold: '#a8c0ff' };

export function buildRoom(b, I = {}) {
  const A = new Area(b.id); A.building = b; A.indoor = true; A.tagline = I.tagline;
  const W = b.w, D = b.d, H = 3.2; A.size = { W, D };
  const G = A.placeholder;
  const fm = std({ map: (FLOOR[b.type] || (() => flowTex('planks')))().clone(), roughness: 0.7 }); fm.map.repeat.set(W / 2.5, D / 2.5); fm.map.needsUpdate = true;
  const floor = mesh(new THREE.PlaneGeometry(W, D), fm, 0, 0, 0, false, true); floor.rotation.x = -Math.PI / 2; G.add(floor);
  const v = mesh(new THREE.PlaneGeometry(90, 90), std({ color: '#040306' }), 0, -0.02, 0, false, false); v.rotation.x = -Math.PI / 2; G.add(v);
  const wallTex = b.style === 'stone' || b.type === 'chapel' ? flowTex('stone') : flowTex('timber');
  const wallM = std({ map: wallTex, roughness: 0.92 });
  box(G, W + 0.3, H, 0.2, wallM, 0, 0, -D / 2 - 0.1, 2.4); box(G, 0.2, H, D + 0.3, wallM, -W / 2 - 0.1, 0, 0, 2.4);
  box(G, W + 0.3, 0.5, 0.2, wallM, 0, 0, D / 2 + 0.1, 2.4); box(G, 0.2, 0.5, D + 0.3, wallM, W / 2 + 0.1, 0, 0, 2.4);
  const beam = std({ color: b.timberColor || '#3a2a1e' });
  for (let x = -W / 2 + 2; x < W / 2; x += 2.5) box(G, 0.22, 0.22, D, beam, x, H - 0.2, 0);
  const night = emissive('#1c2440', 0.7);
  for (let i = 0; i < Math.floor(W / 3.5); i++) G.add(mesh(new THREE.BoxGeometry(0.9, 1.1, 0.05), night, -W / 2 + 1.8 + i * 3.5, 1.7, -D / 2 + 0.01, false, false));
  A.boxCol(-W / 2 - 1, W / 2 + 1, -D / 2 - 1, -D / 2); A.boxCol(-W / 2 - 1, W / 2 + 1, D / 2, D / 2 + 1);
  A.boxCol(-W / 2 - 1, -W / 2, -D / 2, D / 2); A.boxCol(W / 2, W / 2 + 1, -D / 2, D / 2);
  const lc = LIGHT[I.light] || LIGHT.warm, nl = Math.max(2, Math.round(W * D / 25));
  for (let i = 0; i < nl; i++) A.light(-W / 2 + (i + 0.5) * W / nl, 2.6, (i % 2 ? 1 : -1) * D * 0.18, lc, 15, 10, { flicker: I.light === 'candle' });
  // exit
  const f = b.door || 's'; let ex = 0, ez = 0, nx = 0, nz = 0;
  if (f === 's') { ez = D / 2; nz = -1; } else if (f === 'n') { ez = -D / 2; nz = 1; } else if (f === 'e') { ex = W / 2; nx = -1; } else { ex = -W / 2; nx = 1; }
  const tall = f === 'n' || f === 'w';
  G.add(mesh(nz ? new THREE.BoxGeometry(1.3, tall ? 2.3 : 0.5, 0.22) : new THREE.BoxGeometry(0.22, tall ? 2.3 : 0.5, 1.3), std({ map: T.planks('#5a3a24') }), ex, tall ? 1.15 : 0.25, ez));
  G.add(mesh(new THREE.PlaneGeometry(1.5, 0.9).rotateX(-Math.PI / 2), std({ color: '#6a3a2a' }), ex + nx * 0.6, 0.01, ez + nz * 0.6, false, true));
  A.exit = new THREE.Vector3(ex + nx * 1.4, 0, ez + nz * 1.4);
  A.interact.push({ kind: 'exit', pos: new THREE.Vector3(ex + nx * 0.6, 0, ez + nz * 0.6), radius: 1.2, label: 'Leave', id: 'exit:' + b.id });
  (I.furniture || []).forEach((it, i) => furniture(A, it, i));
  (I.examines || []).forEach((e, i) => A.interact.push({ kind: 'examine', pos: new THREE.Vector3(e.x, 0, e.z), radius: 1.1, label: e.label, text: e.text, id: `${A.id}:ex${i}`, lore: true }));
  A.zSpawn = [];
  return A;
}

const FURN_LABEL = { bed: 'Bed', table: 'Table', shelf: 'Shelf', bookshelf: 'Bookshelf', barrel: 'Barrel', crate: 'Crate', counter: 'Counter', cabinet: 'Cabinet', chest: 'Chest', weapon_rack: 'Weapon rack', wardrobe: 'Wardrobe', keg: 'Keg', altar: 'Altar', cauldron: 'Cauldron', forge: 'Forge', anvil: 'Anvil', hearth: 'Hearth' };

function furniture(A, it, i) {
  const G = new THREE.Group(); G.position.set(it.x, 0, it.z); G.rotation.y = it.rot || 0; A.placeholder.add(G);
  const add = (w, h, d, m, x, y, z, t) => box(G, w, h, d, m, x, y, z, t);
  const wood = std({ map: flowTex('planks') }), dark = std({ color: '#2e241e' }), stone = std({ map: flowTex('stone') }), iron = std({ color: '#3a3c42', metalness: 0.6, roughness: 0.4 });
  let w = it.w || 1, d = it.d || 1, solid = true;
  switch (it.t) {
    case 'bed': w = it.w || 1.2; d = it.d || 2.1; add(w, 0.45, d, wood, 0, 0, 0); add(w - 0.1, 0.18, d - 0.3, std({ color: '#d8d0c0' }), 0, 0.45, 0.1); add(w - 0.15, 0.12, 0.5, std({ color: '#e8e0d0' }), 0, 0.6, -d / 2 + 0.35); add(w - 0.1, 0.2, d * 0.5, std({ color: '#7a4a4a' }), 0, 0.5, d * 0.2); break;
    case 'table': w = it.w || 1.6; d = it.d || 0.9; add(w, 0.08, d, wood, 0, 0.74, 0); for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(0.08, 0.74, 0.08, dark, sx * (w / 2 - 0.1), 0, sz * (d / 2 - 0.1)); w *= 0.8; d *= 0.8; break;
    case 'chair': w = d = 0.5; add(0.45, 0.06, 0.45, wood, 0, 0.45, 0); add(0.45, 0.6, 0.06, wood, 0, 0.45, -0.2); add(0.4, 0.45, 0.4, dark, 0, 0, 0); solid = false; break;
    case 'bench': case 'pew': w = it.w || 2; d = it.d || 0.5; add(w, 0.08, d, wood, 0, 0.45, 0); if (it.t === 'pew') add(w, 0.6, 0.08, wood, 0, 0.45, -d / 2); add(0.08, 0.45, d, dark, -w / 2 + 0.1, 0, 0); add(0.08, 0.45, d, dark, w / 2 - 0.1, 0, 0); break;
    case 'shelf': case 'bookshelf': case 'cabinet': case 'wardrobe': {
      w = it.w || 1.4; d = it.d || 0.45; const h = it.t === 'cabinet' ? 1.1 : 2.0; add(w, h, d, wood, 0, 0, 0);
      if (it.t !== 'wardrobe' && it.t !== 'cabinet') for (let l = 0; l < 3; l++) for (let k = 0; k < Math.floor(w / 0.18); k++) if ((k * 7 + l * 3 + i) % 4) add(0.12, 0.3 + ((k * 5) % 3) * 0.05, 0.25, std({ color: ['#7a2a2a', '#2a4a6a', '#6a5a2a', '#3a5a3a', '#5a3a5a'][(k + l + i) % 5] }), -w / 2 + 0.12 + k * 0.18, 0.25 + l * 0.6, d / 2 - 0.05);
      break;
    }
    case 'barrel': case 'keg': w = d = 0.75; G.add(mesh(new THREE.CylinderGeometry(0.36, 0.36, it.t === 'keg' ? 0.7 : 0.9, 10), std({ map: T.planks('#7a5432') }), 0, 0.45, 0)); break;
    case 'crate': case 'chest': w = it.t === 'chest' ? 1.0 : 0.8; d = it.t === 'chest' ? 0.6 : 0.8; add(w, it.t === 'chest' ? 0.6 : 0.8, d, std({ map: T.planks(it.t === 'chest' ? '#5a3a24' : '#8a6a42') }), 0, 0, 0, 0.8); if (it.t === 'chest') add(w + 0.02, 0.08, d + 0.02, iron, 0, 0.45, 0); break;
    case 'hearth': w = it.w || 2; d = it.d || 0.8; add(w, 1.4, d, stone, 0, 0, 0, 1); add(w * 0.6, 0.6, 0.1, emissive('#ff7a2a', 3.5), 0, 0.25, d / 2 + 0.01); add(w * 0.6, 1.8, d * 0.6, stone, 0, 1.4, -0.05, 1); A.light(it.x + Math.sin(it.rot || 0) * 1.0, 0.9, it.z + Math.cos(it.rot || 0) * 1.0, '#ff8a3a', 14, 8, { flicker: true }); break;
    case 'forge': w = it.w || 1.6; d = it.d || 1.2; add(w, 0.9, d, stone, 0, 0, 0, 1); add(w * 0.7, 0.1, d * 0.6, emissive('#ff5a1a', 4), 0, 0.9, 0); A.light(it.x, 1.4, it.z, '#ff6a2a', 18, 8, { flicker: true }); break;
    case 'anvil': w = 0.8; d = 0.4; add(0.5, 0.5, 0.35, dark, 0, 0, 0); add(0.8, 0.25, 0.3, iron, 0, 0.5, 0); break;
    case 'altar': w = it.w || 2; d = it.d || 1; add(w, 1.0, d, stone, 0, 0, 0, 1); add(w + 0.1, 0.05, d + 0.1, std({ color: '#d8d0c0' }), 0, 1.0, 0); for (const s of [-1, 1]) { add(0.08, 0.35, 0.08, std({ color: '#e8e0c8' }), s * w * 0.35, 1.05, 0); add(0.06, 0.1, 0.06, emissive('#ffd08a', 4), s * w * 0.35, 1.4, 0); } A.light(it.x, 1.8, it.z, '#ffd08a', 8, 6, { flicker: true }); break;
    case 'counter': w = it.w || 2.4; d = it.d || 0.7; add(w, 1.0, d, wood, 0, 0, 0); add(w + 0.1, 0.06, d + 0.1, dark, 0, 1.0, 0); break;
    case 'rug': w = it.w || 2; d = it.d || 1.4; G.add(mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), std({ map: T.stripes('#6a2a2a', '#8a6a3a') }), 0, 0.012, 0, false, true)); solid = false; break;
    case 'candelabra': w = d = 0.4; add(0.06, 1.3, 0.06, iron, 0, 0, 0); for (const s of [-1, 0, 1]) add(0.05, 0.12, 0.05, emissive('#ffcf7a', 4), s * 0.15, 1.35, 0); A.light(it.x, 1.6, it.z, '#ffc06a', 7, 6, { flicker: true }); break;
    case 'weapon_rack': w = it.w || 1.4; d = 0.35; add(w, 0.1, 0.3, wood, 0, 0.2, 0); add(w, 0.1, 0.3, wood, 0, 1.3, 0); for (let k = 0; k < 4; k++) add(0.05, 1.4, 0.05, iron, -w / 2 + 0.2 + k * (w - 0.4) / 3, 0.1, 0.05); break;
    case 'cauldron': w = d = 1; G.add(mesh(new THREE.SphereGeometry(0.5, 10, 6, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.65), iron, 0, 0.6, 0)); G.add(mesh(new THREE.CircleGeometry(0.42, 10).rotateX(-Math.PI / 2), emissive('#5aff8a', 1.6), 0, 0.75, 0, false, false)); A.light(it.x, 1.2, it.z, '#6aff9a', 5, 4); break;
    case 'loom': w = 1.4; d = 0.8; add(1.4, 1.6, 0.1, wood, 0, 0, -0.3); add(1.2, 1.0, 0.02, std({ map: T.stripes('#8a5a5a', '#d8c8a8') }), 0, 0.5, -0.24); add(1.4, 0.8, 0.5, wood, 0, 0, 0.1); break;
    default: add(w, 0.8, d, wood, 0, 0, 0);
  }
  const c = Math.cos(it.rot || 0), s = Math.sin(it.rot || 0); const hw = Math.abs(w / 2 * c) + Math.abs(d / 2 * s), hd = Math.abs(w / 2 * s) + Math.abs(d / 2 * c);
  if (solid) A.boxCol(it.x - hw, it.x + hw, it.z - hd, it.z + hd);
  if (it.loot) A.interact.push({ kind: 'loot', pos: new THREE.Vector3(it.x, 0, it.z), radius: Math.max(hw, hd) + 0.9, label: FURN_LABEL[it.t] || it.t, table: it.loot, id: `${A.id}:f${i}` });
}
