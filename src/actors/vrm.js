// VRM loading, cheap cloning, material conversion, skinned garment shells, hair, hats, held gear.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

const loader = new GLTFLoader();
loader.register((p) => new VRMLoaderPlugin(p));

const REGION = (h) => {
  if (h === 'hips') return 'hips';
  if (['spine', 'chest', 'upperChest', 'leftShoulder', 'rightShoulder'].includes(h)) return 'torso';
  if (h === 'neck') return 'neck';
  if (/UpperArm/.test(h)) return 'upper_arms';
  if (/LowerArm/.test(h)) return 'lower_arms';
  if (/Hand|Thumb|Index|Middle|Ring|Little/.test(h)) return 'hands';
  if (/UpperLeg/.test(h)) return 'thighs';
  if (/LowerLeg/.test(h)) return 'shins';
  if (/Foot|Toes/.test(h)) return 'feet';
  return 'head';
};

export async function loadBase(url, sex) {
  const gltf = await loader.loadAsync(url);
  const vrm = gltf.userData.vrm;
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  vrm.humanoid.autoUpdateHumanBones = false;
  const boneNames = {};
  for (const [h, b] of Object.entries(vrm.humanoid.rawHumanBones)) if (b?.node) boneNames[h] = b.node.name;
  const raw2h = Object.fromEntries(Object.entries(boneNames).map(([h, n]) => [n, h]));
  vrm.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    const conv = (m) => {
      const s = new THREE.MeshStandardMaterial({ name: m.name, map: m.map || null, color: m.color ? m.color.clone() : new THREE.Color(1, 1, 1),
        transparent: !!m.transparent, alphaTest: m.transparent ? 0.02 : (m.alphaTest || 0), side: m.side, roughness: 0.72, depthWrite: !m.transparent });
      return s;
    };
    if (Array.isArray(o.material)) { o.geometry.clearGroups(); o.material = o.material[0]; } // drop MToon outline pass
    o.material = conv(o.material);
  });
  vrm.scene.updateMatrixWorld(true);
  // Body + head metrics
  let body = null, skin = null;
  vrm.scene.traverse((o) => { if (o.isSkinnedMesh && /Body/i.test(o.material.name)) body = o; if (o.isSkinnedMesh && /Face_00_SKIN/.test(o.material.name)) skin = o; });
  const headBone = vrm.scene.getObjectByName(boneNames.head);
  const hb = new THREE.Box3().setFromBufferAttribute(skin.geometry.attributes.position);
  const headPos = headBone.getWorldPosition(new THREE.Vector3());
  const head = { center: hb.getCenter(new THREE.Vector3()).sub(headPos), top: hb.max.y - headPos.y, radius: (hb.max.x - hb.min.x) / 2, box: hb };
  // Per-vertex region classification for the body
  const regionOf = (mesh) => {
    const bones = mesh.skeleton.bones.map((b) => { let n = b; while (n && !raw2h[n.name]) n = n.parent; return n ? REGION(raw2h[n.name]) : 'torso'; });
    const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
    const out = new Array(si.count);
    for (let i = 0; i < si.count; i++) { let best = 0, bw = -1; for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } } out[i] = bones[best]; }
    return out;
  };
  const template = SkeletonUtils.clone(vrm.scene);
  return { sex, vrm, scene: vrm.scene, template, boneNames, bodyName: body.name, skinName: skin.name, bodyRegions: regionOf(body), head, garmentCache: new Map() };
}

export function cloneBase(base) {
  const root = SkeletonUtils.clone(base.template);
  root.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; o.castShadow = true; } });
  return root;
}

export function findMesh(root, name) { let r = null; root.traverse((o) => { if (o.isSkinnedMesh && o.name === name) r = o; }); return r; }

// ---------- Garments ----------
const PATTERNS = { solid: 0, stripes: 1, plaid: 2, denim: 3, camo: 4, checker: 5, knit: 6, quilted: 7, leather: 8, chain: 9, plate: 10, embroidered: 11, patched: 12, fur: 13 };

export function garmentMaterial(color, color2, pattern, grime = 0, metal = false) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.38 : 0.85, metalness: metal ? 0.55 : 0 });
  const u = { c2: { value: new THREE.Color(color2 || color) }, pat: { value: PATTERNS[pattern] ?? 0 }, grime: { value: grime } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = 'attribute vec3 rest; varying vec3 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRest = rest;');
    sh.fragmentShader = 'uniform vec3 c2; uniform float pat; uniform float grime; varying vec3 vRest;\n float gh(vec3 p){return fract(sin(dot(p,vec3(12.9,78.2,37.7)))*43758.5);}\n' +
      sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec3 r = vRest; float p = 0.;
      if (pat > 0.5 && pat < 1.5) p = step(.5, fract(r.y * 16.));
      else if (pat < 2.5 && pat > 1.5) p = clamp(step(.7, fract(r.y * 9.)) + step(.7, fract((r.x + r.z) * 9.)), 0., 1.) * .8;
      else if (pat < 3.5 && pat > 2.5) p = step(.5, fract((r.x + r.y) * 50.)) * .25;
      else if (pat < 4.5 && pat > 3.5) p = step(.55, gh(floor(r * 14.)));
      else if (pat < 5.5 && pat > 4.5) p = mod(floor(r.x * 14.) + floor(r.y * 14.), 2.);
      else if (pat > 5.5 && pat < 6.5) p = step(.5, fract(r.y * 40.)) * .3;
      else if (pat > 6.5 && pat < 7.5) p = clamp(step(.85, fract((r.x + r.y) * 14.)) + step(.85, fract((r.x - r.y + r.z) * 14.)), 0., 1.);
      else if (pat > 7.5 && pat < 8.5) p = step(.6, gh(floor(r * 30.))) * .35 + step(.92, fract(r.y * 8.)) * .8;
      else if (pat > 8.5 && pat < 9.5) p = step(.5, fract(r.x * 60. + step(.5, fract(r.y * 60.)) * .5)) * .45;
      else if (pat > 9.5 && pat < 10.5) p = step(.9, fract(r.y * 7.)) * .9 + step(.93, fract((r.x + r.z) * 6.)) * .6;
      else if (pat > 10.5 && pat < 11.5) p = step(.88, fract(r.y * 10.)) + step(.96, fract((r.x + r.z) * 20.)) * .7;
      else if (pat > 11.5 && pat < 12.5) p = step(.7, gh(floor(r * 6.)));
      else if (pat > 12.5) p = step(.45, gh(floor(r * 45.))) * .5;
      diffuseColor.rgb = mix(diffuseColor.rgb, c2, p);
      if (grime > 0.) { float g = gh(floor(r * 22.)); diffuseColor.rgb *= 1. - grime * .45; if (g > 1. - grime * .25) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.25,.04,.03), .8); }`);
  };
  m.customProgramCacheKey = () => 'garment';
  return m;
}

function garmentGeometry(base, srcMesh, regions, thickness, torn) {
  const key = srcMesh.name + regions.join(',') + thickness + (torn ? 't' : '');
  if (base.garmentCache.has(key)) return base.garmentCache.get(key);
  const g = srcMesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, idx = g.index;
  const reg = base.bodyRegions; const set = new Set(regions);
  const P = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { P[i * 3] = pos.getX(i) + nor.getX(i) * thickness; P[i * 3 + 1] = pos.getY(i) + nor.getY(i) * thickness; P[i * 3 + 2] = pos.getZ(i) + nor.getZ(i) * thickness; }
  const ind = [];
  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2);
    const n = (set.has(reg[a]) ? 1 : 0) + (set.has(reg[b]) ? 1 : 0) + (set.has(reg[c]) ? 1 : 0);
    if (n >= 2 && !(torn && ((t * 2654435761) >>> 0) % 100 < 18)) ind.push(a, b, c);
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.BufferAttribute(P, 3));
  ng.setAttribute('normal', nor); ng.setAttribute('skinIndex', g.attributes.skinIndex); ng.setAttribute('skinWeight', g.attributes.skinWeight);
  ng.setAttribute('rest', pos);
  ng.setIndex(ind);
  base.garmentCache.set(key, ng);
  return ng;
}

export function addGarment(base, root, item, grime = 0) {
  const body = findMesh(root, base.bodyName);
  const c = item.clothing || item.armor;
  const geo = garmentGeometry(base, body, c.regions, c.thickness ?? 0.01, grime > 0);
  const mat = garmentMaterial(item.color, c.color2 || item.color2, c.pattern, grime, !!c.metal);
  const m = new THREE.SkinnedMesh(geo, mat); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
  m.bind(body.skeleton, body.bindMatrix); body.parent.add(m);
  return m;
}

// ---------- Hair (short shell on scalp) ----------
export function addHair(base, root, color, long) {
  const skin = findMesh(root, base.skinName);
  const key = 'hair' + long;
  let geo = base.garmentCache.get(key);
  if (!geo) {
    const g = skin.geometry, pos = g.attributes.position, nor = g.attributes.normal, idx = g.index, bb = base.head.box;
    const hgt = bb.max.y - bb.min.y, zc = (bb.max.z + bb.min.z) / 2;
    const ok = (i) => { const y = pos.getY(i), z = pos.getZ(i); return y > bb.max.y - hgt * 0.24 || (z < zc + 0.01 && y > bb.min.y + hgt * (long ? 0.2 : 0.42)); };
    const P = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const t = 0.012 + (pos.getY(i) > bb.max.y - hgt * 0.2 ? 0.01 : 0); P[i * 3] = pos.getX(i) + nor.getX(i) * t; P[i * 3 + 1] = pos.getY(i) + nor.getY(i) * t; P[i * 3 + 2] = pos.getZ(i) + nor.getZ(i) * t; }
    const ind = []; for (let t = 0; t < idx.count; t += 3) { const a = idx.getX(t), b = idx.getX(t + 1), c = idx.getX(t + 2); if (ok(a) && ok(b) && ok(c)) ind.push(a, b, c); }
    geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', nor);
    geo.setAttribute('skinIndex', g.attributes.skinIndex); geo.setAttribute('skinWeight', g.attributes.skinWeight); geo.setAttribute('rest', pos); geo.setIndex(ind);
    base.garmentCache.set(key, geo);
  }
  const m = new THREE.SkinnedMesh(geo, garmentMaterial(color, color, 'knit')); m.frustumCulled = false; m.castShadow = true;
  m.bind(skin.skeleton, skin.bindMatrix); skin.parent.add(m);
  return m;
}

// ---------- Hats / gear (rigid, parented to bones) ----------
export function makeHat(base, item) {
  const h = item.hat || {}; const r = base.head.radius * 1.12; const c1 = item.color, c2 = h.color2 || item.color;
  const g = new THREE.Group(); const M = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
  const dome = (k = 1, col = c1) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), M(col)); m.scale.y = k; return m; };
  switch (h.shape) {
    case 'cap': { g.add(dome(0.75)); const b = new THREE.Mesh(new THREE.BoxGeometry(r * 1.3, 0.015, r * 0.9), M(c2)); b.position.set(0, 0.005, r * 0.95); g.add(b); break; }
    case 'beanie': { const d = dome(1.05); g.add(d); const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.02, r * 1.02, r * 0.35, 10), M(c2)); band.position.y = r * 0.1; g.add(band); break; }
    case 'helmet': { g.add(dome(0.9)); const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.15, r * 1.15, 0.02, 12), M(c2)); g.add(rim); break; }
    case 'cowboy': { const c = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.75, r * 0.95, r * 1.0, 10), M(c1)); c.position.y = r * 0.45; g.add(c);
      const br = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.9, r * 1.9, 0.02, 14), M(c1)); g.add(br); const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.96, r * 0.96, r * 0.15, 10), M(c2)); band.position.y = r * 0.1; g.add(band); break; }
    default: { const hood = new THREE.Mesh(new THREE.SphereGeometry(r * 1.15, 10, 8, Math.PI * 0.15, Math.PI * 1.7), M(c1)); hood.rotation.y = Math.PI; hood.position.y = -r * 0.3; g.add(hood); }
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.position.set(base.head.center.x, base.head.top - r * 0.55, base.head.center.z - 0.005);
  return g;
}

const GEAR = {
  bat: [0.06, 0.06, 0.85, '#a07a48'], pipe: [0.05, 0.05, 0.8, '#7a7e84'], knife: [0.03, 0.02, 0.3, '#c8ccd0'], axe: [0.05, 0.05, 0.75, '#6a4a32'],
  crowbar: [0.04, 0.04, 0.7, '#3a3a44'], pan: [0.04, 0.04, 0.45, '#222'], flashlight: [0.06, 0.06, 0.25, '#333'],
};
export function makeWeapon(item) {
  const [w, h, d, col] = GEAR[item.icon] || [0.05, 0.05, 0.6, item.color || '#777'];
  const g = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: item.color || col, roughness: 0.6, metalness: 0.2 }));
  m.position.z = d / 2 - 0.05; g.add(m);
  if (item.icon === 'axe') { const hd = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.12), new THREE.MeshStandardMaterial({ color: '#9aa0a8', metalness: 0.6, roughness: 0.3 })); hd.position.set(0, 0.07, d - 0.1); g.add(hd); }
  if (item.icon === 'pan') { const hd = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.04, 10), m.material); hd.rotation.x = Math.PI / 2; hd.position.set(0, 0, d); g.add(hd); }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.position.set(0, -0.02, 0.0);
  return g;
}
export function makeBag(item) {
  const cap = item.bag?.capacity || 8; const s = 0.22 + cap * 0.012;
  const g = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(s * 1.2, s * 1.5, s * 0.7), new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.9 }));
  m.position.set(0, 0.02, -0.16 - s * 0.3); m.castShadow = true; g.add(m); return g;
}
