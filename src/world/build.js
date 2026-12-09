// Geometry + material helpers and prop builders shared by town and interiors.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { T } from '../core/tex.js';
import { fadeable } from '../core/pixel.js';

export const wetMats = []; // ground materials whose roughness follows rain

export function std(opt = {}) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0, ...opt });
  return m;
}
export function emissive(color, k = 2.5) {
  return new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color(color), emissiveIntensity: k, roughness: 1 });
}

// Box with UVs scaled to world size (tile = metres per texture repeat)
export function boxGeo(w, h, d, tile = 2) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i; uv.setXY(k, uv.getX(k) * dims[f][0] / tile, uv.getY(k) * dims[f][1] / tile);
  }
  return g;
}

export function mesh(geo, mat, x = 0, y = 0, z = 0, cast = true, recv = true) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = recv; return m;
}
export function box(parent, w, h, d, mat, x, y, z, tile = 2) {
  const m = mesh(boxGeo(w, h, d, tile), mat, x, y + h / 2, z); parent.add(m); return m;
}

export class Area {
  constructor(id) {
    this.id = id; this.group = new THREE.Group(); this.group.name = id;
    this.colliders = []; this.lights = []; this.interact = []; this.fades = []; this.placeholder = new THREE.Group();
    this.group.add(this.placeholder);
    this.zombies = [];
  }
  boxCol(x0, x1, z0, z1) { this.colliders.push({ t: 'b', x0, x1, z0, z1 }); }
  circCol(x, z, r) { this.colliders.push({ t: 'c', x, z, r }); }
  light(x, y, z, color, intensity, distance, extra = {}) { this.lights.push({ pos: new THREE.Vector3(x, y, z), color: new THREE.Color(color), intensity, distance, ...extra }); }
}

// ---------- Props ----------
function rotXZ(x, z, rot) { const c = Math.cos(rot), s = Math.sin(rot); return [x * c + z * s, -x * s + z * c]; }

export function buildProp(area, p) {
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = p.rot || 0;
  const par = area.placeholder;
  const add = (w, h, d, mat, x, y, z, tile) => box(g, w, h, d, mat, x, y, z, tile);
  let label = null, radius = 1.2, col = null;
  switch (p.t) {
    case 'car': case 'police_car': {
      const police = p.t === 'police_car';
      const body = std({ color: police ? '#1c1c22' : p.color, roughness: 0.35, metalness: 0.3 });
      const white = std({ color: '#d8d8d8', roughness: 0.4 });
      add(4.2, 0.75, 1.8, body, 0, 0.3, 0);
      if (police) add(1.6, 0.6, 1.82, white, 0, 0.35, 0);
      add(2.2, 0.6, 1.6, std({ color: '#141820', roughness: 0.15, metalness: 0.5 }), -0.2, 1.05, 0);
      add(2.0, 0.08, 1.62, body, -0.2, 1.65, 0);
      const wheel = std({ color: '#111' });
      for (const [wx, wz] of [[1.3, 0.85], [-1.3, 0.85], [1.3, -0.85], [-1.3, -0.85]]) {
        const w = mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 10), wheel, wx, 0.34, wz); w.rotation.x = Math.PI / 2; g.add(w);
      }
      const hl = emissive(p.wreck ? '#000' : '#fff2c0', p.wreck ? 0 : 1.2);
      add(0.05, 0.14, 0.4, hl, 2.11, 0.75, 0.6); add(0.05, 0.14, 0.4, hl, 2.11, 0.75, -0.6);
      add(0.05, 0.14, 0.4, emissive('#ff2020', 1.5), -2.11, 0.75, 0.6); add(0.05, 0.14, 0.4, emissive('#ff2020', 1.5), -2.11, 0.75, -0.6);
      if (police) {
        add(0.3, 0.14, 0.7, emissive('#ff2a2a', 4), -0.2, 1.73, 0.4); add(0.3, 0.14, 0.7, emissive('#2a5aff', 4), -0.2, 1.73, -0.4);
        area.light(p.x, 2.2, p.z, '#ff3030', 7, 9, { flash: 'police' });
      }
      if (p.wreck) { g.rotation.z = 0.04; }
      const [ax, az] = rotXZ(2.2, 0.95, p.rot || 0);
      col = () => { // oriented box approx with 3 circles
        for (const t of [-1.4, 0, 1.4]) { const [cx, cz] = rotXZ(t, 0, p.rot || 0); area.circCol(p.x + cx, p.z + cz, 0.95); }
      };
      label = police ? 'Police cruiser' : 'Car'; radius = 2.4;
      break;
    }
    case 'pump': {
      add(0.6, 1.5, 0.4, std({ color: '#c8c8c0' }), 0, 0.15, 0);
      add(0.5, 0.35, 0.05, emissive('#80ffd0', 1.2), 0, 1.15, 0.21);
      add(1.2, 0.15, 0.8, std({ color: '#777' }), 0, 0, 0);
      area.circCol(p.x, p.z, 0.45); break;
    }
    case 'vending': {
      add(1.0, 2.0, 0.8, std({ color: '#b8241e', roughness: 0.4 }), 0, 0, 0);
      add(0.7, 1.3, 0.04, emissive('#ffe6c8', 1.6), -0.08, 0.5, 0.41);
      add(0.12, 0.6, 0.04, emissive('#ff4a3a', 2), 0.36, 0.9, 0.41);
      area.light(p.x, 1.4, p.z + 0.8, '#ff5040', 4, 5);
      area.boxCol(p.x - 0.55, p.x + 0.55, p.z - 0.45, p.z + 0.45); label = 'Red vending machine'; break;
    }
    case 'payphone': {
      add(0.12, 2.0, 0.12, std({ color: '#555' }), 0, 0, 0);
      add(0.6, 0.9, 0.35, std({ color: '#7a8088', metalness: 0.3, roughness: 0.4 }), 0, 1.0, 0.15);
      add(0.5, 0.12, 0.4, emissive('#e8f0ff', 1.5), 0, 1.95, 0.15);
      area.circCol(p.x, p.z, 0.35); label = 'Payphone'; break;
    }
    case 'dumpster': {
      add(1.9, 1.2, 1.1, std({ color: '#2e4a36', roughness: 0.6 }), 0, 0, 0);
      add(1.95, 0.08, 1.15, std({ color: '#243a2a' }), 0, 1.2, 0);
      area.boxCol(p.x - 0.65, p.x + 0.65, p.z - 1.0, p.z + 1.0); label = 'Dumpster'; break;
    }
    case 'trash': {
      const m = mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.9, 8), std({ color: '#4a4e52', roughness: 0.5, metalness: 0.4 }), 0, 0.45, 0); g.add(m);
      area.circCol(p.x, p.z, 0.35); label = 'Trash can'; radius = 1.0; break;
    }
    case 'mailbox': {
      add(0.08, 1.0, 0.08, std({ color: '#3a2e24' }), 0, 0, 0);
      add(0.3, 0.3, 0.5, std({ color: '#2c3e6a', roughness: 0.4 }), 0, 1.0, 0);
      label = 'Mailbox'; radius = 1.0; break;
    }
    case 'bench': {
      const w = std({ map: T.wood('#6b4a32') });
      add(1.8, 0.08, 0.5, w, 0, 0.45, 0); add(1.8, 0.45, 0.06, w, 0, 0.55, -0.24);
      add(0.06, 0.45, 0.45, std({ color: '#222' }), -0.8, 0, 0); add(0.06, 0.45, 0.45, std({ color: '#222' }), 0.8, 0, 0);
      const [dx, dz] = rotXZ(0.6, 0, p.rot || 0); area.circCol(p.x + dx, p.z + dz, 0.35); area.circCol(p.x - dx, p.z - dz, 0.35); break;
    }
    case 'hydrant': {
      const m = mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.7, 8), std({ color: '#a8302a', roughness: 0.5 }), 0, 0.35, 0); g.add(m);
      area.circCol(p.x, p.z, 0.25); break;
    }
    case 'board': {
      add(0.08, 1.8, 0.08, std({ color: '#3a2e24' }), -0.5, 0, 0); add(0.08, 1.8, 0.08, std({ color: '#3a2e24' }), 0.5, 0, 0);
      add(1.2, 0.9, 0.05, std({ color: '#c8b890', map: T.stucco('#c8b890') }), 0, 0.9, 0);
      label = 'Notice board'; break;
    }
    case 'crate': {
      add(1, 1, 1, std({ map: T.wood('#7a5a3a') }), 0, 0, 0, 1);
      area.boxCol(p.x - 0.5, p.x + 0.5, p.z - 0.5, p.z + 0.5); break;
    }
  }
  if (col) col();
  par.add(g);
  if (p.loot || p.examine) {
    label = p.label || label;
    area.interact.push({ kind: p.loot ? 'loot' : 'examine', pos: new THREE.Vector3(p.x, 0, p.z), radius, label: label || p.t, table: p.loot, text: p.examine, id: `${area.id}:${p.t}:${p.x}:${p.z}` });
    if (p.loot && p.examine) area.interact.push({ kind: 'examine', pos: new THREE.Vector3(p.x, 0, p.z), radius, label, text: p.examine, id: `${area.id}:x:${p.x}:${p.z}` });
  }
  return g;
}

export function buildTree(area, t) {
  const g = new THREE.Group(); g.position.set(t.x, 0, t.z); g.scale.setScalar(t.s);
  g.add(mesh(new THREE.CylinderGeometry(0.15, 0.22, 2.2, 6), std({ color: '#3a2a22' }), 0, 1.1, 0));
  const leaf = std({ color: '#26331f', flatShading: true });
  const leaf2 = std({ color: '#2f3d24', flatShading: true });
  for (const [x, y, z, r, m] of [[0, 2.8, 0, 1.4, leaf], [0.6, 3.5, 0.2, 1.0, leaf2], [-0.5, 3.7, -0.3, 0.9, leaf], [0.1, 4.3, 0, 0.7, leaf2]]) {
    g.add(mesh(new THREE.IcosahedronGeometry(r, 0), m, x, y, z));
  }
  area.placeholder.add(g); area.circCol(t.x, t.z, 0.3 * t.s);
  const fm = [leaf, leaf2]; fm.forEach(fadeable);
  area.fades.push({ kind: 'tree', x: t.x, z: t.z, r: 1.6 * t.s, h: 5 * t.s, mats: fm, cur: 1 });
}

export function buildStreetlight(area, s) {
  const g = new THREE.Group(); g.position.set(s.x, 0, s.z);
  const pole = std({ color: '#2a2a30', metalness: 0.4, roughness: 0.5 });
  g.add(mesh(new THREE.CylinderGeometry(0.07, 0.1, 5.2, 6), pole, 0, 2.6, 0));
  const dx = s.x > 0 === Math.abs(s.z) < 7 ? -1 : 1; // arm toward road
  const towardRoad = Math.abs(s.z) < 7 ? [0, -Math.sign(s.z)] : [-Math.sign(s.x), 0];
  const arm = mesh(new THREE.BoxGeometry(1.3, 0.08, 0.08), pole, towardRoad[0] * 0.65, 5.1, towardRoad[1] * 0.65);
  if (towardRoad[1]) arm.rotation.y = Math.PI / 2; g.add(arm);
  const head = mesh(new THREE.BoxGeometry(0.5, 0.12, 0.3), emissive(s.color, 6), towardRoad[0] * 1.2, 5.0, towardRoad[1] * 1.2);
  g.add(head);
  area.placeholder.add(g); area.circCol(s.x, s.z, 0.15);
  area.light(s.x + towardRoad[0] * 1.2, 4.8, s.z + towardRoad[1] * 1.2, s.color, 140, 17, { street: true });
  void dx;
}

// Merge static meshes that share a material (and shadow flags) into one mesh each: far fewer draw calls.
// Meshes marked userData.noMerge (animated parts) are left alone.
export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), groups = new Map(), victims = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.userData.noMerge || !o.material?.isMeshStandardMaterial || Array.isArray(o.material)) return;
    for (let p = o.parent; p && p !== root; p = p.parent) if (p.userData.noMerge) return;
    const wp = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld); // spatial cells keep frustum culling effective
    const key = o.material.uuid + (o.castShadow ? 'c' : '') + (o.receiveShadow ? 'r' : '') + '@' + Math.floor(wp.x / 12) + ',' + Math.floor(wp.z / 12);
    if (!groups.has(key)) groups.set(key, []); groups.get(key).push(o);
  });
  let before = 0, after = 0;
  for (const list of groups.values()) {
    before += list.length; if (list.length < 2) { after++; continue; }
    const geos = list.map((o) => {
      let g = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      if (g.index) g = g.toNonIndexed();
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      g.morphAttributes = {}; g.clearGroups(); return g;
    });
    const merged = mergeGeometries(geos, false); if (!merged) { after += list.length; continue; }
    const m = new THREE.Mesh(merged, list[0].material); m.castShadow = list[0].castShadow; m.receiveShadow = list[0].receiveShadow; m.layers.mask = list[0].layers.mask;
    root.add(m); victims.push(...list); after++;
  }
  for (const o of victims) o.removeFromParent();
  return { before, after };
}
