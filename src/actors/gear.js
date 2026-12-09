// Procedural meshes for medieval weapons, off-hands, helmets and capes (read clearly at pixel scale).
import * as THREE from 'three';

const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, ...o });
const steel = () => M('#a8aeb8', { metalness: 0.75, roughness: 0.3 });
const glow = (c, k = 2.5) => new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color(c), emissiveIntensity: k });
const B = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; return o; };
const C = (rt, rb, h, m, x = 0, y = 0, z = 0, seg = 8) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.position.set(x, y, z); o.castShadow = true; return o; };
const ELEM = { fire: '#ff6a2a', frost: '#7ad8ff', storm: '#c8a8ff', holy: '#ffe08a', shadow: '#9a4aff', neutral: '#d8e0ff' };

// Weapons point along local +Z (held in hand). Returns Group.
export function weaponMesh(item) {
  const w = item.weapon || {}; const mesh = w.mesh || w.weaponType || 'sword';
  const col = item.color || '#a8aeb8', col2 = item.color2 || '#5a3a24', el = ELEM[w.element] || null;
  const g = new THREE.Group();
  const grip = M(col2), blade = el && w.element !== 'neutral' ? M(col, { metalness: 0.6, roughness: 0.3, emissive: new THREE.Color(el), emissiveIntensity: 0.6 }) : M(col, { metalness: 0.7, roughness: 0.3 });
  switch (mesh) {
    case 'sword': case 'longsword': { const L = mesh === 'longsword' ? 0.95 : 0.75;
      g.add(B(0.035, 0.035, 0.2, grip, 0, 0, 0)); g.add(B(0.22, 0.04, 0.04, M('#8a7a4a', { metalness: 0.6 }), 0, 0, 0.11)); g.add(B(0.06, 0.015, L, blade, 0, 0, 0.13 + L / 2)); break; }
    case 'greatsword': g.add(B(0.04, 0.04, 0.35, grip, 0, 0, 0.05)); g.add(B(0.32, 0.05, 0.05, M('#6a6a70', { metalness: 0.6 }), 0, 0, 0.24)); g.add(B(0.11, 0.02, 1.25, blade, 0, 0, 0.9)); break;
    case 'dagger': g.add(B(0.03, 0.03, 0.12, grip)); g.add(B(0.1, 0.03, 0.03, steel(), 0, 0, 0.07)); g.add(B(0.04, 0.012, 0.28, blade, 0, 0, 0.22)); break;
    case 'bow': case 'longbow': { // grip at the origin, limbs along +-Y, bulging toward +Z (shooting direction), string behind
      const L = mesh === 'longbow' ? 1.5 : 1.15, wood = M(col2), pts = [];
      for (let k = 0; k <= 10; k++) { const t = k / 10 * 2 - 1; pts.push(new THREE.Vector3(0, t * L / 2, 0.14 * (1 - t * t) * L - 0.05 * L)); }
      const limb = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.018, 5), wood); limb.position.z = -0.09 * L; g.add(limb);
      g.add(B(0.04, 0.14, 0.05, M('#3a2418'), 0, 0, 0)); // leather grip
      const tipZ = -0.05 * L - 0.09 * L; g.add(B(0.004, L * 0.995, 0.004, M('#e8e0c8'), 0, 0, tipZ)); // string
      g.userData.vertical = true; break; }
    case 'staff': case 'crook_staff': g.add(C(0.025, 0.03, 1.7, M(col2), 0, 0, 0.35).rotateX(Math.PI / 2)); { const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.09, 0), el ? glow(el, 2.2) : M(col)); orb.position.z = 1.25; g.add(orb); if (mesh === 'crook_staff') { const h = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.02, 4, 8, Math.PI), M(col2)); h.position.z = 1.25; h.rotation.y = Math.PI / 2; g.add(h); } } break;
    case 'tome': g.add(B(0.2, 0.06, 0.26, M(col), 0, 0, 0.08)); g.add(B(0.18, 0.065, 0.24, M('#e8e0c8'), 0.01, 0, 0.08)); if (el) g.add(B(0.06, 0.068, 0.06, glow(el, 2), 0, 0, 0.08)); break;
    case 'gauntlet': g.add(B(0.12, 0.1, 0.16, M(col, { metalness: 0.6, roughness: 0.35 }), 0, 0, 0.0)); g.add(B(0.1, 0.1, 0.06, el ? glow(el, 2) : M(col2), 0, 0.03, 0.05)); break;
    case 'shield_round': { const s = C(0.32, 0.32, 0.05, M(col, { roughness: 0.7 }), 0, 0, 0, 12); s.rotation.x = Math.PI / 2; g.add(s); g.add(C(0.07, 0.07, 0.07, steel(), 0, 0, 0.03).rotateX(Math.PI / 2)); g.userData.offhand = 'shield'; break; }
    case 'buckler': { const s = C(0.2, 0.2, 0.04, M(col), 0, 0, 0, 10); s.rotation.x = Math.PI / 2; g.add(s); g.userData.offhand = 'shield'; break; }
    case 'shield_kite': { const s = B(0.45, 0.65, 0.05, M(col, { roughness: 0.6 }), 0, 0, 0); g.add(s); g.add(B(0.08, 0.5, 0.06, M(col2), 0, 0, 0.01)); g.add(B(0.35, 0.08, 0.06, M(col2), 0, 0.1, 0.01)); g.userData.offhand = 'shield'; break; }
    case 'quiver': g.add(C(0.07, 0.06, 0.6, M(col2), 0, 0, 0)); for (let i = 0; i < 4; i++) g.add(B(0.01, 0.12, 0.01, M('#e8e0c8'), (i - 1.5) * 0.025, 0.34, 0)); g.userData.back = true; break;
    case 'bell': g.add(C(0.02, 0.02, 0.15, M(col2), 0, 0, 0.05).rotateX(Math.PI / 2)); g.add(new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.14, 10, 1, true), M('#c8a84a', { metalness: 0.8, roughness: 0.3, side: THREE.DoubleSide }))); g.children[g.children.length - 1].position.z = 0.17; g.children[g.children.length - 1].rotation.x = -Math.PI / 2; break;
    case 'totem': g.add(B(0.08, 0.08, 0.35, M(col2), 0, 0, 0.12)); g.add(B(0.12, 0.12, 0.1, el ? glow(el, 1.6) : M(col), 0, 0, 0.32)); break;
    case 'lantern_focus': g.add(B(0.12, 0.16, 0.12, glow('#ffd08a', 3), 0, -0.1, 0.05)); g.add(B(0.02, 0.2, 0.02, M('#333'), 0, 0.03, 0.05)); break;
    default: g.add(B(0.05, 0.05, 0.6, blade, 0, 0, 0.3));
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export function helmMesh(item, head) {
  const a = item.armor || {}; const mesh = a.mesh || 'helm_open'; const r = head.radius * 1.18;
  const col = item.color || '#9aa0a8', col2 = item.color2 || '#4a3424'; const metal = !!a.metal;
  const m = M(col, metal ? { metalness: 0.7, roughness: 0.35 } : { roughness: 0.9 }); const m2 = M(col2);
  const g = new THREE.Group();
  const dome = (k = 1, mat = m, open = Math.PI / 2) => { const d = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8, 0, Math.PI * 2, 0, open), mat); d.scale.y = k; return d; };
  switch (mesh) {
    case 'helm_great': { const c = C(r * 1.02, r * 1.05, r * 2.1, m, 0, -r * 0.2, 0, 10); g.add(c); g.add(dome(0.5)); g.children[1].position.y = r * 0.85; g.add(B(r * 1.6, r * 0.12, 0.02, M('#0a0a0c'), 0, -r * 0.05, r * 1.03)); break; }
    case 'helm_bascinet': { const d = dome(1.25, m, Math.PI * 0.62); g.add(d); const v = new THREE.Mesh(new THREE.ConeGeometry(r * 0.6, r * 1.0, 6), m); v.rotation.x = Math.PI / 2; v.position.set(0, -r * 0.35, r * 0.95); g.add(v); break; }
    case 'helm_open': { g.add(dome(1.0, m, Math.PI * 0.55)); g.add(B(0.03, r * 0.9, 0.03, m, 0, -r * 0.35, r * 1.02)); break; }
    case 'kettle_hat': { g.add(dome(0.9)); const br = C(r * 1.65, r * 1.65, 0.02, m, 0, 0, 0, 14); g.add(br); break; }
    case 'hood': { const h = new THREE.Mesh(new THREE.SphereGeometry(r * 1.18, 10, 8, Math.PI * 0.15, Math.PI * 1.7), M(col, { roughness: 0.95, side: THREE.DoubleSide })); h.rotation.y = Math.PI; h.position.y = -r * 0.3; g.add(h); break; }
    case 'wizard_hat': { const br = C(r * 1.9, r * 1.9, 0.02, M(col), 0, 0, 0, 14); g.add(br); const cone = new THREE.Mesh(new THREE.ConeGeometry(r * 0.95, r * 3.2, 10), M(col)); cone.position.set(0, r * 1.5, -r * 0.1); cone.rotation.x = -0.18; g.add(cone); g.add(C(r * 0.97, r * 0.97, r * 0.25, m2, 0, r * 0.1, 0, 10)); break; }
    case 'circlet': { const t = new THREE.Mesh(new THREE.TorusGeometry(r * 0.95, 0.012, 4, 16), M(col, { metalness: 0.8, roughness: 0.25 })); t.rotation.x = Math.PI / 2; t.position.y = r * 0.2; g.add(t); g.add(B(0.03, 0.03, 0.02, glow(col2, 2), 0, r * 0.22, r * 0.95)); break; }
    case 'coif': { const h = new THREE.Mesh(new THREE.SphereGeometry(r * 1.08, 10, 8, Math.PI * 0.2, Math.PI * 1.6), M(col, { metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide })); h.rotation.y = Math.PI; h.position.y = -r * 0.25; g.add(h); break; }
    case 'straw_hat': { g.add(dome(0.6, M(col))); g.add(C(r * 2.0, r * 2.0, 0.02, M(col), 0, 0, 0, 14)); break; }
    default: return null;
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.position.set(head.center.x, head.top - r * 0.5, head.center.z - 0.005);
  g.userData.hidesHair = ['helm_great', 'helm_bascinet', 'hood', 'coif'].includes(mesh);
  return g;
}

// Cape: a few hinged panels that sway (game calls swayCape each frame).
export function capeMesh(item) {
  const mesh = item.armor?.mesh || 'cape_short'; const long = mesh !== 'cape_short';
  const mat = M(item.color || '#5a2a2a', { roughness: 0.95, side: THREE.DoubleSide });
  const root = new THREE.Group(); let parent = root; const segs = long ? 4 : 3; const segH = long ? 0.3 : 0.22;
  root.userData.segs = [];
  for (let i = 0; i < segs; i++) {
    const pivot = new THREE.Group(); pivot.position.y = i ? -segH : 0; parent.add(pivot);
    const w = 0.42 + i * 0.05; const p = new THREE.Mesh(new THREE.PlaneGeometry(w, segH), mat); p.position.y = -segH / 2; p.castShadow = true; pivot.add(p);
    root.userData.segs.push(pivot); parent = pivot;
  }
  if (mesh === 'cloak_hooded') { const h = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2), mat); h.rotation.x = Math.PI * 0.6; h.position.set(0, 0.12, -0.02); root.add(h); }
  root.position.set(0, 0.1, -0.13); root.rotation.x = 0.12;
  return root;
}
export function swayCape(cape, speed, t) {
  if (!cape) return; const s = cape.userData.segs;
  s.forEach((p, i) => { const tgt = Math.min(1.2, speed * 0.16) * (0.4 + i * 0.25) + Math.sin(t * 3 + i * 0.8) * 0.04 * (1 + speed * 0.3); p.rotation.x += (tgt - p.rotation.x) * 0.15; });
}
