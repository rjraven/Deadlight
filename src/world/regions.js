// Outer regions around Wickhollow (see notes/regions.md).
// buildRegions(A, data) adds ground, roads, landmarks, scatter, lights and colliders for the five
// grinding regions of data/regions.json into the village Area. All geometry/textures are made by code.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { T, flowTex } from '../core/tex.js';
import { std, emissive, box, boxGeo, mesh, mergeStatic } from './build.js';
import { buildMedievalProp } from './village.js';

export const WORLD = 218; // playable half-extent in metres (outer wall of colliders)
const EXT = 320;          // ground half-extent (beyond anything the camera can see)
const CELL = 24;          // instanced props are split into cells of this size so frustum culling works

// Ground look per region id (the "color" in regions.json is the UI colour, not the ground colour).
const PAL = {
  ashen: { base: '#4d4844', blobs: ['#2c2927', '#35302c', '#6c6660', '#59524b', '#3d352d'], cliff: '#5c5650', tuft: '#3a342c' },
  mire: { base: '#4a5238', blobs: ['#2b2a1f', '#46522f', '#2f3826', '#524b35', '#394939'], cliff: '#4c4e42', tuft: '#56603a' },
  deepwood: { base: '#303d32', blobs: ['#1e2822', '#34412d', '#3b3125', '#223020', '#2e3a34'], cliff: '#464c4a', tuft: '#2f4a30' },
  cathedral: { base: '#78736e', blobs: ['#5d5955', '#8f8a84', '#67635f', '#4b4845', '#857d71'], cliff: '#6c6862', tuft: '#6a6652' },
  quarry: { base: '#aaa493', blobs: ['#c3bdab', '#908a79', '#b6ae99', '#d1cbb9', '#9b9585'], cliff: '#cac4b2', tuft: '#8a866a' },
};
const DEF_PAL = { base: '#55584c', blobs: ['#44483c', '#666a5a'], cliff: '#5a5a56', tuft: '#4a5038' };

// ---------- small helpers ----------
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const V3 = THREE.Vector3;
const _p = new V3(), _s = new V3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _c = new THREE.Color();
const M4 = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new THREE.Matrix4().compose(new V3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new V3(sx, sy, sz));
// geometry -> non-indexed, baked transform, flat vertex colour (so one material + one draw can hold a whole prop)
function tint(geo, color, mat) {
  const g = geo.index ? geo.toNonIndexed() : geo; if (mat) g.applyMatrix4(mat);
  g.deleteAttribute('uv'); _c.set(color);
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.clearGroups(); return g;
}
const join = (list) => mergeGeometries(list, false);
function inPoly(pts, x, z) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function inArea(a, x, z) { return a.type === 'circle' ? Math.hypot(x - a.x, z - a.z) < a.r : inPoly(a.pts, x, z); }
function smooth(pts, step = 2.5) {
  const c = new THREE.CatmullRomCurve3(pts.map(([x, z]) => new V3(x, 0, z)), false, 'centripetal');
  return c.getSpacedPoints(Math.max(2, Math.round(c.getLength() / step))).map((p) => [p.x, p.z]);
}
function stripGeo(pts, width, y, tile = 2, swap = false) {
  const pos = [], uv = [], idx = []; let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i]; const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const nx = -dz * width / 2, nz = dx * width / 2;
    if (i > 0) acc += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
    pos.push(x + nx, y, z + nz, x - nx, y, z - nz);
    if (swap) uv.push(acc / tile, 0, acc / tile, width / tile); else uv.push(0, acc / tile, width / tile, acc / tile);
    if (i > 0) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
function rbox(parent, w, h, d, mat, x, y, z, rx = 0, ry = 0, rz = 0, tile = 2) { // centre-based, rotated box
  const m = mesh(boxGeo(w, h, d, tile), mat, x, y, z); m.rotation.set(rx, ry, rz); parent.add(m); return m;
}

// Screen-door cut-out around the camera target for tall props (instanced forests, ruins) so the player stays visible.
const OCC = { uOT: { value: new V3(0, -99, 0) }, uOD: { value: new V3(0, 1, 0) } };
function occl(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uOT = OCC.uOT; sh.uniforms.uOD = OCC.uOD;
    sh.vertexShader = 'varying vec3 vOW;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 ow = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        ow = instanceMatrix * ow;
      #endif
        vOW = (modelMatrix * ow).xyz; }`);
    sh.fragmentShader = 'varying vec3 vOW; uniform vec3 uOT, uOD;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      { vec3 rel = vOW - uOT; float al = dot(rel, uOD); float pd = length(rel - uOD * al);
        if (al > 0.5 && pd < 2.5) { float f = mix(1.0, max(0.12, smoothstep(0.9, 2.5, pd)), smoothstep(0.5, 1.8, al));
          ivec2 bp = ivec2(mod(floor(gl_FragCoord.xy), 4.0));
          float bm[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
          if ((bm[bp.x + bp.y * 4] + 0.5) / 16.0 >= f) discard; } }`);
  };
  mat.customProgramCacheKey = () => 'occl'; return mat;
}

// Instanced props, bucketed per kind and per world cell.
class Batch {
  constructor(root) { this.root = root; this.kinds = {}; }
  kind(name, geo, mat, cast = true) { this.kinds[name] = { geo, mat, cast, cells: new Map() }; }
  put(name, x, y, z, s = 1, ry = 0, col = null, sy = s, rx = 0, rz = 0, sz = s) {
    const k = this.kinds[name], key = Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
    let c = k.cells.get(key); if (!c) k.cells.set(key, (c = { m: [], c: [] }));
    _e.set(rx, ry, rz); _q.setFromEuler(_e); _m.compose(_p.set(x, y, z), _q, _s.set(s, sy, sz));
    for (let i = 0; i < 16; i++) c.m.push(_m.elements[i]);
    if (col) _c.set(col); else _c.setRGB(1, 1, 1); c.c.push(_c.r, _c.g, _c.b);
  }
  build() {
    let meshes = 0, inst = 0, tris = 0;
    for (const k of Object.values(this.kinds)) for (const c of k.cells.values()) {
      const n = c.m.length / 16, im = new THREE.InstancedMesh(k.geo, k.mat, n);
      im.instanceMatrix.array.set(c.m); im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(c.c), 3);
      im.castShadow = k.cast; im.receiveShadow = !k.mat.transparent; im.computeBoundingSphere(); if (k.mat.transparent) im.renderOrder = 3;
      this.root.add(im); meshes++; inst += n; tris += n * k.geo.attributes.position.count / 3;
    }
    return { meshes, inst, tris: Math.round(tris) };
  }
}

function makeKinds(B) {
  const r = rng(77), R = (a, b) => a + r() * (b - a);
  const VM = std({ vertexColors: true, flatShading: true, roughness: 0.93 });
  const VMT = occl(std({ vertexColors: true, flatShading: true, roughness: 0.93 }));
  const W = '#ffffff';
  const pine = (c1, c2, c3) => join([
    tint(new THREE.CylinderGeometry(0.12, 0.22, 1.8, 5), '#3a2a22', M4(0, 0.9, 0)),
    tint(new THREE.ConeGeometry(1.9, 2.3, 7), c1, M4(0, 2.0, 0)), tint(new THREE.ConeGeometry(1.5, 2.1, 7), c2, M4(0, 3.2, 0)), tint(new THREE.ConeGeometry(1.0, 1.8, 7), c3, M4(0, 4.3, 0))]);
  B.kind('pine', pine('#1f3326', '#26402c', '#1f3326'), VMT);
  B.kind('pineDark', pine('#16261d', '#1c3024', '#132019'), VMT);
  B.kind('tree', join([tint(new THREE.CylinderGeometry(0.16, 0.24, 2.4, 6), '#3e2c22', M4(0, 1.2, 0)),
    tint(new THREE.IcosahedronGeometry(1.5, 0), '#2d4628', M4(0, 3.0, 0)), tint(new THREE.IcosahedronGeometry(1.1, 0), '#3a5530', M4(0.7, 3.6, 0.3)),
    tint(new THREE.IcosahedronGeometry(1.0, 0), '#2d4628', M4(-0.6, 3.8, -0.3)), tint(new THREE.IcosahedronGeometry(0.8, 0), '#3a5530', M4(0.1, 4.5, 0))]), VMT);
  const dead = [tint(new THREE.CylinderGeometry(0.07, 0.24, 4.2, 5), W, M4(0, 2.1, 0, 0, 0, 0.05))];
  for (const [y, a, ry, l] of [[2.2, 0.9, 0, 1.9], [2.9, -1.0, 1.2, 1.6], [3.4, 0.7, 2.6, 1.3], [3.8, -0.6, 4.1, 1.0], [1.6, -1.2, 3.3, 1.1]])
    dead.push(tint(new THREE.CylinderGeometry(0.025, 0.075, l, 4), W, new THREE.Matrix4().makeRotationY(ry).multiply(M4(Math.sin(a) * l * -0.5, y + Math.cos(a) * l * 0.5, 0, 0, 0, a))));
  B.kind('dead', join(dead), VMT);
  B.kind('stump', join([tint(new THREE.CylinderGeometry(0.3, 0.4, 0.55, 6), W, M4(0, 0.27, 0)), tint(new THREE.CylinderGeometry(0.05, 0.1, 0.5, 4), W, M4(0.2, 0.6, 0.05, 0, 0, -0.3))]), VM);
  B.kind('rock', tint(new THREE.DodecahedronGeometry(1, 0), W, M4(0, 0.3, 0, 0.3, 0.5, 0, 1, 0.7, 0.9)), VM);
  const cg = new THREE.IcosahedronGeometry(1, 1), cp = cg.attributes.position;
  for (let i = 0; i < cp.count; i++) { const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i); const h = Math.sin(x * 12.9 + y * 78.2 + z * 37.7) * 43758.5; const k = 0.8 + (h - Math.floor(h)) * 0.4; cp.setXYZ(i, x * k, y * k * 1.15, z * k); }
  cg.computeVertexNormals(); B.kind('cliff', tint(cg, W), VMT);
  B.kind('log', join([tint(new THREE.CylinderGeometry(0.32, 0.4, 5, 7), W, M4(0, 0.34, 0, 0, 0, Math.PI / 2)), tint(new THREE.CylinderGeometry(0.06, 0.1, 0.9, 4), W, M4(0.8, 0.8, 0.1, 0.3, 0, 0.2))]), VM);
  B.kind('menhir', tint(new THREE.CylinderGeometry(0.42, 0.68, 3.4, 5), W, M4(0, 1.7, 0, 0, 0, 0, 1, 1, 0.6)), VMT);
  const reeds = []; for (let i = 0; i < 7; i++) { const x = R(-0.4, 0.4), z = R(-0.4, 0.4), h = R(0.8, 1.5), a = R(-0.15, 0.15);
    reeds.push(tint(new THREE.ConeGeometry(0.035, h, 3), i % 2 ? '#5b6a3a' : '#6e7444', M4(x, h / 2, z, a, 0, a))); if (i % 3 === 0) reeds.push(tint(new THREE.CylinderGeometry(0.045, 0.045, 0.22, 4), '#4a3424', M4(x, h * 0.92, z))); }
  B.kind('reeds', join(reeds), VM, false);
  const tuft = []; for (let i = 0; i < 6; i++) { const a = i * 1.05, t = 0.35 + (i % 3) * 0.12; tuft.push(tint(new THREE.ConeGeometry(0.05, 0.5, 3), W, M4(Math.cos(a) * 0.12, 0.22, Math.sin(a) * 0.12, Math.sin(a) * t, 0, -Math.cos(a) * t))); }
  B.kind('tuft', join(tuft), VM, false);
  const fern = []; for (let i = 0; i < 6; i++) { const a = i * 1.05 + 0.3; fern.push(tint(new THREE.ConeGeometry(0.11, 0.8, 3), W, new THREE.Matrix4().makeRotationY(a).multiply(M4(0.3, 0.2, 0, 0, 0, -1.15, 1, 1, 0.35)))); }
  B.kind('fern', join(fern), VM, false);
  B.kind('bush', tint(new THREE.IcosahedronGeometry(0.65, 0), W, M4(0, 0.4, 0, 0, 0, 0, 1, 0.8, 1)), VM);
  B.kind('grave1', tint(new THREE.BoxGeometry(0.55, 0.85, 0.15), W, M4(0, 0.42, 0)), VM);
  B.kind('grave2', join([tint(new THREE.BoxGeometry(0.15, 1.1, 0.15), W, M4(0, 0.55, 0)), tint(new THREE.BoxGeometry(0.62, 0.15, 0.15), W, M4(0, 0.78, 0)), tint(new THREE.BoxGeometry(0.5, 0.14, 0.4), W, M4(0, 0.07, 0))]), VM);
  B.kind('grave3', join([tint(new THREE.CylinderGeometry(0.08, 0.24, 1.4, 4), W, M4(0, 0.9, 0, 0, Math.PI / 4, 0)), tint(new THREE.BoxGeometry(0.55, 0.22, 0.55), W, M4(0, 0.11, 0))]), VM);
  B.kind('grave4', join([tint(new THREE.BoxGeometry(0.55, 0.4, 0.15), W, M4(0, 0.2, 0, 0, 0, 0.08)), tint(new THREE.BoxGeometry(0.5, 0.14, 0.4), W, M4(0.15, 0.07, 0.4, 0, 0.5, 0))]), VM);
  const bones = []; for (let i = 0; i < 12; i++) { const a = R(0, 6.28), d = R(0, 0.75), l = R(0.3, 0.7);
    bones.push(tint(new THREE.CylinderGeometry(0.04, 0.04, l, 3), i % 4 ? '#d8d2c0' : '#b8b09a', M4(Math.cos(a) * d, 0.08 + (0.8 - d) * 0.45 * r(), Math.sin(a) * d, R(1, 2), R(0, 3), R(-0.5, 0.5)))); }
  for (let i = 0; i < 4; i++) { const a = R(0, 6.28), d = R(0, 0.5); bones.push(tint(new THREE.SphereGeometry(0.12, 4, 3), '#e0dac8', M4(Math.cos(a) * d, 0.16 + (0.6 - d) * 0.5, Math.sin(a) * d))); }
  bones.push(tint(new THREE.SphereGeometry(0.75, 6, 2, 0, 6.3, 0, 1.5), '#a8a28e', M4(0, -0.05, 0, 0, 0, 0, 1, 0.5, 1)));
  B.kind('bones', join(bones), VM);
  B.kind('block', tint(new THREE.BoxGeometry(1.2, 0.7, 0.8), W, M4(0, 0.35, 0)), VM);
  B.kind('stubble', tint(new THREE.BoxGeometry(2.6, 0.14, 0.18), W, M4(0, 0.07, 0)), VM, false);
  B.kind('fence', join([tint(new THREE.BoxGeometry(0.12, 1.0, 0.12), W, M4(-0.8, 0.5, 0)), tint(new THREE.BoxGeometry(0.12, 1.0, 0.12), W, M4(0.8, 0.5, 0)),
    tint(new THREE.BoxGeometry(1.6, 0.08, 0.06), W, M4(0, 0.45, 0)), tint(new THREE.BoxGeometry(1.6, 0.08, 0.06), W, M4(0, 0.85, 0, 0, 0, 0.03))]), VM);
  B.kind('post', tint(new THREE.BoxGeometry(0.12, 0.7, 0.12), W, M4(0, 0.33, 0, 0.1, 0, 0.12)), VM);
  B.kind('pile', tint(new THREE.CylinderGeometry(0.07, 0.09, 1.2, 5), W, M4(0, 0.3, 0)), VM);
  B.kind('lily', tint(new THREE.CylinderGeometry(0.3, 0.3, 0.02, 7), '#4a6a3a', M4(0, 0.05, 0)), VM, false);
  B.kind('column', join([tint(new THREE.CylinderGeometry(0.52, 0.6, 6, 8), W, M4(0, 3.4, 0)), tint(new THREE.BoxGeometry(1.5, 0.4, 1.5), W, M4(0, 0.2, 0)), tint(new THREE.BoxGeometry(1.4, 0.4, 1.4), W, M4(0, 6.6, 0))]), VMT);
  B.kind('colStub', join([tint(new THREE.CylinderGeometry(0.56, 0.6, 1.7, 8), W, M4(0, 1.25, 0)), tint(new THREE.BoxGeometry(1.5, 0.4, 1.5), W, M4(0, 0.2, 0)), tint(new THREE.DodecahedronGeometry(0.45, 0), W, M4(0.1, 2.1, 0.05))]), VM);
  B.kind('colFallen', join([tint(new THREE.CylinderGeometry(0.52, 0.56, 2.2, 8), W, M4(-1.3, 0.54, 0, 0, 0, Math.PI / 2)), tint(new THREE.CylinderGeometry(0.52, 0.52, 1.8, 8), W, M4(1.1, 0.52, 0.25, 0, 0.15, Math.PI / 2))]), VM);
  const statue = (lying) => { const parts = [tint(new THREE.BoxGeometry(0.55, 1.5, 0.42), W, M4(0, 0.75, 0)), tint(new THREE.SphereGeometry(0.22, 7, 5), W, M4(0, 1.72, 0)), tint(new THREE.BoxGeometry(0.2, 0.9, 0.2), W, M4(0.36, 0.95, 0.1, -0.5, 0, 0)), tint(new THREE.BoxGeometry(0.8, 0.5, 0.5), W, M4(0, 0.25, 0))];
    const g = join(parts); if (lying) g.applyMatrix4(M4(0, 0.3, 0, Math.PI / 2 - 0.08, 0, 0)); else g.applyMatrix4(M4(0, 0.9, 0)); return g; };
  B.kind('statue', join([statue(false), tint(new THREE.BoxGeometry(1.15, 0.9, 1.15), W, M4(0, 0.45, 0))]), VMT);
  B.kind('statueFallen', join([statue(true), tint(new THREE.BoxGeometry(1.15, 0.9, 1.15), W, M4(1.6, 0.45, -0.6))]), VM);
  const rub = []; for (let i = 0; i < 6; i++) rub.push(tint(i % 2 ? new THREE.BoxGeometry(0.5, 0.35, 0.4) : new THREE.DodecahedronGeometry(0.3, 0), W, M4(R(-0.7, 0.7), R(0.08, 0.2), R(-0.7, 0.7), R(0, 1), R(0, 3), R(0, 1))));
  B.kind('rubble', join(rub), VM, false);
  B.kind('ash', tint(new THREE.IcosahedronGeometry(1, 1), W, M4(0, 0, 0, 0, 0, 0, 1, 0.2, 1)), VM, false);
  B.kind('ember', new THREE.BoxGeometry(0.3, 0.1, 0.3), emissive('#ff6a20', 3.2), false);
  B.kind('wisp', new THREE.SphereGeometry(0.11, 6, 5), emissive('#8affb0', 3), false);
  B.kind('mush', join([new THREE.SphereGeometry(0.13, 6, 3, 0, 6.3, 0, 1.6).translate(0, 0.14, 0), new THREE.CylinderGeometry(0.03, 0.04, 0.16, 4).translate(0, 0.08, 0),
    new THREE.SphereGeometry(0.08, 5, 3, 0, 6.3, 0, 1.6).translate(0.2, 0.09, 0.1)]), std({ color: '#1a3a34', emissive: new THREE.Color('#3ad8b0'), emissiveIntensity: 0.9 }), false);
  B.kind('candle', new THREE.BoxGeometry(0.07, 0.22, 0.07), emissive('#ffc070', 2.6), false);
  // ground fog patch: soft round sprite lying flat
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g2 = cv.getContext('2d'); const gr = g2.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g2.fillStyle = gr; g2.fillRect(0, 0, 64, 64);
  const ft = new THREE.CanvasTexture(cv);
  B.kind('fog', new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: ft, transparent: true, opacity: 0.2, depthWrite: false, color: '#9ab0b8' }), false);
}

// ---------- ground: one big quad whose colour comes from a painted region map ----------
function detailTex() {
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'), im = g.createImageData(N, N), r = rng(5);
  const lat = (n) => { const a = new Float32Array(n * n); for (let i = 0; i < a.length; i++) a[i] = r(); return a; };
  const l8 = lat(8), l32 = lat(32), l128 = lat(128);
  const samp = (a, n, u, v) => { const x = u * n, y = v * n, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const at = (i, j) => a[((j % n + n) % n) * n + ((i % n + n) % n)]; return (at(x0, y0) * (1 - sx) + at(x0 + 1, y0) * sx) * (1 - sy) + (at(x0, y0 + 1) * (1 - sx) + at(x0 + 1, y0 + 1) * sx) * sy; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N, v = y / N, i = (y * N + x) * 4;
    const a = samp(l8, 8, u, v) * 0.6 + samp(l32, 32, u, v) * 0.4, b = samp(l32, 32, u + 0.3, v + 0.7) * 0.5 + samp(l128, 128, u, v) * 0.5;
    im.data[i] = Math.round(a * 4) / 4 * 255; im.data[i + 1] = (b > 0.62 ? 1 : b < 0.36 ? 0 : 0.5) * 255; im.data[i + 2] = 0; im.data[i + 3] = 255; }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; return t;
}
function gravelTex() { // neutral painterly path texture (tinted per region)
  const N = 64, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'), r = rng(31);
  g.fillStyle = '#b4b4b4'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 260; i++) { const v = 150 + Math.floor(r() * 90), w = 2 + Math.floor(r() * 5), h = 1 + Math.floor(r() * 3), x = Math.floor(r() * N), y = Math.floor(r() * N); g.fillStyle = `rgb(${v},${v},${v})`;
    for (const ox of [0, -N]) for (const oy of [0, -N]) g.fillRect(x + ox, y + oy, w, h); }
  for (let i = 0; i < 70; i++) { g.fillStyle = r() < 0.5 ? '#8c8c8c' : '#e6e6e6'; g.fillRect(Math.floor(r() * N), Math.floor(r() * N), 2, 1); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function slabTex() { // big worn flagstones / cut stone courses (tinted per use)
  const N = 64, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'), r = rng(57);
  for (let j = 0; j < 4; j++) for (let i = -1; i < 4; i++) { const v = 176 + Math.floor(r() * 40); g.fillStyle = `rgb(${v},${v},${v})`; const x = i * 16 + (j % 2) * 8; g.fillRect(x, j * 16, 16, 16); g.fillStyle = 'rgba(70,70,70,0.55)'; g.fillRect(x, j * 16, 16, 1); g.fillRect(x, j * 16, 1, 16); }
  for (let i = 0; i < 60; i++) { g.fillStyle = r() < 0.5 ? 'rgba(120,120,120,0.5)' : 'rgba(235,235,235,0.5)'; g.fillRect(Math.floor(r() * N), Math.floor(r() * N), 1 + Math.floor(r() * 3), 1); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function murkTex() { // still bog water: dark green-teal with faint streaks
  const N = 32, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'), r = rng(83);
  g.fillStyle = '#2f4a40'; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 300; i++) { g.fillStyle = r() < 0.5 ? 'rgba(36,58,52,0.6)' : 'rgba(52,76,62,0.6)'; g.fillRect(Math.floor(r() * N), Math.floor(r() * N), 1, 1); }
  for (let i = 0; i < 9; i++) { g.fillStyle = 'rgba(96,128,104,0.5)'; g.fillRect(Math.floor(r() * N), Math.floor(r() * N), 3 + Math.floor(r() * 4), 1); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function groundPatch(mat, map, det) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRMap = { value: map }; sh.uniforms.uRDet = { value: det };
    sh.vertexShader = 'varying vec3 vRW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vRW; uniform sampler2D uRMap, uRDet;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { vec4 rc = texture2D(uRMap, (vRW.xz + ${EXT.toFixed(1)}) / ${(2 * EXT).toFixed(1)}); float d1 = texture2D(uRDet, vRW.xz / 11.0).r, d2 = texture2D(uRDet, vRW.zx / 3.1 + 0.37).g;
        diffuseColor.rgb = mix(diffuseColor.rgb, rc.rgb * (0.7 + 0.42 * d1 + 0.2 * d2), rc.a); }`);
  };
  mat.customProgramCacheKey = () => 'rground'; mat.needsUpdate = true;
}

// ---------- the builder ----------
export function buildRegions(A, data) {
  const regions = Array.isArray(data) ? data : data?.regions || [], byId = Object.fromEntries(regions.map((r) => [r.id, r]));
  const R = new THREE.Group(); R.name = 'regions'; A.group.add(R);   // everything new (kept out of the painted-village tree)
  const S = new THREE.Group(); R.add(S);                              // static boxes etc. (merged at the end)
  const B = new Batch(R); makeKinds(B);
  const AR = Object.create(A); AR.placeholder = S;                    // lets village prop builders drop their meshes here
  const rnd = rng(20261207), RR = (a, b) => a + rnd() * (b - a), pick = (a) => a[Math.floor(rnd() * a.length)];
  const regionAt = (x, z) => regions.find((r) => inArea(r.area, x, z));
  const pal = (id) => PAL[id] || DEF_PAL;

  // the village's own border walls go; the world wall is further out
  for (let i = A.colliders.length - 1; i >= 0; i--) { const c = A.colliders[i]; if (c.t === 'b' && (c.x1 - c.x0 > 150 || c.z1 - c.z0 > 150)) A.colliders.splice(i, 1); }
  const Wd = WORLD; A.boxCol(-EXT, -Wd, -EXT, EXT); A.boxCol(Wd, EXT, -EXT, EXT); A.boxCol(-EXT, EXT, -EXT, -Wd); A.boxCol(-EXT, EXT, Wd, EXT);
  A.bounds = { x0: -Wd, x1: Wd, z0: -Wd, z1: Wd };

  // ---- layout ----
  const ROADS = [
    // ashen
    { k: 'dirt', w: 4.5, p: [[60, -4], [72, -5], [86, -5]] }, { k: 'ash', w: 4, p: [[86, -5], [108, -3], [140, 6], [168, 2], [200, 12]] },
    { k: 'ash', w: 3, p: [[140, 6], [146, -28], [156, -60], [160, -92]] }, { k: 'ash', w: 3, p: [[140, 6], [134, 40], [142, 74], [160, 100]] },
    // quarry
    { k: 'pale', w: 3.4, p: [[160, -92], [160, -118], [158, -150]] }, { k: 'pale', w: 3, p: [[158, -150], [160, -175], [162, -200]] }, { k: 'pale', w: 3, p: [[158, -150], [180, -138], [208, -144]] },
    { k: 'pale', w: 3, p: [[96, -150], [128, -150], [158, -150]] },
    // deepwood
    { k: 'dirt', w: 3, p: [[9, -29], [9, -42], [7, -58], [4, -72], [4, -86]] }, { k: 'needle', w: 3, p: [[4, -86], [0, -108], [-8, -128], [-10, -141]] },
    { k: 'needle', w: 2.6, p: [[-17, -155], [-40, -158], [-80, -150], [-120, -168], [-165, -178], [-196, -196]] }, { k: 'needle', w: 2.6, p: [[-8, -128], [30, -140], [62, -152], [96, -150]] },
    { k: 'needle', w: 2.4, p: [[-80, -150], [-90, -120], [-104, -104], [-128, -96], [-150, -70]] }, { k: 'needle', w: 2.2, p: [[-80, -150], [-74, -168], [-70, -181]] },
    // cathedral
    { k: 'dirt', w: 4.5, p: [[-60, 4], [-74, 5], [-88, 5]] }, { k: 'flag', w: 4.5, p: [[-88, 5], [-110, 1], [-128, -4], [-141, -6]] },
    { k: 'cinder', w: 2.6, p: [[-110, 1], [-118, 30], [-140, 54], [-170, 70], [-196, 98]] }, { k: 'cinder', w: 2.6, p: [[-128, -4], [-132, -36], [-150, -70], [-176, -96], [-200, -114]] },
    // mire
    { k: 'dirt', w: 3, p: [[12, 22], [11, 34], [7, 48], [3, 62], [0, 76], [0, 88]] }, { k: 'mud', w: 3, p: [[0, 88], [-2, 104], [-12, 124], [-40, 146], [-84, 160], [-130, 166], [-180, 172]] },
    { k: 'mud', w: 2.8, p: [[-2, 104], [20, 122], [52, 140], [96, 156], [140, 162], [188, 170]] }, { k: 'mud', w: 2.4, p: [[-40, 146], [-36, 180], [-10, 198]] }, { k: 'mud', w: 2.4, p: [[96, 156], [104, 188]] },
  ];
  for (const r of ROADS) r.s = smooth(r.p);
  // distance-to-road grid (1 m cells) so scatter stays off the paths
  const GN = 2 * (Wd + 30), rd = new Float32Array(GN * GN).fill(99);
  for (const r of ROADS) for (let i = 0; i < r.s.length - 1; i++) { const [x0, z0] = r.s[i], [x1, z1] = r.s[i + 1], L = Math.hypot(x1 - x0, z1 - z0);
    for (let t = 0; t <= L; t += 0.5) { const x = x0 + (x1 - x0) * t / L, z = z0 + (z1 - z0) * t / L;
      for (let j = Math.floor(z - 9); j <= z + 9; j++) for (let k = Math.floor(x - 9); k <= x + 9; k++) { const gi = (j + GN / 2) * GN + k + GN / 2; if (gi < 0 || gi >= rd.length) continue; const d = Math.hypot(k + 0.5 - x, j + 0.5 - z) - r.w / 2; if (d < rd[gi]) rd[gi] = d; } } }
  const roadDist = (x, z) => { const k = Math.floor(x) + GN / 2, j = Math.floor(z) + GN / 2; return k < 0 || j < 0 || k >= GN || j >= GN ? 99 : rd[j * GN + k]; };
  const solids = [], keep = [];  // circles that scatter must avoid: structures / camps + anchors
  for (const r of regions) { for (const c of r.camps || []) keep.push({ x: c.x, z: c.z, r: c.r * 0.6 }); for (const l of Object.values(r.anchors || {})) for (const [x, z] of l) keep.push({ x, z, r: 3.2 }); if (r.boss) keep.push({ x: r.boss.x, z: r.boss.z, r: 9 });
    for (const l of r.landmarks || []) keep.push({ x: l.x, z: l.z, r: 3.5 }); if (r.npc) keep.push({ x: r.npc[0], z: r.npc[1], r: 3.5 }); }
  const solid = (x, z, r) => solids.push({ x, z, r });
  const solidBox = (x0, z0, x1, z1, pad = 1) => { const st = Math.max(2, Math.min(4, x1 - x0, z1 - z0)), nx = Math.max(1, Math.ceil((x1 - x0) / st)), nz = Math.max(1, Math.ceil((z1 - z0) / st)); for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) solid(x0 + (x1 - x0) * i / nx, z0 + (z1 - z0) * j / nz, st * 0.75 + pad); };
  const free = (x, z, pad = 0, soft = false) => {
    if (Math.abs(x) > Wd - 1 || Math.abs(z) > Wd - 1 || roadDist(x, z) < pad) return false;
    for (const s of solids) if (Math.hypot(x - s.x, z - s.z) < s.r + pad) return false;
    if (!soft) for (const s of keep) if (Math.hypot(x - s.x, z - s.z) < s.r + pad) return false;
    return true;
  };
  // n tries inside a region polygon (or a custom test)
  const scatter = (id, n, pad, soft, fn) => {
    const reg = byId[id]; if (!reg) return; const a = reg.area, pts = a.type === 'circle' ? [[a.x - a.r, a.z - a.r], [a.x + a.r, a.z + a.r]] : a.pts;
    const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), z0 = Math.min(...pts.map((p) => p[1])), z1 = Math.max(...pts.map((p) => p[1]));
    for (let i = 0; i < n; i++) { const x = RR(x0, x1), z = RR(z0, z1); if (inArea(a, x, z) && free(x, z, pad, soft)) fn(x, z); }
  };
  const grey = (base, v = 0.12) => _c.set(base).multiplyScalar(1 - v + rnd() * 2 * v).getHex();

  // ---- fixed landmarks (positions are shared with regions.json camps/anchors; keep them in step) ----
  const PITS = [[[126, -188, 15], [138, -182, 11]], [[192, -182, 14], [184, -170, 9]], [[122, -118, 11], [132, -122, 8]], [[196, -118, 11]]];
  const CRYPT = { x0: -183, x1: -179, z0: -27, z1: -21 };
  const FIELDS = [[94, 8, 126, 24], [150, -26, 184, -8], [100, 52, 124, 74], [178, 62, 208, 88], [100, -72, 132, -50], [184, 20, 210, 36], [168, -84, 206, -62]];
  const pitOutline = (circles, n = 44) => { const [cx, cz] = circles[0], out = [];
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a); let far = 0;
      for (const [x, z, r] of circles) { const ox = cx - x, oz = cz - z, b = ox * dx + oz * dz, c = ox * ox + oz * oz - r * r, D = b * b - c; if (D > 0) far = Math.max(far, -b + Math.sqrt(D)); }
      out.push([dx * far, dz * far]); }
    return { cx, cz, out }; };
  const pits = PITS.map((c) => ({ circles: c, ...pitOutline(c) }));

  // ---- pools (mire) ----
  const pools = [];
  if (byId.mire) {
    const mk = (x, z, r) => { const ph = [RR(0, 6), RR(0, 6), RR(0, 6)]; pools.push({ x, z, r, rad: (a) => r * (1 + 0.17 * Math.sin(2 * a + ph[0]) + 0.11 * Math.sin(3 * a + ph[1]) + 0.06 * Math.sin(5 * a + ph[2])) }); };
    mk(38, 110, 13); mk(-30, 134, 10); mk(60, 150, 11); mk(150, 189, 11); mk(-192, 180, 12);
    for (let i = 0; i < 400 && pools.length < 40; i++) { const x = RR(-212, 212), z = RR(92, 214), r = RR(5, 13);
      if (!inArea(byId.mire.area, x, z) || Math.hypot(x, z - 88) < r + 10 || pools.some((p) => Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.8)) continue; mk(x, z, r); }
  }
  const inPool = (x, z, k = 1) => pools.some((p) => { const d = Math.hypot(x - p.x, z - p.z); return d < p.r * 1.35 && d < p.rad(Math.atan2(z - p.z, x - p.x)) * k; });
  A.waterAreas = pools.map((p) => ({ x: p.x, z: p.z, r: p.r * 0.9 }));

  // ---- ground ----
  const map = paintGround(regions, { ROADS, FIELDS, pools, pits, rng: rng(99) }), det = detailTex();
  const shape = new THREE.Shape([new THREE.Vector2(-EXT, -EXT), new THREE.Vector2(EXT, -EXT), new THREE.Vector2(EXT, EXT), new THREE.Vector2(-EXT, EXT)]);
  for (const p of pits) shape.holes.push(new THREE.Path(p.out.map(([x, z]) => new THREE.Vector2(p.cx + x, -(p.cz + z)))));
  shape.holes.push(new THREE.Path([[CRYPT.x0, CRYPT.z0], [CRYPT.x1, CRYPT.z0], [CRYPT.x1, CRYPT.z1], [CRYPT.x0, CRYPT.z1]].map(([x, z]) => new THREE.Vector2(x, -z))));
  const gg = new THREE.ShapeGeometry(shape); { const p = gg.attributes.position, uv = gg.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + EXT) / (2 * EXT), (p.getY(i) + EXT) / (2 * EXT)); }
  gg.rotateX(-Math.PI / 2);
  const vg = []; A.placeholder.traverse((o) => { if (o.material?.userData?.ground) vg.push(o.material); });
  const gt = flowTex('grass_paint').clone(); const rep = 5.3 * (2 * EXT) / 160, off = -(((EXT - 80) / 160) * 5.3);
  gt.repeat.set(rep, rep); gt.offset.set(off, off); gt.magFilter = THREE.LinearFilter; gt.needsUpdate = true;
  const gm = std({ map: gt, roughness: 0.95, color: '#c4ccb8' }); gm.userData.ground = true; groundPatch(gm, map, det);
  for (const m of vg) groundPatch(m, map, det);
  const ground = mesh(gg, gm, 0, -0.02, 0, false, true); ground.userData.noMerge = true; R.add(ground);
  ground.onBeforeRender = (r, s, cam) => { // keep the cut-out centred on what the camera looks at
    if (!cam.isOrthographicCamera || cam.position.y < 1) return; cam.getWorldDirection(_p); if (_p.y > -0.05) return;
    OCC.uOT.value.copy(cam.position).addScaledVector(_p, (cam.position.y - 0.9) / -_p.y); OCC.uOD.value.copy(_p).negate();
  };

  // ---- materials for built structures (shared so mergeStatic can fold them) ----
  const sl = slabTex();
  const MT = {
    stone: occl(std({ map: flowTex('stone'), color: '#b4b0aa', roughness: 0.95 })), stoneLow: std({ map: flowTex('stone'), color: '#a8a49e', roughness: 0.95 }),
    soot: occl(std({ map: flowTex('stone'), color: '#6c645e', roughness: 0.95 })), pale: occl(std({ map: sl, color: '#d8d1be', roughness: 0.9 })), paleLow: std({ map: sl, color: '#cbc4b0', roughness: 0.9 }),
    char: occl(std({ map: flowTex('planks'), color: '#3c3432', roughness: 0.95 })), wood: occl(std({ map: flowTex('planks'), color: '#a39686', roughness: 0.9 })), woodLow: std({ map: flowTex('planks'), color: '#8f8474', roughness: 0.9 }),
    thatch: occl(std({ map: flowTex('thatch'), color: '#77775a', roughness: 0.95 })), dark: std({ color: '#0b0a0f', roughness: 1 }), floor: std({ map: sl, color: '#8f8b86', roughness: 0.9 }),
    bronze: std({ color: '#6a5a3a', metalness: 0.5, roughness: 0.5 }), rope: std({ color: '#5a4a34' }), moss: occl(std({ map: flowTex('stone'), color: '#7a8a70', roughness: 0.95 })),
    flame: emissive('#ff8a30', 4), glowTeal: emissive('#5affc8', 2.2), glowGreen: emissive('#9affa0', 2.4),
  };
  const gv = gravelTex(), RM = { dirt: [flowTex('dirt'), '#ffffff'], ash: [gv, '#6e665f'], needle: [gv, '#5e5240'], cinder: [gv, '#8f8a86'], mud: [gv, '#5c5440'], pale: [gv, '#d9d2c0'], flag: [sl, '#8a8682'] };
  const roadMat = {}; for (const [k, [mp, col]] of Object.entries(RM)) { roadMat[k] = std({ map: mp, color: col, roughness: 0.86 }); roadMat[k].userData.dirt = true; }
  for (const r of ROADS) { const m = new THREE.Mesh(stripGeo(r.s, r.w, 0.02, r.k === 'flag' ? 2.5 : r.k === 'dirt' ? 3 : 4), roadMat[r.k]); m.receiveShadow = true; m.userData.noMerge = true; R.add(m); }

  // ---- water: stream ends + mire pools. Shallow and walkable; material + mesh tagged userData.water like the village stream.
  // These meshes sit in A.placeholder so main.js collects them with the village water (scroll + shimmer).
  {
    const wS = std({ map: T.water(), color: '#3a5a70', roughness: 0.08, metalness: 0.1 }); wS.userData.water = true;
    const wM = std({ map: murkTex(), color: '#ffffff', roughness: 0.12, metalness: 0.1 }); wM.userData.water = true;
    const bed = std({ map: T.dirt(), color: '#b0a890', roughness: 0.92 });
    const sv = A.data?.stream?.points, sw = A.data?.stream?.width || 4.5;
    const exts = sv ? [[sv[0], [13, -74], [19, -92], [28, -118], [24, -146], [34, -180], [30, -205], [33, -240]], [sv[sv.length - 1], [35, 72], [31, 86], [36, 99]]] : [];
    for (const e of exts) { const s = smooth(e, 2); A.streams = (A.streams || []).concat([s]);
      const w = new THREE.Mesh(stripGeo(s, sw, 0.04, 3), wS); w.receiveShadow = true; w.userData.water = true; w.userData.noPaint = true; A.placeholder.add(w);
      const b = new THREE.Mesh(stripGeo(s, sw + 1.2, 0.012, 2), bed); b.receiveShadow = true; b.userData.noMerge = true; R.add(b);
      for (let i = 2; i < s.length - 1; i += 2) for (const sd of [-1, 1]) if (rnd() < 0.5) { const [x, z] = s[i], [x2, z2] = s[i + 1], l = Math.hypot(x2 - x, z2 - z) || 1; B.put('rock', x - (z2 - z) / l * sd * (sw / 2 + 0.3), -0.05, z + (x2 - x) / l * sd * (sw / 2 + 0.3), RR(0.25, 0.5), RR(0, 6), grey('#6a6a68')); } }
    if (pools.length) {
      const pw = [], uw = [], pm = [], um = [], N = 26;
      for (const p of pools) for (let i = 0; i < N; i++) { const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
        for (const [arr, uv, k, y] of [[pw, uw, 1, 0.035], [pm, um, 1.22, 0.01]]) { const r0 = p.rad(a0) * k, r1 = p.rad(a1) * k;
          const v = [[p.x, p.z], [p.x + Math.cos(a1) * r1, p.z + Math.sin(a1) * r1], [p.x + Math.cos(a0) * r0, p.z + Math.sin(a0) * r0]];
          for (const [x, z] of v) { arr.push(x, y, z); uv.push(x / 3, z / 3); } } }
      const mkm = (pos, uv, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.userData.noMerge = true; return m; };
      const water = mkm(pw, uw, wM); water.userData.water = true; water.userData.noPaint = true; A.placeholder.add(water);
      R.add(mkm(pm, um, std({ map: T.dirt(), color: '#6a6250', roughness: 0.7 })));
    }
  }

  // ---- gates: one landmark per region border, where the village road crosses ----
  const sign = (x, z, label, text, rot = 0) => buildMedievalProp(AR, { t: 'signpost', x, z, rot, label, examine: text });
  const torch = (x, z) => buildMedievalProp(AR, { t: 'torch', x, z });
  { // Ashen Fields: burnt palisade gate
    for (const sd of [-1, 1]) { const z = -5 + sd * 3.6; box(S, 0.7, 5.2, 0.7, MT.char, 86, 0, z, 1); A.circCol(86, z, 0.5); rbox(S, 0.3, 2.6, 0.3, MT.char, 86, 4.2, z - sd * 1.1, sd * 0.8, 0, 0, 1); }
    rbox(S, 0.5, 0.5, 8.4, MT.char, 86, 5.1, -5, 0, 0, 0.04, 1); rbox(S, 0.12, 1.3, 2.2, MT.char, 86.1, 4.2, -5.3, 0.06, 0, 0, 1);
    for (const [z0, z1] of [[-40, -9], [-1, 34]]) for (let z = z0; z <= z1; z += 0.62) { if (rnd() < 0.22) { z += RR(0.5, 3); continue; } const h = RR(1.2, 3.4); rbox(S, 0.5, h, 0.5, MT.char, 85.6 + RR(-0.3, 0.3), h / 2, z, RR(-0.12, 0.12), RR(0, 1), RR(-0.12, 0.12), 1); if (((z * 3) | 0) % 3 === 0) A.circCol(85.6, z, 0.55); }
    sign(82.5, -1.6, 'Ashen Fields', 'East: the Harrow farms. Someone has burned the rest of the words away.', 0.3); torch(83.5, -8.6); B.put('ember', 86.6, 0.05, -8.4, 1.2); A.light(86.6, 0.6, -8.4, '#ff6a2a', 14, 7, { flicker: true });
    solid(86, -5, 5);
  }
  { // Hollowpine Deepwood: trilithon
    for (const sd of [-1, 1]) { rbox(S, 1.3, 5, 1.1, MT.moss, 4 + sd * 3.2, 2.4, -87, 0, 0.2 * sd, 0.03 * sd, 1.5); A.circCol(4 + sd * 3.2, -87, 0.85); }
    rbox(S, 8.6, 1.0, 1.4, MT.moss, 4, 5.3, -87, 0, 0.04, 0.02, 1.5); B.put('menhir', -4.5, 0, -90, 0.8, 0.5, '#7c8a78'); B.put('menhir', 12, -0.2, -84.5, 0.7, 2.1, '#7c8a78', 0.7, 0.2);
    sign(0.6, -82.5, 'Hollowpine Deepwood', 'North: the old wood. The carver gave up on the letters and cut an eye instead.', 1.2); torch(7.6, -83);
    B.put('mush', 1.2, 0, -88.4, 1.4); B.put('mush', 7.3, 0, -88.8, 1.2, 2); solid(4, -87, 5);
  }
  { // Cathedral of Ash: broken stone arch + pilgrim statues
    for (const sd of [-1, 1]) { box(S, 1.6, 6.5 - (sd > 0 ? 1.8 : 0), 1.6, MT.stone, -88, 0, 5 + sd * 3.8, 1.5); box(S, 2.1, 0.5, 2.1, MT.stone, -88, 0, 5 + sd * 3.8, 1.5); A.circCol(-88, 5 + sd * 3.8, 1.05); }
    rbox(S, 1.4, 1.1, 4.4, MT.stone, -88, 6.9, 2.6, 0.22, 0, 0, 1.5); rbox(S, 1.4, 1.0, 2.2, MT.stone, -87.6, 0.5, 11.6, 0.3, 0.5, 0.1, 1.5); A.circCol(-87.6, 11.6, 1.1);
    for (let z = 12; z < 44; z += 1) if (rnd() < 0.8) box(S, 0.7, RR(0.5, 1.2), 1.02, MT.stoneLow, -88 + RR(-0.1, 0.1), 0, z + 0.5, 1); A.boxCol(-88.4, -87.6, 12.4, 44);
    for (let z = -34; z < -3; z += 1) if (rnd() < 0.8) box(S, 0.7, RR(0.5, 1.2), 1.02, MT.stoneLow, -88 + RR(-0.1, 0.1), 0, z + 0.5, 1); A.boxCol(-88.4, -87.6, -34, -2.4);
    sign(-84.5, 9.4, 'Cathedral of Ash', 'West: Saint Orrin\'s. Below it, in a child\'s hand: "the bishop still preaches".', -0.4); torch(-85, 0.6);
    solid(-88, 5, 5.5);
  }
  { // Drowned Mire: leaning timber arch with a lantern
    for (const sd of [-1, 1]) { rbox(S, 0.45, 5.4, 0.45, MT.wood, sd * 3.1, 2.6, 88, 0, 0, -sd * 0.1 + 0.05, 1); A.circCol(sd * 3.1, 88, 0.4); }
    rbox(S, 7.4, 0.4, 0.4, MT.wood, 0.25, 5.2, 88, 0, 0, 0.05, 1); rbox(S, 0.06, 1.2, 0.06, MT.rope, 1.2, 4.4, 88); rbox(S, 0.3, 0.4, 0.3, MT.glowGreen, 1.2, 3.7, 88);
    A.light(1.2, 3.4, 88.4, '#8affa0', 26, 11, { street: true });
    sign(3.6, 84.2, 'The Drowned Mire', 'South: Greywater. Keep to the boards. The boards do not keep to you.', -1.2);
    for (let i = 0; i < 9; i++) B.put('reeds', RR(-9, 9) + (rnd() < 0.5 ? -6 : 6), 0, RR(86, 92), RR(0.8, 1.3), RR(0, 6));
    solid(0, 88, 5);
  }

  // =====================================================================================
  // ASHEN FIELDS
  if (byId.ashen) {
    const CH = ['#3a3532', '#2c2826', '#463e38', '#33302e'];
    // fields: scorched furrows + burnt fences (gaps where rails fell)
    for (const [x0, z0, x1, z1] of FIELDS) {
      for (let z = z0 + 1.5; z < z1 - 1; z += 1.5) for (let x = x0 + 2; x < x1 - 1.5; x += 2.8) if (rnd() < 0.72) B.put('stubble', x + RR(-0.3, 0.3), 0, z, 1, RR(-0.05, 0.05), pick(['#2a2522', '#3a3028', '#1e1b1a', '#4a4034']), RR(0.6, 1.6));
      const side = (ax, az, bx, bz) => { const L = Math.hypot(bx - ax, bz - az), n = Math.round(L / 1.6), ry = az === bz ? 0 : Math.PI / 2; let run = null;
        const flush = () => { if (run) { const [a, b] = run; if (az === bz) A.boxCol(ax + a * 1.6 - 0.1, ax + b * 1.6 + 0.1, az - 0.12, az + 0.12); else A.boxCol(ax - 0.12, ax + 0.12, az + a * 1.6 - 0.1, az + b * 1.6 + 0.1); run = null; } };
        for (let i = 0; i < n; i++) { const x = ax + (bx - ax) * (i + 0.5) / n, z = az + (bz - az) * (i + 0.5) / n;
          if (rnd() < 0.3 || roadDist(x, z) < 1.5) { flush(); if (rnd() < 0.5) B.put('post', x, 0, z, 1, RR(0, 6), pick(CH)); if (rnd() < 0.12) { B.put('ember', x + 0.3, 0.05, z, RR(0.6, 1.1), RR(0, 3)); } continue; }
          B.put('fence', x, 0, z, 1, ry, pick(CH), RR(0.85, 1.05), 0, RR(-0.04, 0.04)); run = run ? [run[0], i + 1] : [i, i + 1]; }
        flush(); };
      side(x0, z0, x1, z0); side(x1, z0, x1, z1); side(x0, z1, x1, z1); side(x0, z0, x0, z1);
    }
    // charred barn / farmhouse shells
    const shell = (x, z, w, d, open, tall, wm = MT.char) => { const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2; box(S, w + 0.4, 0.35, d + 0.4, MT.soot, x, 0, z, 1.5);
      const seg = (ax, az, bx, bz) => { const L = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(L / 2.2));
        for (let i = 0; i < n; i++) { const h = rnd() < 0.2 ? 0 : RR(0.9, tall); if (!h) continue; const cx = ax + (bx - ax) * (i + 0.5) / n, cz = az + (bz - az) * (i + 0.5) / n, hor = az === bz;
          box(S, hor ? L / n + 0.02 : 0.35, h, hor ? 0.35 : L / n + 0.02, wm, cx, 0.35, cz, 1.6); if (hor) A.boxCol(cx - L / n / 2, cx + L / n / 2, cz - 0.25, cz + 0.25); else A.boxCol(cx - 0.25, cx + 0.25, cz - L / n / 2, cz + L / n / 2); } };
      if (open !== 'n') seg(x0, z0, x1, z0); if (open !== 's') seg(x0, z1, x1, z1); if (open !== 'w') seg(x0, z0, x0, z1); if (open !== 'e') seg(x1, z0, x1, z1);
      for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) { const h = RR(2.4, tall + 1.6); rbox(S, 0.4, h, 0.4, MT.char, px, h / 2 + 0.3, pz, RR(-0.06, 0.06), 0, RR(-0.06, 0.06), 1); A.circCol(px, pz, 0.3); }
      for (let i = 0; i < 3; i++) rbox(S, 0.3, 0.3, RR(3, Math.min(w, d)), MT.char, x + RR(-w / 4, w / 4), RR(0.5, 1.0), z + RR(-d / 4, d / 4), RR(-0.25, 0.25), RR(0, 3), 0, 1);
      for (let i = 0; i < 5; i++) B.put('ash', x + RR(-w / 3, w / 3), 0.02, z + RR(-d / 3, d / 3), RR(0.7, 1.6), RR(0, 6), grey('#5a5450'));
      if (rnd() < 0.7) { const ex = x + RR(-w / 4, w / 4), ez = z + RR(-d / 4, d / 4); B.put('ember', ex, 0.2, ez, 1.4, RR(0, 3)); A.light(ex, 0.8, ez, '#ff6a2a', 16, 8, { flicker: true }); }
      solidBox(x0 - 1, z0 - 1, x1 + 1, z1 + 1, 1.5); };
    shell(112, 36, 12, 9, 's', 3.6); shell(176, 44, 10, 12, 'e', 3.8); shell(152, 22, 8, 7, 's', 3.0); shell(126, 84, 8, 7, 'w', 3.0); shell(198, -12, 7, 8, 's', 3.2); shell(204, 104, 8, 7, 'w', 2.8);
    // windmills: one still creaking, one fallen
    const mill = (x, z, ruined) => { const h = ruined ? 4.2 : 9.5;
      S.add(mesh(new THREE.CylinderGeometry(ruined ? 2.7 : 2.2, 3.1, h, 9), MT.soot, x, h / 2, z)); A.circCol(x, z, 3.2); solid(x, z, 7);
      for (let i = 0; i < 6; i++) B.put('rubble', x + RR(-4.5, 4.5), 0, z + RR(-4.5, 4.5), RR(0.8, 1.5), RR(0, 6), grey('#5a524c'));
      if (ruined) { for (let i = 0; i < 5; i++) rbox(S, 0.9, RR(0.8, 2), 0.8, MT.soot, x + Math.cos(i * 1.3) * 2.3, h + 0.3, z + Math.sin(i * 1.3) * 2.3, 0, i, 0, 1.5);
        rbox(S, 0.3, 0.3, 7, MT.char, x + 5, 0.25, z + 3.5, 0, 0.7, 0, 1); rbox(S, 1.0, 0.1, 5, MT.char, x + 5.6, 0.12, z + 4.6, 0, 0.7, 0, 1); rbox(S, 0.3, 0.3, 6, MT.char, x + 2, 0.25, z + 6.5, 0, -0.5, 0, 1); A.circCol(x + 5, z + 3.5, 0.8); return; }
      const cap = mesh(new THREE.ConeGeometry(2.7, 2.6, 9), MT.char, x, h + 1.25, z); cap.rotation.z = 0.06; S.add(cap);
      const hub = new THREE.Group(); hub.position.set(x + 1.75, h - 0.6, z + 1.75); hub.rotation.y = Math.PI / 4; hub.userData.noMerge = true; R.add(hub);
      const spin = new THREE.Group(); hub.add(spin); rbox(hub, 0.5, 0.5, 1.6, MT.char, 0, 0, -0.5, 0, 0, 0, 1);
      for (let i = 0; i < 4; i++) { const arm = new THREE.Group(); arm.rotation.z = i * Math.PI / 2 + 0.3; spin.add(arm); const L = [6.6, 3.2, 6.0, 4.4][i];
        rbox(arm, 0.22, L, 0.22, MT.char, 0, L / 2, 0.4, 0, 0, 0, 1); for (let y = 1.4; y < L - 0.2; y += 0.9) if (rnd() < 0.75) rbox(arm, 1.3, 0.1, 0.08, MT.char, 0.6, y, 0.4, 0, 0, 0, 1); if (L > 5) rbox(arm, 0.1, L - 1.6, 0.1, MT.char, 1.2, L / 2 + 0.6, 0.4, 0, 0, 0, 1); }
      A.spinners = (A.spinners || []).concat([{ m: spin, ax: 'z', v: 0.12 }]); };
    mill(120, -30, false); mill(190, -44, true);
    // burned chapel
    { const x = 172, z = 104; shell(x, z, 8, 13, 'w', 4.6, MT.soot); box(S, 0.5, 7.5, 5, MT.soot, x + 4, 0.35, z, 2); rbox(S, 0.62, 2.6, 1.0, MT.dark, x + 4, 4.6, z); A.boxCol(x + 3.7, x + 4.3, z - 2.5, z + 2.5);
      box(S, 1.2, 1.0, 2.4, MT.soot, x + 2.4, 0.35, z, 1.5); rbox(S, 0.25, 3.2, 0.25, MT.char, x + 2.4, 2.9, z, 0, 0, 0.1, 1); rbox(S, 0.25, 0.25, 1.6, MT.char, x + 2.45, 3.6, z, 0.1, 0, 0, 1); A.boxCol(x + 1.8, x + 3, z - 1.2, z + 1.2);
      for (let i = 0; i < 4; i++) for (const sd of [-1, 1]) if (rnd() < 0.75) rbox(S, 0.5, 0.5, 2.2, MT.char, x - 2.6 + i * 1.3, 0.6, z + sd * 2.6, RR(-0.1, 0.1), RR(-0.2, 0.2), 0, 1); for (let i = 0; i < 5; i++) B.put('candle', x + 2.3 + RR(-0.3, 0.3), 1.45, z + RR(-1, 1), 1, 0, null, RR(0.6, 1.4)); A.light(x + 1.6, 2, z, '#ffb060', 18, 9, { flicker: true }); }
    // smouldering granary
    { const x = 136, z = -46; S.add(mesh(new THREE.CylinderGeometry(3.0, 3.2, 5.2, 10, 1, true), MT.soot, x, 2.6, z)); const cap = mesh(new THREE.ConeGeometry(3.5, 2.4, 10, 1, true, 0.6, 4.4), MT.char, x + 0.3, 6.2, z - 0.2); cap.rotation.z = 0.18; S.add(cap);
      rbox(S, 1.3, 2.2, 0.4, MT.dark, x + 2.2, 1.2, z + 2.2, 0, Math.PI / 4, 0); for (let i = 0; i < 7; i++) B.put('ember', x + RR(-2, 2), 5.1 + RR(0, 0.5), z + RR(-2, 2), RR(1, 2.2), RR(0, 3)); for (let i = 0; i < 6; i++) B.put('ember', x + 2.6 + RR(0, 2.5), 0.08, z + 2.6 + RR(0, 2.5), RR(0.6, 1.3), RR(0, 3));
      A.circCol(x, z, 3.4); A.light(x, 6.4, z, '#ff6a2a', 46, 15, { flicker: true }); A.light(x + 3.6, 0.8, z + 3.6, '#ff6a2a', 16, 8, { flicker: true }); solid(x, z, 7); for (let i = 0; i < 8; i++) B.put('ash', x + RR(-6, 6), 0.02, z + RR(-6, 6), RR(0.8, 1.6), 0, '#2a2624'); }
    // scatter
    scatter('ashen', 420, 1.6, false, (x, z) => { if (FIELDS.some(([a, b, c, d]) => x > a - 1 && x < c + 1 && z > b - 1 && z < d + 1)) return; const s = RR(0.8, 1.5); B.put('dead', x, 0, z, s, RR(0, 6), pick(['#1e1c1c', '#2a2624', '#181616', '#332c28']), s * RR(0.7, 1.15), RR(-0.08, 0.08)); A.circCol(x, z, 0.28 * s); solid(x, z, 1.2); });
    scatter('ashen', 300, 0.8, true, (x, z) => B.put('stump', x, 0, z, RR(0.7, 1.3), RR(0, 6), pick(['#1e1c1c', '#2e2826'])));
    scatter('ashen', 620, 0.5, true, (x, z) => B.put('ash', x, 0.0, z, RR(0.4, 1.2), RR(0, 6), grey(pick(['#5c5651', '#45403c', '#68625b']), 0.08), RR(0.4, 1.0)));
    scatter('ashen', 420, 0.4, true, (x, z) => B.put('rock', x, -0.05, z, RR(0.15, 0.5), RR(0, 6), grey('#4a4644')));
    scatter('ashen', 2600, 0.3, true, (x, z) => B.put('tuft', x, 0, z, RR(0.7, 1.5), RR(0, 6), pick(['#2a2420', '#3a3228', '#4e4434', '#1c1a18'])));
    let nl = 0; scatter('ashen', 90, 1.5, false, (x, z) => { B.put('ash', x, 0.02, z, RR(0.8, 1.4), 0, '#2a2624'); for (let i = 0; i < 3; i++) B.put('ember', x + RR(-0.5, 0.5), 0.16, z + RR(-0.5, 0.5), RR(0.5, 1.1), RR(0, 3)); if (nl++ % 3 === 0) A.light(x, 0.7, z, '#ff6a2a', 13, 7, { flicker: true }); });
    for (const p of [{ t: 'cart_broken', x: 100, z: -1, rot: 0.4 }, { t: 'scarecrow', x: 110, z: 12, rot: 0.6 }, { t: 'scarecrow', x: 167, z: -12, rot: -0.3 }, { t: 'scarecrow', x: 193, z: 68, rot: 2 }, { t: 'well', x: 146, z: 16 }, { t: 'cart_broken', x: 170, z: 6.5, rot: 2.6 }, { t: 'well', x: 132, z: 90 }, { t: 'cart', x: 136, z: 46, rot: 1.2 }]) { buildMedievalProp(AR, p); solid(p.x, p.z, 2.5); }
  }

  // =====================================================================================
  // THE DROWNED MIRE
  if (byId.mire) {
    // boardwalks where the paths cross water
    for (const r of ROADS) { if (r.k !== 'mud') continue; let run = [];
      const flush = () => { if (run.length > 1) { const m = new THREE.Mesh(stripGeo(run, 2.3, 0.2, 1.2, true), MT.woodLow); m.castShadow = m.receiveShadow = true; m.userData.noMerge = true; R.add(m);
        run.forEach(([x, z], i) => { if (i % 2) return; const a = run[Math.min(run.length - 1, i + 1)], b = run[Math.max(0, i - 1)], l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, nx = -(a[1] - b[1]) / l, nz = (a[0] - b[0]) / l; for (const sd of [-1, 1]) B.put('pile', x + nx * sd * 1.15, 0, z + nz * sd * 1.15, 1, 0, '#6a5e50', RR(0.5, 1.0)); }); } run = []; };
      for (const p of r.s) { if (inPool(p[0], p[1], 1.12)) run.push(p); else flush(); } flush(); }
    // sunken huts + boats
    const hut = (x, z, rot, lamp) => { const g = new THREE.Group(); g.position.set(x, -0.75, z); g.rotation.set(0.07, rot, 0.13); S.add(g);
      box(g, 4.4, 2.8, 3.6, MT.wood, 0, 0, 0, 1.4); for (const sd of [-1, 1]) rbox(g, 4.9, 0.18, 2.5, MT.thatch, 0, 3.45, sd * 1.0, sd * 0.75, 0, 0, 1); rbox(g, 1.0, 1.7, 0.1, MT.dark, 0.6, 1.45, 1.82); rbox(g, 0.7, 0.6, 0.1, MT.dark, -1.2, 1.9, 1.82);
      const c = Math.cos(rot), s = Math.sin(rot); for (const t of [-1.1, 1.1]) A.circCol(x + t * c, z - t * s, 1.9); solid(x, z, 4.5);
      if (lamp) { rbox(g, 0.25, 0.3, 0.25, MT.glowGreen, 2.4, 2.6, 1.6); A.light(x + 2.2 * c + 1.6 * s, 1.9, z - 2.2 * s + 1.6 * c, '#8affa0', 16, 9, { street: true }); }
      for (let i = 0; i < 4; i++) B.put('pile', x + RR(-4, 4), 0, z + RR(-4, 4), 1, 0, '#5a5044', RR(0.6, 1.3), RR(-0.2, 0.2)); };
    [[-30, 112, 0.4, 1], [-70, 140, 1.0, 1], [80, 176, 0.2, 1], [-120, 190, -0.8, 0], [150, 140, 0.6, 1], [-170, 150, 0.1, 0], [20, 170, 2.2, 1], [190, 198, -0.3, 1], [-204, 204, 0.5, 0]].forEach(([x, z, r, l]) => hut(x, z, r, l));
    for (const [x, z, rot] of [[34, 106, 0.6], [-28, 138, 2.0], [64, 152, -0.4], [-96, 196, 1.1], [-194.5, 176.5, 0.9]]) { const g = new THREE.Group(); g.position.set(x, -0.1, z); g.rotation.set(0.05, rot, 0.22); S.add(g);
      box(g, 3.2, 0.18, 1.1, MT.woodLow, 0, 0.1, 0, 1); for (const sd of [-1, 1]) rbox(g, 3.3, 0.5, 0.1, MT.woodLow, 0, 0.42, sd * 0.56, sd * -0.2, 0, 0, 1); rbox(g, 0.1, 0.5, 1.1, MT.woodLow, 1.62, 0.42, 0); A.circCol(x, z, 1.0); solid(x, z, 2.2); }
    // hermit's stilt hut
    { const x = 64, z = 128; for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(S, 0.3, 2.6, 0.3, MT.wood, x + sx * 2, 1.2, z + sz * 1.6, sz * 0.05, 0, sx * 0.06, 1);
      box(S, 5, 0.2, 4.2, MT.wood, x, 2.3, z, 1.2); box(S, 3.4, 2.2, 2.8, MT.wood, x - 0.4, 2.5, z - 0.3, 1.4); for (const sd of [-1, 1]) rbox(S, 4, 0.16, 2.2, MT.thatch, x - 0.4, 5.3, z - 0.3 + sd * 0.85, sd * 0.8, 0, 0, 1);
      rbox(S, 0.9, 1.5, 0.1, MT.dark, x - 0.2, 3.3, z + 1.12); rbox(S, 0.7, 3.2, 0.1, MT.wood, x + 1.6, 1.2, z + 2.9, -0.5, 0, 0, 0.35); rbox(S, 0.28, 0.34, 0.28, MT.glowGreen, x + 2.3, 3.6, z + 1.9); rbox(S, 0.06, 0.9, 0.06, MT.rope, x + 2.3, 4.2, z + 1.9);
      A.boxCol(x - 2.3, x + 2.3, z - 1.9, z + 1.9); A.light(x + 2.3, 3.2, z + 2.3, '#8affa0', 26, 12, { street: true }); solid(x, z, 5.5); buildMedievalProp(AR, { t: 'barrel', x: x + 3.2, z: z - 1 }); for (let i = 0; i < 5; i++) B.put('pile', x + RR(-5, 5), 0, z + RR(3, 6), 1, 0, '#5a5044', RR(0.6, 1.4), RR(-0.2, 0.2)); }
    // sunken shrine
    { const x = -108, z = 152, g = new THREE.Group(); g.position.set(x, -0.25, z); g.rotation.set(0.05, 0.3, -0.06); S.add(g); box(g, 6.4, 0.6, 6.4, MT.moss, 0, 0, 0, 2); box(g, 4.2, 0.4, 4.2, MT.moss, 0, 0.6, 0, 2); box(g, 1.4, 1.2, 1.4, MT.moss, 0, 1.0, 0, 1.5);
      for (const [dx, dz, k] of [[-2.6, -2.6, 'column'], [2.6, -2.6, 'colStub'], [-2.6, 2.6, 'colStub'], [2.6, 2.6, 'colStub']]) { const c = Math.cos(0.3), sn = Math.sin(0.3), px = x + dx * c + dz * sn, pz = z - dx * sn + dz * c; B.put(k, px, 0.2, pz, 0.75, RR(0, 3), '#7c8c74', k === 'column' ? 0.6 : 0.75, 0.05, -0.06); }
      B.put('statue', x, 1.6, z, 1.1, 0.8, '#8a9a84', 1.1, 0.05, -0.1); for (let i = 0; i < 6; i++) B.put('candle', x + RR(-1.6, 1.6), 0.82, z + RR(-1.6, 1.6), 1, 0, null, RR(0.5, 1.3)); B.put('wisp', x + 0.4, 3.9, z + 0.3, 1.6);
      A.boxCol(x - 3.3, x + 3.3, z - 3.3, z + 3.3); A.light(x, 3.4, z + 1, '#8affc0', 34, 14, {}); solid(x, z, 6.5); for (let i = 0; i < 16; i++) { const a = RR(0, 6.28), d = RR(4.6, 7); B.put('reeds', x + Math.cos(a) * d, 0, z + Math.sin(a) * d, RR(0.9, 1.5), RR(0, 6)); } }
    // drowned bell tower
    { const x = 150, z = 189, g = new THREE.Group(); g.position.set(x, -1.6, z); g.rotation.set(0.1, 0.2, 0.15); S.add(g); box(g, 5, 10, 5, MT.moss, 0, 0, 0, 2); for (const [dx, dz, h] of [[-1.8, -1.8, 2.4], [1.8, -1.8, 1], [-1.8, 1.8, 1.6]]) box(g, 1.4, h, 1.4, MT.moss, dx, 10, dz, 2);
      rbox(g, 1.2, 2.6, 0.2, MT.dark, 0, 7.4, 2.52); rbox(g, 0.2, 2.6, 1.2, MT.dark, 2.52, 7.4, 0); rbox(g, 1.0, 1.9, 0.2, MT.dark, 0.4, 2.6, 2.52);
      const bell = mesh(new THREE.CylinderGeometry(0.6, 1.3, 1.8, 10, 1, true), MT.bronze, x + 5.5, 0.45, z + 3); bell.rotation.set(1.35, 0.9, 0); S.add(bell); A.circCol(x + 5.5, z + 3, 1.2);
      A.boxCol(x - 2.9, x + 2.9, z - 2.9, z + 2.9); solid(x, z, 6.5); A.light(x + 3, 2.2, z + 3.5, '#7affa0', 14, 9, {}); for (let i = 0; i < 6; i++) B.put('rubble', x + RR(-5, 6), 0, z + RR(-5, 6), RR(0.8, 1.5), RR(0, 6), '#6c7a66'); }
    // Greywater landing: jetty + ferry boat at the end of the west path
    { const jp = [[-179, 171.6], [-185, 175.5], [-190.5, 179.5]], m = new THREE.Mesh(stripGeo(jp, 2.4, 0.22, 1.2, true), MT.woodLow); m.castShadow = m.receiveShadow = true; m.userData.noMerge = true; R.add(m);
      for (const [x, z] of [[-181, 174.3], [-183.4, 172.9], [-186.6, 178], [-188.8, 176.6], [-191.6, 181], [-192.2, 178.4]]) B.put('pile', x, 0, z, 1.2, 0, '#6a5e50', 1.3);
      box(S, 0.2, 2.6, 0.2, MT.wood, -191.8, 0, 181.2, 1); rbox(S, 0.26, 0.32, 0.26, MT.glowGreen, -191.8, 2.75, 181.2); A.circCol(-191.8, 181.2, 0.25); A.light(-191.5, 2.4, 181, '#8affa0', 22, 11, { street: true }); solid(-186, 176, 6); }
    // scatter
    scatter('mire', 520, 1.6, false, (x, z) => { const s = RR(0.8, 1.6), wet = inPool(x, z, 0.9); if (wet && rnd() < 0.5) return; B.put('dead', x, wet ? -0.3 : 0, z, s, RR(0, 6), pick(['#4e463a', '#5c5648', '#3e3a30', '#666052']), s * RR(0.7, 1.1), RR(-0.16, 0.16), RR(-0.12, 0.12)); A.circCol(x, z, 0.28 * s); solid(x, z, 1.2); });
    for (const p of pools) { for (let i = 0; i < p.r * 5; i++) { const a = RR(0, 6.28), d = p.rad(a) * RR(0.86, 1.2), x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d; if (roadDist(x, z) > 0.3) B.put('reeds', x, 0, z, RR(0.8, 1.5), RR(0, 6)); }
      for (let i = 0; i < p.r; i++) { const a = RR(0, 6.28), d = p.rad(a) * RR(0.2, 0.85); B.put('lily', p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d, RR(0.7, 1.4), RR(0, 6), pick(['#ffffff', '#c8e0a0', '#e8d8a0'])); } }
    scatter('mire', 420, 0.8, true, (x, z) => B.put('stump', x, inPool(x, z) ? -0.15 : 0, z, RR(0.7, 1.5), RR(0, 6), pick(['#4e463a', '#3a3a2c'])));
    scatter('mire', 3600, 0.3, true, (x, z) => { if (!inPool(x, z, 0.95)) B.put('tuft', x, 0, z, RR(0.8, 1.8), RR(0, 6), pick(['#56603a', '#44502e', '#6a6a40', '#38442c'])); });
    scatter('mire', 600, 0.6, true, (x, z) => { if (!inPool(x, z)) B.put('bush', x, 0, z, RR(0.5, 1.1), RR(0, 6), pick(['#34402a', '#2c3826', '#444a2c']), RR(0.4, 0.8)); });
    scatter('mire', 420, 0.5, true, (x, z) => B.put('rock', x, -0.08, z, RR(0.2, 0.7), RR(0, 6), grey('#4c5244')));
    scatter('mire', 110, 0.5, true, (x, z) => B.put('fog', x, RR(0.35, 0.8), z, RR(7, 14), RR(0, 6), '#a8c0a8'));
    let nw = 0; scatter('mire', 60, 1, true, (x, z) => { if (!inPool(x, z, 0.8)) return; B.put('wisp', x, RR(0.9, 1.5), z, 1); if (nw++ % 2 === 0) A.light(x, 1.3, z, '#7affa0', 9, 7, {}); });
  }

  // =====================================================================================
  // HOLLOWPINE DEEPWOOD
  if (byId.deepwood) {
    const PT = ['#ffffff', '#d8e8d8', '#b8c8c0', '#e8e0c8'];
    // stone circle
    for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2 + 0.2, x = -10 + Math.cos(a) * 9, z = -150 + Math.sin(a) * 9; if (roadDist(x, z) < 1.2) continue; const fallen = i === 4;
      B.put('menhir', x, fallen ? 0.35 : -0.1, z, RR(0.9, 1.25), -a + Math.PI / 2, grey('#7c8480'), RR(0.85, 1.2), fallen ? 1.45 : RR(-0.08, 0.08)); A.circCol(x, z, fallen ? 1.2 : 0.75); }
    box(S, 2.6, 0.5, 1.4, MT.moss, -10, 0, -156.5, 1.5); A.boxCol(-11.3, -8.7, -157.2, -155.8); for (let i = 0; i < 5; i++) B.put('mush', -10 + RR(-1.2, 1.2), 0.5, -156.5 + RR(-0.5, 0.5), RR(0.8, 1.3), RR(0, 6));
    A.light(-10, 1.6, -156, '#5affc8', 16, 10, {}); solid(-10, -150, 11);
    // the Hollowpine: a giant dead trunk with a glowing hollow
    { const x = -70, z = -190; S.add(mesh(new THREE.CylinderGeometry(2.3, 3.4, 11, 9), MT.char, x, 5.5, z));
      for (let i = 0; i < 6; i++) { const a = i * 1.05; rbox(S, 0.9, RR(2, 4.5), 0.8, MT.char, x + Math.cos(a) * 1.7, 11.5 + (i % 2), z + Math.sin(a) * 1.7, Math.sin(a) * 0.2, a, Math.cos(a) * -0.2, 1); }
      for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.3, m = mesh(new THREE.CylinderGeometry(0.25, 0.75, 4.2, 5), MT.char, x + Math.cos(a) * 4, 0.45, z + Math.sin(a) * 4); m.rotation.set(0, -a, Math.PI / 2 - 0.22); S.add(m); }
      rbox(S, 1.5, 3.0, 0.5, MT.dark, x + 2.05, 1.7, z + 2.05, 0, Math.PI / 4, 0); rbox(S, 0.9, 2.0, 0.3, MT.glowTeal, x + 2.0, 1.3, z + 2.0, 0, Math.PI / 4, 0);
      A.circCol(x, z, 3.5); A.light(x + 3.4, 1.6, z + 3.4, '#5affc8', 30, 13, {}); solid(x, z, 8); for (let i = 0; i < 14; i++) { const a = RR(0, 6.28), d = RR(4, 8); B.put('mush', x + Math.cos(a) * d, 0, z + Math.sin(a) * d, RR(0.9, 1.6), RR(0, 6)); } }
    // hunter's cabin (collapsed)
    { const x = 52, z = -116; box(S, 6.4, 0.3, 5.4, MT.stoneLow, x, 0, z, 1.5); for (const [w, h, d, px, pz] of [[6, 2.6, 0.35, 0, -2.5], [0.35, 2.0, 5, -2.85, 0], [2.4, 1.4, 0.35, -1.8, 2.5]]) { box(S, w, h, d, MT.wood, x + px, 0.3, z + pz, 1.4); A.boxCol(x + px - w / 2, x + px + w / 2, z + pz - d / 2, z + pz + d / 2); }
      rbox(S, 6.6, 0.18, 3.6, MT.thatch, x + 0.3, 1.5, z - 0.6, 0.55, 0, 0.08, 1); for (let i = 0; i < 3; i++) rbox(S, 0.25, 0.25, 4.5, MT.wood, x + RR(-1, 2), 0.6, z + RR(0, 1.5), RR(-0.2, 0.2), RR(0, 3), 0, 1); solidBox(x - 4, z - 3.5, x + 4, z + 3.5, 1); }
    // witchlight glade
    { const x = -150, z = -160; B.put('cliff', x, -0.3, z, 2.0, 0.7, '#5c6e5a', 1.6); A.circCol(x, z, 1.9); for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; B.put('mush', x + Math.cos(a) * 5.2, 0, z + Math.sin(a) * 5.2, RR(1.8, 2.6), RR(0, 6)); }
      for (let i = 0; i < 5; i++) B.put('wisp', x + RR(-4, 4), RR(1, 2.6), z + RR(-4, 4), RR(0.8, 1.4)); for (let i = 0; i < 5; i++) B.put('mush', x + RR(-1.4, 1.4), RR(0.6, 1.8), z + 1.5 + RR(0, 0.5), RR(1, 1.6), RR(0, 6));
      A.light(x, 2.6, z + 2, '#5affc8', 34, 14, {}); solid(x, z, 9); }
    // thickets (one collider per clump) and single pines
    scatter('deepwood', 300, 5.5, false, (x, z) => { const r = RR(2.6, 4.4), n = Math.round(r * 2.2); for (let i = 0; i < n; i++) { const a = RR(0, 6.28), d = Math.sqrt(rnd()) * r, s = RR(1.2, 2.3); B.put('pineDark', x + Math.cos(a) * d, 0, z + Math.sin(a) * d, s, RR(0, 6), pick(PT), s * RR(0.9, 1.3)); }
      B.put('rock', x + RR(-r, r), -0.1, z + RR(-r, r), RR(0.5, 1.1), RR(0, 6), grey('#4a524a')); A.circCol(x, z, r + 0.2); solid(x, z, r + 2.5); });
    scatter('deepwood', 1500, 1.7, false, (x, z) => { const s = RR(1.1, 2.4); B.put('pineDark', x, 0, z, s, RR(0, 6), pick(PT), s * RR(0.9, 1.35)); A.circCol(x, z, 0.3 * s); solid(x, z, 2.1); });
    scatter('deepwood', 170, 3, false, (x, z) => { const ry = RR(0, 3.14), s = RR(0.8, 1.3), c = Math.cos(ry), sn = Math.sin(ry); B.put('log', x, 0, z, s, ry, pick(['#3a2e24', '#44382c', '#2e2a22'])); for (const t of [-1.5, 0, 1.5]) A.circCol(x + c * t * s, z - sn * t * s, 0.45 * s); solid(x, z, 3.5);
      for (let i = 0; i < 3; i++) if (rnd() < 0.6) B.put('mush', x + c * RR(-2, 2) + RR(-0.4, 0.4), 0, z - sn * RR(-2, 2) + RR(-0.4, 0.4), RR(0.8, 1.4), RR(0, 6)); });
    scatter('deepwood', 130, 2.5, false, (x, z) => { const s = RR(0.9, 1.7); B.put('rock', x, -0.1, z, s, RR(0, 6), grey('#48504a'), s * RR(0.7, 1.2)); A.circCol(x, z, s * 0.8); solid(x, z, s + 1); });
    scatter('deepwood', 520, 0.8, true, (x, z) => B.put('stump', x, 0, z, RR(0.8, 1.6), RR(0, 6), pick(['#3a2e24', '#2e2a22'])));
    scatter('deepwood', 5200, 0.3, true, (x, z) => B.put('fern', x, 0, z, RR(0.7, 1.5), RR(0, 6), pick(['#2f4a30', '#3a5a34', '#26402c', '#4a5a30'])));
    scatter('deepwood', 700, 0.3, true, (x, z) => B.put('mush', x, 0, z, RR(0.7, 1.5), RR(0, 6)));
    scatter('deepwood', 600, 0.4, true, (x, z) => B.put('rock', x, -0.06, z, RR(0.15, 0.5), RR(0, 6), grey('#48504a')));
    scatter('deepwood', 170, 0.5, true, (x, z) => B.put('fog', x, RR(0.4, 0.9), z, RR(8, 16), RR(0, 6), '#8aa8b8'));
    // stepping stones where the east path fords the stream
    for (const s of A.streams || []) for (const [x, z] of s) if (roadDist(x, z) < 0.6) for (let i = 0; i < 3; i++) B.put('rock', x + RR(-1.6, 1.6), -0.12, z + RR(-1.6, 1.6), RR(0.45, 0.7), RR(0, 6), '#7a7c78', 0.25);
  }

  // =====================================================================================
  // CATHEDRAL OF ASH
  if (byId.cathedral) {
    const CS = ['#b8b4ae', '#a39f99', '#c6c2ba', '#8f8b86'];
    const NZ = -6; // nave centre line (z); nave runs x -200..-142, door on the east end
    // straight wall run split into pieces of the given heights (0 = collapsed gap with rubble)
    const run = (x0, z0, x1, z1, hs, th = 1.2, win = true) => { const n = hs.length, hor = z0 === z1;
      hs.forEach((h, i) => { const ax = x0 + (x1 - x0) * i / n, bx = x0 + (x1 - x0) * (i + 1) / n, az = z0 + (z1 - z0) * i / n, bz = z0 + (z1 - z0) * (i + 1) / n, cx = (ax + bx) / 2, cz = (az + bz) / 2, L = hor ? Math.abs(bx - ax) : Math.abs(bz - az);
        if (!h) { for (let k = 0; k < 4; k++) B.put('rubble', cx + RR(-L / 2.4, L / 2.4) * (hor ? 1 : 0.3), 0, cz + RR(-L / 2.4, L / 2.4) * (hor ? 0.3 : 1), RR(0.7, 1.3), RR(0, 6), pick(CS)); return; }
        box(S, hor ? L + 0.02 : th, h, hor ? th : L + 0.02, MT.stone, cx, 0, cz, 2); box(S, hor ? L * 0.45 : th, RR(0.4, 1.3), hor ? th : L * 0.45, MT.stone, cx + (hor ? RR(-L / 4, L / 4) : 0), h, cz + (hor ? 0 : RR(-L / 4, L / 4)), 2);
        if (win && h > 5.5) rbox(S, hor ? 1.0 : th + 0.12, 2.8, hor ? th + 0.12 : 1.0, MT.dark, cx, 3.4, cz);
        if (h > 6) { const o = hor ? [0, (cz < NZ ? -1 : 1) * (th / 2 + 0.5)] : [(cx < -181 ? -1 : 1) * (th / 2 + 0.5), 0]; box(S, hor ? 1.1 : 1.0, h * 0.7, hor ? 1.0 : 1.1, MT.stone, ax + (bx - ax) * 0.02 + o[0], 0, az + (bz - az) * 0.02 + o[1], 2); }
        if (hor) A.boxCol(Math.min(ax, bx), Math.max(ax, bx), cz - th / 2, cz + th / 2); else A.boxCol(cx - th / 2, cx + th / 2, Math.min(az, bz), Math.max(az, bz)); }); };
    run(-200, -16.6, -187, -16.6, [8, 9.5]); run(-175, -16.6, -142, -16.6, [9, 3, 8.5, 0, 6, 9]);
    run(-200, 4.6, -187, 4.6, [9, 2.5]); run(-175, 4.6, -142, 4.6, [7, 0, 9, 8, 3.5, 6]);
    run(-187, -28, -187, -17.2, [7, 8]); run(-175, -28, -175, -17.2, [8.5, 4]); run(-187.6, -28, -174.4, -28, [9, 9.5]);
    run(-187, 5.2, -187, 16, [7, 5]); run(-175, 5.2, -175, 16, [3, 8]); run(-187.6, 16, -174.4, 16, [2.2, 0]);
    run(-142, -17.2, -142, -10.4, [10.5], 1.4); run(-142, -1.6, -142, 5.2, [6.5], 1.4, false);
    for (const z of [-10.4, -1.6]) { box(S, 1.8, z < NZ ? 12 : 8.5, 1.8, MT.stone, -142, 0, z, 2); A.circCol(-142, z, 1.1); }
    rbox(S, 1.5, 1.4, 5.2, MT.stone, -142, 9.4, -8.0, 0.16, 0, 0, 2); rbox(S, 1.4, 1.2, 3.4, MT.stone, -139.4, 0.55, -3.4, 0.1, 0.5, 0.2, 2); A.circCol(-139.4, -3.4, 1.3);
    // apse
    for (let i = 0; i < 7; i++) { const a = Math.PI / 2 + (i + 0.5) / 7 * Math.PI, x = -200 + Math.cos(a) * 10.6, z = NZ + Math.sin(a) * 10.6, h = [6, 8.5, 10, 10.5, 9.5, 7, 4.5][i];
      rbox(S, 1.2, h, 4.9, MT.stone, x, h / 2, z, 0, -a, 0, 2); if (h > 8) rbox(S, 1.34, 3, 1.0, MT.dark, x, 4, z, 0, -a, 0); for (const t of [-1.6, 0, 1.6]) A.circCol(x - Math.sin(a) * t, z + Math.cos(a) * t, 0.95); }
    // towers
    box(S, 7, 15, 7, MT.stone, -146.5, 0, 9.5, 2); box(S, 7.6, 0.6, 7.6, MT.stone, -146.5, 10, 9.5, 2); for (const [dx, dz, h] of [[-2.5, -2.5, 3], [2.5, -2.5, 1.2], [-2.5, 2.5, 2], [0, 2.8, 0.8]]) box(S, 1.6, h, 1.4, MT.stone, -146.5 + dx, 15, 9.5 + dz, 2);
    rbox(S, 1.2, 3, 0.2, MT.dark, -146.5, 11.5, 13.05); rbox(S, 0.2, 3, 1.2, MT.dark, -142.95, 11.5, 9.5); A.boxCol(-150, -143, 6, 13);
    box(S, 7, 3.4, 7, MT.stone, -146.5, 0, -21.5, 2); box(S, 3, 2.2, 2.4, MT.stone, -148, 3.4, -23, 2); A.boxCol(-150, -143, -25, -18);
    for (let i = 0; i < 14; i++) B.put('rubble', -146 + RR(-7, 8), 0, -24 + RR(-7, 4), RR(0.9, 2), RR(0, 6), pick(CS));
    { const bell = mesh(new THREE.CylinderGeometry(0.7, 1.5, 2.1, 10, 1, true), MT.bronze, -137.5, 0.95, 12.5); bell.material.side = THREE.DoubleSide; bell.rotation.set(1.2, 0.5, 0.2); S.add(bell); A.circCol(-137.5, 12.5, 1.4); }
    // floors (cut around the crypt stair)
    const floor = (x0, z0, x1, z1, y = 0.025) => { const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (x1 - x0) / 3.5, uv.getY(i) * (z1 - z0) / 3.5); const m = mesh(g, MT.floor, (x0 + x1) / 2, y, (z0 + z1) / 2, false, true); m.rotation.x = -Math.PI / 2; S.add(m); };
    floor(-200, -16, -141.3, 4); floor(-186.4, -27.4, CRYPT.x0, -16); floor(CRYPT.x1, -27.4, -175.6, -16); floor(CRYPT.x0, CRYPT.z1, CRYPT.x1, -16); floor(-186.4, 4, -175.6, 15.4);
    { const g = new THREE.CircleGeometry(10, 20, Math.PI / 2, Math.PI); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 20 / 3.5, uv.getY(i) * 20 / 3.5); const m = mesh(g, MT.floor, -200, 0.025, NZ, false, true); m.rotation.x = -Math.PI / 2; S.add(m); }
    // crypt stair (real hole in the ground; walled off by colliders until something uses it)
    { const { x0, x1, z0, z1 } = CRYPT, w = x1 - x0; for (let i = 0; i < 8; i++) box(S, w, 0.4, (z1 - z0) / 8 + 0.02, MT.stoneLow, (x0 + x1) / 2, -0.4 * (i + 1), z1 - (i + 0.5) * (z1 - z0) / 8, 1.5);
      box(S, 0.3, 3.4, z1 - z0, MT.stoneLow, x0 - 0.15, -3.4, (z0 + z1) / 2, 1.5); box(S, 0.3, 3.4, z1 - z0, MT.stoneLow, x1 + 0.15, -3.4, (z0 + z1) / 2, 1.5); box(S, w + 0.6, 3.4, 0.3, MT.dark, (x0 + x1) / 2, -3.4, z0 - 0.15);
      for (const x of [x0 - 0.35, x1 + 0.35]) box(S, 0.7, 2.6, 0.7, MT.stone, x, 0, z0 + 0.2, 1.5); box(S, w + 1.4, 0.7, 0.9, MT.stone, (x0 + x1) / 2, 2.6, z0 + 0.2, 1.5);
      rbox(S, 0.2, 0.25, 0.2, MT.flame, x1 + 0.35, 1.9, z0 + 0.75); A.light(x1, 1.6, z0 + 1.4, '#c8a0ff', 16, 9, { flicker: true });
      A.boxCol(x0 - 0.5, x1 + 0.5, z0 - 0.3, z1 + 0.3); A.crypt = { x: (x0 + x1) / 2, z: z1 + 1.2 }; }
    // columns
    for (const z of [-11.6, -0.4]) for (const x of [-148.5, -155.5, -162.5, -169.5, -193]) { const t = rnd(), c = pick(CS);
      if (t < 0.45) { B.put('column', x, 0, z, 1, 0, c); A.circCol(x, z, 0.8); } else if (t < 0.8) { B.put('colStub', x, 0, z, 1, RR(0, 6), c); A.circCol(x, z, 0.8); }
      else { const ry = RR(-0.5, 0.5) + (z < NZ ? 1.2 : -1.2); B.put('colStub', x, 0, z, 1, 0, c, 0.5); B.put('colFallen', x + Math.sin(ry) * 0.5 + 0.4, 0, z + (z < NZ ? 3 : -3), 1, ry, c); A.circCol(x, z, 0.8); for (const k of [-1.3, 1.1]) A.circCol(x + 0.4 + Math.cos(ry) * k, z + (z < NZ ? 3 : -3) - Math.sin(ry) * k, 0.7); } }
    // altar, braziers
    box(S, 1.6, 1.15, 3.4, MT.stone, -204, 0, NZ, 1.5); box(S, 2.6, 0.25, 4.4, MT.stone, -204, 0, NZ, 1.5); A.boxCol(-205.3, -202.7, NZ - 2.2, NZ + 2.2); rbox(S, 0.3, 3.6, 0.3, MT.stone, -206.6, 2.0, NZ, 0, 0, 0.12); rbox(S, 0.3, 0.3, 1.5, MT.stone, -206.7, 3.0, NZ);
    for (let i = 0; i < 7; i++) B.put('candle', -204 + RR(-0.5, 0.5), 1.26, NZ + RR(-1.4, 1.4), 1, 0, null, RR(0.6, 1.5)); A.light(-203, 2.2, NZ, '#c8a0ff', 30, 14, { flicker: true });
    for (const [x, z] of [[-150, -14.2], [-150, 2.2], [-171, -14.2], [-171, 2.2], [-192, -14.2], [-192, 2.2]]) { S.add(mesh(new THREE.CylinderGeometry(0.5, 0.2, 0.5, 7), MT.bronze, x, 1.15, z)); box(S, 0.14, 0.95, 0.14, MT.dark, x, 0, z); rbox(S, 0.5, 0.35, 0.5, MT.flame, x, 1.5, z, 0, 0.6, 0); A.circCol(x, z, 0.4); A.light(x, 1.9, z, '#ff8a3a', 24, 11, { flicker: true }); }
    for (let i = 0; i < 26; i++) { const x = RR(-198, -144), z = RR(-15, 3); if (Math.hypot(x + 181, z - NZ) > 8 && free(x, z, 1)) B.put('rubble', x, 0, z, RR(0.7, 1.6), RR(0, 6), pick(CS)); }
    for (const [x, z, ry, rx] of [[-153, -5, 0.5, 0.22], [-164, -9, -0.9, 0.3]]) { rbox(S, 0.45, 0.45, 9, MT.char, x, 1.3, z, rx, ry, 0, 1); A.circCol(x + Math.sin(ry) * 3.4, z + Math.cos(ry) * 3.4, 0.6); }
    solidBox(-212, -30, -138, 18, 2);
    // processional statues along the road from the gate
    for (let x = -96; x > -134; x -= 7.5) for (const sd of [-1, 1]) { const z = 3.4 - (x + 96) * -0.2 * -1 + sd * 4.6, zz = (x > -110 ? 5 + (x + 88) * 0.18 : 1 + (x + 110) * 0.28) + sd * 4.8; void z;
      if (rnd() < 0.55) { B.put('statue', x, 0, zz, 1, sd > 0 ? Math.PI : 0, pick(CS)); A.circCol(x, zz, 0.8); } else { B.put('statueFallen', x, 0, zz, 1, RR(0, 6), pick(CS)); A.circCol(x, zz, 0.7); } solid(x, zz, 2); }
    // graveyard terraces: low retaining walls with gaps, rows of graves between
    const WALLS = [[24, -214, -150], [46, -214, -124], [68, -214, -112], [92, -214, -118], [-44, -214, -140], [-66, -214, -128], [-88, -214, -120], [-110, -214, -130]];
    for (const [z, xa, xb] of WALLS) { let x = xa; while (x < xb) { const L = RR(5, 10), x1 = Math.min(xb, x + L); let ok = true; for (let t = x; t <= x1; t += 1) if (roadDist(t, z) < 1.6) ok = false;
        if (ok && rnd() < 0.86) { box(S, x1 - x, RR(0.75, 1.0), 0.8, MT.stoneLow, (x + x1) / 2, 0, z, 1.5); A.boxCol(x, x1, z - 0.4, z + 0.4); if (rnd() < 0.3) B.put('rubble', x1 + 1, 0, z + RR(-0.5, 0.5), 1, RR(0, 6), pick(CS)); solidBox(x, z, x1, z, 0.6); }
        else if (ok) for (let k = 0; k < 3; k++) B.put('block', x + RR(0, x1 - x), k === 0 ? 0 : -0.1, z + RR(-0.5, 0.9), RR(0.6, 0.9), RR(0, 3), pick(CS));
        x = x1 + (rnd() < 0.25 ? RR(2.5, 4) : 0); } }
    const bands = [[24, 46], [46, 68], [68, 92], [92, 114], [-66, -44], [-88, -66], [-110, -88], [-127, -110]];
    for (const [za, zb] of bands) for (const fz of [0.22, 0.5, 0.78]) for (let x = -212; x < -100; x += 2.7) { const z = za + (zb - za) * fz + RR(-0.5, 0.5), gx = x + RR(-0.4, 0.4);
      if (rnd() < 0.4 || !inArea(byId.cathedral.area, gx, z) || !free(gx, z, 1.2)) continue; const k = pick(['grave1', 'grave1', 'grave2', 'grave3', 'grave4', 'grave4']);
      B.put(k, gx, 0, z, RR(0.9, 1.25), Math.PI / 2 + RR(-0.25, 0.25), pick(CS), RR(0.8, 1.2), RR(-0.12, 0.12), RR(-0.1, 0.1)); if (k === 'grave2' || k === 'grave3') A.circCol(gx, z, 0.3); }
    for (const [x, z] of [[-190, 35], [-160, 58], [-202, 80], [-140, 104], [-196, -55], [-172, -77], [-206, -99], [-150, -120]]) { if (!free(x, z, 2)) continue;
      box(S, 4.2, 2.6, 3.4, MT.stone, x, 0, z, 1.5); box(S, 4.8, 0.4, 4.0, MT.stone, x, 2.6, z, 1.5); box(S, 3.4, 0.5, 2.6, MT.stone, x, 3.0, z, 1.5); rbox(S, 0.1, 1.7, 1.1, MT.dark, x + 2.12, 0.95, z); A.boxCol(x - 2.1, x + 2.1, z - 1.7, z + 1.7); solidBox(x - 2, z - 2, x + 2, z + 2, 1.2); }
    scatter('cathedral', 260, 1.8, false, (x, z) => { const s = RR(0.8, 1.5); B.put('dead', x, 0, z, s, RR(0, 6), pick(['#3a3836', '#4a4642', '#2c2a2a']), s, RR(-0.08, 0.08)); A.circCol(x, z, 0.28 * s); solid(x, z, 1.2); });
    scatter('cathedral', 700, 0.6, true, (x, z) => B.put('rubble', x, 0, z, RR(0.5, 1.3), RR(0, 6), pick(CS)));
    scatter('cathedral', 520, 0.5, true, (x, z) => B.put('ash', x, 0, z, RR(0.5, 1.4), RR(0, 6), grey(pick(['#827e78', '#6a6662', '#8e8a82']), 0.06), RR(0.4, 1.0)));
    scatter('cathedral', 1700, 0.3, true, (x, z) => B.put('tuft', x, 0, z, RR(0.7, 1.4), RR(0, 6), pick(['#6a6652', '#55523f', '#7c7860', '#44423a'])));
    scatter('cathedral', 70, 0.5, true, (x, z) => B.put('fog', x, RR(0.4, 0.8), z, RR(8, 14), RR(0, 6), '#b8b0c0'));
  }

  // =====================================================================================
  // THE PALE QUARRY
  if (byId.quarry) {
    const QS = ['#e6e0ce', '#d2ccba', '#f0ead8', '#c0baa8'];
    // pits: terraced holes cut into the ground (not walkable; the circles are the colliders)
    for (const p of pits) { const L = [[1, -0.02], [0.8, -1.6], [0.6, -3.2], [0.42, -4.8]], pos = [], col = [], n = p.out.length;
      const quad = (a, b, c, d, k) => { for (const v of [a, b, c, a, c, d]) { pos.push(...v); _c.set('#b9b3a2').multiplyScalar(k * (0.92 + rnd() * 0.16)); col.push(_c.r, _c.g, _c.b); } };
      const pt = (i, s, y) => { const [x, z] = p.out[i % n]; return [p.cx + x * s, y, p.cz + z * s]; };
      for (let l = 0; l < L.length - 1; l++) for (let i = 0; i < n; i++) { const [s0, y0] = L[l], [s1, y1] = L[l + 1];
        quad(pt(i, s0, y0), pt(i + 1, s0, y0), pt(i + 1, s0, y1), pt(i, s0, y1), 0.5 - l * 0.08); quad(pt(i, s0, y1), pt(i + 1, s0, y1), pt(i + 1, s1, y1), pt(i, s1, y1), 0.8 - l * 0.17); }
      const [sl, yl] = L[L.length - 1]; for (let i = 0; i < n; i++) { quad(pt(i, sl, yl), pt(i + 1, sl, yl), pt(i + 1, sl, yl - 1.4), pt(i, sl, yl - 1.4), 0.26); for (const v of [[p.cx, yl - 1.4, p.cz], pt(i + 1, sl, yl - 1.4), pt(i, sl, yl - 1.4)]) { pos.push(...v); _c.set('#3c4a48'); col.push(_c.r, _c.g, _c.b); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
      const m = new THREE.Mesh(g, std({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, roughness: 0.95 })); m.receiveShadow = true; m.userData.noMerge = true; R.add(m);
      for (const [x, z, r] of p.circles) { A.circCol(x, z, r + 0.25); solid(x, z, r + 2.2); }
      for (let i = 0; i < n; i += 2) if (rnd() < 0.5) { const [x, , z] = pt(i, 1.06 + rnd() * 0.06, 0); B.put('block', x, 0, z, RR(0.5, 0.9), RR(0, 6), pick(QS)); } }
    // rock ridges closing the quarry off from the fields and the wood, open at the two gates
    const ridge = (ax, az, bx, bz, gate) => { const L = Math.hypot(bx - ax, bz - az), hor = az === bz; let s0 = null;
      const flush = (t) => { if (s0 == null) return; if (hor) A.boxCol(ax + s0 - 1, ax + t + 1, az - 1.6, az + 1.6); else A.boxCol(ax - 1.6, ax + 1.6, az + s0 - 1, az + t + 1); s0 = null; };
      for (let t = 0; t <= L; t += 2.6) { const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L; if (Math.hypot(x - gate[0], z - gate[1]) < 5.2) { flush(t - 2.6); continue; } if (s0 == null) s0 = t;
        const s = RR(2.1, 3.4); B.put('cliff', x + RR(-0.5, 0.5), -0.3, z + RR(-0.5, 0.5), s, RR(0, 6), grey('#bdb7a6', 0.08), s * RR(0.7, 1.2)); if (rnd() < 0.4) B.put('cliff', x + RR(-2, 2), -0.2, z + RR(-2, 2), RR(1, 1.6), RR(0, 6), grey('#a9a392', 0.08)); }
      flush(L); solidBox(Math.min(ax, bx) - 1, Math.min(az, bz) - 1, Math.max(ax, bx) + 1, Math.max(az, bz) + 1, 3); };
    ridge(96, -92, 218, -92, [160, -92]); ridge(96, -214, 96, -92, [96, -150]);
    for (const [x, z, hor] of [[160, -93, true], [97, -150, false]]) { for (const sd of [-1, 1]) { const px = x + (hor ? sd * 4.2 : 0), pz = z + (hor ? 0 : sd * 4.2); box(S, 1.5, 4.6, 1.5, MT.pale, px, 0, pz, 1.5); box(S, 1.9, 0.5, 1.9, MT.pale, px, 4.6, pz, 1.5); A.circCol(px, pz, 1.0); }
      rbox(S, hor ? 9.6 : 0.4, 0.4, hor ? 0.4 : 9.6, MT.wood, x, 5.3, z, 0, 0, hor ? 0.03 : 0, 1); rbox(S, 0.06, 1.4, 0.06, MT.rope, x + (hor ? 1.5 : 0), 4.5, z + (hor ? 0 : 1.5)); B.put('bones', x + (hor ? -6 : 2), 0, z + (hor ? 3 : -6.5), 1.6, RR(0, 6)); }
    sign(156.4, -88.6, 'The Pale Quarry', 'Kingsmere stone. Shifts ended the day the diggers broke into the old ossuary.', 0.8); sign(92.6, -146.4, 'The Pale Quarry', 'A tally of cut blocks, then a tally of the missing. The second is longer.', 2.2);
    // stepped quarry faces along the north and east world edge
    const face = (hor) => { for (let t = 92; t < Wd + 26;) { const L = RR(9, 17); for (let k = 0; k < 4; k++) { const d = Wd - 3.5 + k * 6 + RR(-0.6, 0.6), h = 1.8 + k * 2.3 + RR(-0.3, 0.3), dep = 7.5;
          if (hor) box(S, L + 0.05, h, dep, MT.paleLow, Math.min(t + L / 2, 260), 0, -(d + dep / 2), 2.5); else box(S, dep, h, L + 0.05, MT.paleLow, d + dep / 2, 0, -Math.min(t + L / 2, 260), 2.5); }
        t += L; } };
    face(true); face(false);
    // ossuary breach in the north face, and the bone pit (third pit, its ledges heaped with the dug-up dead)
    { const x = 150, z = -214.6; box(S, 7, 4.2, 2.4, MT.pale, x, 0, z - 1.1, 2); rbox(S, 3.4, 3.2, 0.3, MT.dark, x, 1.6, z + 0.12); for (const sd of [-1, 1]) box(S, 0.7, 3.4, 0.7, MT.pale, x + sd * 2.1, 0, z + 0.4, 1.5); box(S, 5.4, 0.7, 0.9, MT.pale, x, 3.4, z + 0.4, 1.5);
      for (let i = 0; i < 9; i++) B.put('bones', x + RR(-3.5, 3.5), 0, z + 1.5 + RR(0, 5) * (1 - Math.abs(i - 4) / 6), RR(0.9, 2.0), RR(0, 6)); rbox(S, 0.2, 0.25, 0.2, MT.flame, x + 2.1, 3.0, z + 0.9); A.light(x, 2.2, z + 2.4, '#c8a0ff', 30, 13, { flicker: true }); A.circCol(x - 2.1, z + 0.5, 0.6); A.circCol(x + 2.1, z + 0.5, 0.6); solid(x, z + 2, 5); }
    { const p = pits[2]; for (let i = 0; i < 46; i++) { const a = RR(0, 6.28), lv = Math.floor(rnd() * 3), sc = [0.9, 0.7, 0.5][lv] + RR(-0.07, 0.07), o = p.out[Math.floor(a / 6.2832 * p.out.length) % p.out.length]; B.put('bones', p.cx + o[0] * sc, [-1.6, -3.2, -4.8][lv], p.cz + o[1] * sc, RR(1.2, 2.4), RR(0, 6)); } A.light(p.cx, -1, p.cz, '#c8a0ff', 26, 16, {}); }
    // cranes, scaffolds, sheds
    const crane = (x, z, rot) => { const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; S.add(g);
      box(g, 3.4, 0.3, 2.6, MT.wood, 0, 0, 0, 1); box(g, 0.35, 7.5, 0.35, MT.wood, 0, 0.3, 0, 1); rbox(g, 0.28, 7, 0.28, MT.wood, 1.9, 7.2, 0, 0, 0, -1.05, 1); rbox(g, 0.2, 4.4, 0.2, MT.wood, -1.0, 2.4, 0, 0, 0, 0.5, 1); rbox(g, 0.2, 4.4, 0.2, MT.wood, 0, 2.4, 0.9, 0.45, 0, 0, 1);
      const wh = mesh(new THREE.TorusGeometry(1.5, 0.14, 5, 14), MT.wood, -1.4, 1.8, -0.9); g.add(wh); rbox(g, 0.12, 3, 0.12, MT.wood, -1.4, 1.8, -0.9); rbox(g, 3, 0.12, 0.12, MT.wood, -1.4, 1.8, -0.9);
      rbox(g, 0.05, 5.2, 0.05, MT.rope, 4.9, 6.3, 0); box(g, 1.3, 0.9, 1.0, MT.pale, 4.9, 2.8, 0, 1.2);
      A.circCol(x, z, 1.7); solid(x, z, 5); };
    crane(147, -168.5, -0.6); crane(175.5, -191, 0.5); crane(137, -107.5, -1.0); crane(206, -131, 2.2);
    const scaffold = (x, z, w, d) => { for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(S, 0.2, 5.4, 0.2, MT.wood, x + sx * w / 2, 0, z + sz * d / 2, 1);
      for (const y of [2.3, 4.6]) box(S, w + 0.5, 0.12, d + 0.5, MT.wood, x, y, z, 1); rbox(S, 0.1, Math.hypot(w, 2.3), 0.1, MT.wood, x, 1.15, z + d / 2, 0, 0, Math.atan2(w, 2.3), 1); rbox(S, 0.1, Math.hypot(w, 2.3), 0.1, MT.wood, x, 3.45, z - d / 2, 0, 0, -Math.atan2(w, 2.3), 1);
      rbox(S, 0.6, 5, 0.08, MT.wood, x + w / 2 + 0.3, 2.3, z, 0, 0, -0.14, 0.4); for (const sx of [-1, 1]) for (const sz of [-1, 1]) A.circCol(x + sx * w / 2, z + sz * d / 2, 0.3); solid(x, z, Math.max(w, d) / 2 + 2); };
    scaffold(150, -139, 5, 3); scaffold(203, -208, 6, 3); scaffold(109, -197, 3, 5); scaffold(211, -110, 3, 6); scaffold(168, -158, 4, 3);
    { const x = 167, z = -142; box(S, 5, 0.25, 4, MT.woodLow, x, 0, z, 1); for (const [px, pz] of [[-2.3, -1.8], [2.3, -1.8], [-2.3, 1.8], [2.3, 1.8]]) { box(S, 0.2, 2.6, 0.2, MT.wood, x + px, 0, z + pz, 1); A.circCol(x + px, z + pz, 0.25); } rbox(S, 5.6, 0.14, 4.8, MT.wood, x, 2.8, z, 0.14, 0, 0, 1); buildMedievalProp(AR, { t: 'barrel', x: x - 1.4, z: z - 1 }); buildMedievalProp(AR, { t: 'crate', x: x + 1.2, z: z - 0.9 }); solid(x, z, 4.5); }
    buildMedievalProp(AR, { t: 'cart_broken', x: 152, z: -124, rot: 1.9 }); buildMedievalProp(AR, { t: 'cart', x: 176, z: -144.5, rot: 0.3 }); solid(152, -124, 2.5); solid(176, -144.5, 2.5);
    // stacks of cut blocks, bone heaps
    scatter('quarry', 150, 2.2, false, (x, z) => { const ry = RR(0, 3), n = 1 + Math.floor(rnd() * 3), c = Math.cos(ry), s = Math.sin(ry); for (let l = 0; l < n; l++) for (const o of l < n - 1 || rnd() < 0.5 ? [-0.65, 0.65] : [0]) B.put('block', x + c * o, l * 0.7, z - s * o, 1, ry + RR(-0.06, 0.06), pick(QS)); A.circCol(x, z, 1.15); solid(x, z, 2.6); });
    scatter('quarry', 110, 2, false, (x, z) => { const s = RR(1.2, 2.6); B.put('bones', x, 0, z, s, RR(0, 6), null, s * RR(0.7, 1.1)); if (s > 1.7) A.circCol(x, z, s * 0.55); solid(x, z, s + 1); });
    scatter('quarry', 260, 0.6, true, (x, z) => B.put('bones', x, -0.05, z, RR(0.35, 0.8), RR(0, 6), null, RR(0.3, 0.6)));
    scatter('quarry', 900, 0.4, true, (x, z) => B.put('rubble', x, 0, z, RR(0.5, 1.4), RR(0, 6), pick(QS)));
    scatter('quarry', 500, 0.4, true, (x, z) => B.put('rock', x, -0.05, z, RR(0.15, 0.55), RR(0, 6), grey('#c8c2b0', 0.08)));
    scatter('quarry', 420, 0.3, true, (x, z) => B.put('tuft', x, 0, z, RR(0.6, 1.2), RR(0, 6), pick(['#8a866a', '#77735c'])));
    for (const [x, z] of [[158, -146], [163, -153], [148, -154]]) { box(S, 0.14, 1.9, 0.14, MT.dark, x, 0, z); rbox(S, 0.24, 0.3, 0.24, MT.flame, x, 2.0, z); A.circCol(x, z, 0.2); A.light(x, 2.3, z, '#ff8a3a', 22, 10, { flicker: true, street: true }); }
  }

  // ---- belt between the village and the regions: scattered trees so the old tree ring blends out ----
  for (let i = 0; i < 520; i++) { const x = RR(-86, 86), z = RR(-86, 86), m = Math.max(Math.abs(x), Math.abs(z)); if (m < 63 || regionAt(x, z) || !free(x, z, 2.2)) continue;
    if (A.colliders.some((c) => c.t === 'c' && Math.hypot(c.x - x, c.z - z) < c.r + 1.5)) continue;
    const s = RR(0.9, 1.6); B.put(z < -20 || rnd() < 0.3 ? 'pine' : 'tree', x, 0, z, s, RR(0, 6), null, s * RR(0.9, 1.2)); A.circCol(x, z, 0.32 * s); solid(x, z, 1.8); }
  for (let i = 0; i < 1500; i++) { const x = RR(-90, 90), z = RR(-90, 90), m = Math.max(Math.abs(x), Math.abs(z)); if (m < 80 || regionAt(x, z) || !free(x, z, 0.4, true)) continue; B.put(rnd() < 0.7 ? 'tuft' : 'bush', x, 0, z, RR(0.6, 1.2), RR(0, 6), pick(['#4a6a3a', '#3a5530', '#5a7040'])); }

  // ---- world edge: cliffs and dense growth outside the collider wall (themed by the region they border) ----
  for (let side = 0; side < 4; side++) for (let t = -Wd - 34; t <= Wd + 34; t += 3.1) {
    const at = (d) => { const o = Wd + d; return side === 0 ? [t, -o] : side === 1 ? [o, t] : side === 2 ? [t, o] : [-o, t]; };
    const tc = Math.max(-Wd + 2, Math.min(Wd - 2, t)), [ix, iz] = side === 0 ? [tc, -Wd + 2] : side === 1 ? [Wd - 2, tc] : side === 2 ? [tc, Wd - 2] : [-Wd + 2, tc], id = regionAt(ix, iz)?.id;
    if (id === 'quarry') continue; const P = pal(id);
    for (const [d, s0, s1] of [[3.6, 3.0, 4.4], [10.5, 4.6, 6.4], [19, 6, 8.5]]) { const [x, z] = at(d + RR(-1.2, 1.2)), s = RR(s0, s1); B.put('cliff', x, -0.2 * s, z, s, RR(0, 6), grey(P.cliff, 0.1), s * RR(0.8, 1.25)); }
    for (let k = 0; k < 2; k++) { const [x, z] = at(RR(0.3, 7)), s = RR(1.3, 2.3);
      if (id === 'deepwood') B.put('pineDark', x, 0, z, s, RR(0, 6), null, s * 1.2); else if (id === 'mire') B.put('dead', x, 0, z, s, RR(0, 6), '#4e463a', s, RR(-0.15, 0.15));
      else if (id === 'ashen') { if (k) B.put('dead', x, 0, z, s, RR(0, 6), '#1e1c1c'); } else if (id === 'cathedral') { if (k) B.put('dead', x, 0, z, s, RR(0, 6), '#3a3836'); } else B.put('pine', x, 0, z, s, RR(0, 6)); }
    if (id === 'mire') for (let k = 0; k < 2; k++) { const [x, z] = at(RR(-2.5, 1)); B.put('reeds', x, 0, z, RR(1, 1.6), RR(0, 6)); }
  }

  const bi = B.build(); const mi = mergeStatic(S);
  A.regions = regions; A.regionAt = regionAt; A.regionInfo = { instanced: bi, merged: mi, roads: ROADS.length, pools: pools.length };
  return A;
}

// Region colour map (RGBA, alpha = how much the region replaces the village meadow), drawn once on a canvas.
function paintGround(regions, { ROADS, FIELDS, pools, pits, rng: r }) {
  const N = 2048, k = N / (2 * EXT), cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d');
  const X = (x) => (x + EXT) * k, RR = (a, b) => a + r() * (b - a), pick = (a) => a[Math.floor(r() * a.length)];
  const far = (v) => (Math.abs(v) >= WORLD ? Math.sign(v) * (EXT + 40) : v); // region edges on the world border run out to the ground edge
  const path = (c, pts, ext) => { c.beginPath(); pts.forEach(([x, z], i) => { const a = X(ext ? far(x) : x), b = X(ext ? far(z) : z); i ? c.lineTo(a, b) : c.moveTo(a, b); }); };
  const off = document.createElement('canvas'); off.width = off.height = N; const o = off.getContext('2d');
  for (const reg of regions) { const P = PAL[reg.id] || DEF_PAL, a = reg.area; o.fillStyle = P.base;
    if (a.type === 'circle') { o.beginPath(); o.arc(X(a.x), X(a.z), a.r * k, 0, 7); } else { path(o, a.pts, true); o.closePath(); } o.fill(); o.strokeStyle = P.base; o.lineWidth = 3; o.stroke(); }
  g.filter = 'blur(22px)'; g.drawImage(off, 0, 0); g.filter = 'none';
  // keep full strength away from the borders
  g.globalCompositeOperation = 'source-atop';
  const blob = (x, z, rad, col, al) => { const gr = g.createRadialGradient(X(x), X(z), 0, X(x), X(z), rad * k); _c.set(col); const rgb = `${Math.round(Math.sqrt(_c.r) * 0 + parseInt(col.slice(1, 3), 16))},${parseInt(col.slice(3, 5), 16)},${parseInt(col.slice(5, 7), 16)}`;
    gr.addColorStop(0, `rgba(${rgb},${al})`); gr.addColorStop(0.6, `rgba(${rgb},${al * 0.6})`); gr.addColorStop(1, `rgba(${rgb},0)`); g.fillStyle = gr; g.fillRect(X(x - rad), X(z - rad), rad * 2 * k, rad * 2 * k); };
  for (const reg of regions) { const P = PAL[reg.id] || DEF_PAL, a = reg.area, pts = a.type === 'circle' ? [[a.x - a.r, a.z - a.r], [a.x + a.r, a.z + a.r]] : a.pts.map(([x, z]) => [far(x), far(z)]);
    const x0 = Math.max(-EXT, Math.min(...pts.map((p) => p[0]))), x1 = Math.min(EXT, Math.max(...pts.map((p) => p[0]))), z0 = Math.max(-EXT, Math.min(...pts.map((p) => p[1]))), z1 = Math.min(EXT, Math.max(...pts.map((p) => p[1])));
    const n = Math.round((x1 - x0) * (z1 - z0) / 9);
    for (let i = 0; i < n; i++) { const x = RR(x0, x1), z = RR(z0, z1); if (!inArea(a.type === 'circle' ? a : { type: 'poly', pts }, x, z)) continue; blob(x, z, RR(1.2, i % 9 === 0 ? 10 : 4.5), pick(P.blobs), RR(0.25, 0.6)); } }
  // burnt fields: dark soil with furrows
  for (const [x0, z0, x1, z1] of FIELDS) { g.fillStyle = 'rgba(30,26,24,0.62)'; g.fillRect(X(x0), X(z0), (x1 - x0) * k, (z1 - z0) * k); g.fillStyle = 'rgba(72,60,48,0.5)'; for (let z = z0 + 0.75; z < z1; z += 1.5) g.fillRect(X(x0), X(z) - 1, (x1 - x0) * k, 2);
    for (let i = 0; i < 26; i++) blob(RR(x0, x1), RR(z0, z1), RR(1.5, 4), pick(['#1a1716', '#4a4038', '#2a2420']), 0.5); }
  // worn bed under the paths, mud around pools, pale dust around pits
  g.lineCap = g.lineJoin = 'round';
  for (const rd of ROADS) { const mid = rd.s[rd.s.length >> 1], reg = regions.find((q) => inArea(q.area, mid[0], mid[1])); if (!reg) continue; g.strokeStyle = { quarry: 'rgba(214,208,192,0.5)', cathedral: 'rgba(70,66,64,0.4)' }[reg.id] || 'rgba(26,22,18,0.4)';
    for (const w of [rd.w + 5, rd.w + 2]) { g.lineWidth = w * k; path(g, rd.s); g.stroke(); } }
  for (const p of pools) { blob(p.x, p.z, p.r * 2.0, '#1f2218', 0.85); blob(p.x, p.z, p.r * 1.5, '#2a2a1c', 0.9); }
  for (const p of pits) for (const [x, z, rad] of p.circles) { blob(x, z, rad * 1.9, '#d6d0be', 0.8); }
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.anisotropy = 4; return t;
}
