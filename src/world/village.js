// Builds the exterior village Area from data/village.json (storybook medieval).
import * as THREE from 'three';
import { T, makeMask, flowTex } from '../core/tex.js';
import { fadeable } from '../core/pixel.js';
import { Area, std, emissive, box, boxGeo, mesh, wetMats, mergeStatic } from './build.js';

const MR = [-80, -80, 160, 160];

export function buildVillage(V, reflection) {
  const A = new Area('village'); const P = A.placeholder; A.data = V;
  const mask = makeMask(512, 512); const mg = mask.g;
  const toM = (x, z) => [((x - MR[0]) / MR[2]) * 512, ((z - MR[1]) / MR[3]) * 512];
  const sc = 512 / MR[2];

  // Ground
  // painted meadow (Google Flow, same style as the painted village tiles); one repeat is about 30 m
  const gm = std({ map: flowTex('grass_paint').clone(), roughness: 0.95, color: '#c4ccb8' });
  gm.map.repeat.set(5.3, 5.3); gm.map.magFilter = THREE.LinearFilter; gm.map.needsUpdate = true; gm.userData.ground = true;
  const ground = mesh(new THREE.PlaneGeometry(160, 160), gm, 0, 0, 0, false, true); ground.rotation.x = -Math.PI / 2; P.add(ground);

  // Polyline strips (roads, stream)
  const strip = (pts, width, mat, y, tile = 2) => {
    const pos = [], uv = [], idx = []; let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x, z] = pts[i]; const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let dx = b[0] - a[0], dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const nx = -dz * width / 2, nz = dx * width / 2;
      if (i > 0) acc += Math.hypot(x - pts[i - 1][0], z - pts[i - 1][1]);
      pos.push(x + nx, y, z + nz, x - nx, y, z - nz); uv.push(0, acc / tile, width / tile, acc / tile);
      if (i > 0) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; P.add(m); return m;
  };
  const paintLine = (pts, width, color) => { mg.strokeStyle = color; mg.lineWidth = width * sc; mg.lineCap = 'round'; mg.lineJoin = 'round'; mg.beginPath(); pts.forEach(([x, z], i) => { const [a, b] = toM(x, z); i ? mg.lineTo(a, b) : mg.moveTo(a, b); }); mg.stroke(); };

  const cobM = std({ map: flowTex('cobble'), roughness: 0.55 }); wetMats.push(cobM); cobM.userData.road = true;
  const dirtM = std({ map: flowTex('dirt'), roughness: 0.85 }); dirtM.userData.dirt = true;
  for (const r of V.roads || []) {
    const cob = r.kind === 'cobble';
    strip(r.points, r.width, cob ? cobM : dirtM, cob ? 0.03 : 0.02, cob ? 1.5 : 3);
    paintLine(r.points, r.width, cob ? 'rgb(150,0,0)' : 'rgb(60,0,0)');
  }
  if (V.plaza) {
    const g = new THREE.CircleGeometry(V.plaza.radius, 28); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * V.plaza.radius, uv.getY(i) * V.plaza.radius);
    const m = mesh(g, cobM, V.plaza.x, 0.035, V.plaza.z, false, true); m.rotation.x = -Math.PI / 2; P.add(m);
    const [a, b] = toM(V.plaza.x, V.plaza.z); mg.fillStyle = 'rgb(150,0,0)'; mg.beginPath(); mg.arc(a, b, V.plaza.radius * sc, 0, 7); mg.fill();
  }
  // Stream
  const bridges = V.bridges || [];
  if (V.stream?.points?.length > 1) {
    const s = V.stream; const wM = std({ map: T.water(), color: '#3a5a70', roughness: 0.08, metalness: 0.1 }); wM.userData.water = true;
    strip(s.points, s.width, wM, 0.04, 3);
    strip(s.points, s.width + 1.2, std({ map: T.dirt(), roughness: 0.9 }), 0.015, 2);
    paintLine(s.points, s.width, 'rgb(0,0,255)');
    // banks: rocks + collision except at bridges
    for (let i = 0; i < s.points.length - 1; i++) {
      const [x0, z0] = s.points[i], [x1, z1] = s.points[i + 1]; const L = Math.hypot(x1 - x0, z1 - z0);
      for (let t = 0; t < L; t += 1.0) {
        const x = x0 + (x1 - x0) * t / L, z = z0 + (z1 - z0) * t / L;
        if (bridges.some((b) => Math.hypot(b.x - x, b.z - z) < b.length / 2 + 0.6)) continue;
        A.circCol(x, z, s.width / 2 + 0.1);
        if (((i * 31 + t * 7) | 0) % 3 === 0) { const nx = -(z1 - z0) / L, nz = (x1 - x0) / L, sd = ((t * 13) | 0) % 2 ? 1 : -1;
          P.add(mesh(new THREE.DodecahedronGeometry(0.25 + ((t * 17) % 3) * 0.1, 0), std({ color: '#5a5a5a', flatShading: true }), x + nx * sd * (s.width / 2 + 0.3), 0.1, z + nz * sd * (s.width / 2 + 0.3))); }
      }
    }
  }
  for (const b of bridges) buildBridge(A, b);
  mask.t.needsUpdate = true;
  if (reflection) {
    const mk = (ch, y) => { const o = mesh(new THREE.PlaneGeometry(160, 160), reflection.overlay(mask.t, ch, MR), 0, y, 0, false, false); o.rotation.x = -Math.PI / 2; o.renderOrder = 2; A.group.add(o); reflection.overlays.push(o); };
    mk([1, 0, 0, 0], 0.045); mk([0, 0, 1.6, 0], 0.05);
  }
  for (const b of V.buildings || []) buildHouse(A, b);
  for (const p of V.props || []) buildMedievalProp(A, p);
  // Forest ring framing the map
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2, r = 62 + ((i * 37) % 11);
    pine(A, Math.cos(a) * r, Math.sin(a) * r, 0.9 + ((i * 13) % 7) / 10, false);
  }
  A.mergeInfo = mergeStatic(P);
  const B = 59; A.boxCol(-B - 5, -B, -100, 100); A.boxCol(B, B + 5, -100, 100); A.boxCol(-100, 100, -B - 5, -B); A.boxCol(-100, 100, B, B + 5);
  return A;
}

function buildBridge(A, b) {
  const ang = (b.rot || 0) + Math.PI / 2; const g = new THREE.Group(); g.position.set(b.x, 0, b.z); g.rotation.y = ang;
  const sm = std({ map: flowTex('stone') });
  const L = b.length, W = b.width;
  for (let i = 0; i < 6; i++) { const t = i / 5 - 0.5; const h = 0.25 + Math.cos(t * Math.PI) * 0.35; box(g, W, 0.2, L / 6 + 0.05, sm, 0, h - 0.2, t * L * 0.9, 1); }
  for (const s of [-1, 1]) box(g, 0.3, 0.7, L, sm, s * (W / 2 - 0.15), 0.3, 0, 1);
  A.placeholder.add(g);
  const c = Math.cos(ang), s = Math.sin(ang);
  for (let t = -L / 2; t <= L / 2; t += 0.6) for (const sd of [-1, 1]) { const lx = sd * (W / 2 - 0.1), lz = t; A.circCol(b.x + lx * c + lz * s, b.z - lx * s + lz * c, 0.2); }
}

// ---------- Buildings ----------
const STYLE_TEX = (b) => b.style === 'stone' ? flowTex('stone') : b.style === 'timber' ? flowTex('timber') : T.stucco(b.wallColor || '#cfc4ae');

function buildHouse(A, b) {
  const g = new THREE.Group(); A.placeholder.add(g);
  const mats = []; const F = (m) => { fadeable(m); mats.push(m); return m; };
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
  const floorH = 2.8, floors = b.floors || 1, H = floors * floorH + (b.type === 'chapel' ? 2.5 : 0) + (b.type === 'barn' ? 1.5 : 0);
  const wallM = F(std({ map: STYLE_TEX(b), roughness: 0.92, color: b.style === 'plaster' ? '#ffffff' : new THREE.Color(b.wallColor || '#ffffff').lerp(new THREE.Color('#ffffff'), 0.75) }));
  const baseM = F(std({ map: flowTex('stone'), roughness: 0.95, color: '#a8a4a0' }));
  const tile = b.style === 'timber' ? 2.6 : 2;
  box(g, b.w, 0.6, b.d, baseM, b.x, 0, b.z, 1.5);
  if (b.style === 'timber' && floors > 1) {
    box(g, b.w, floorH - 0.6, b.d, wallM, b.x, 0.6, b.z, tile);
    box(g, b.w + 0.5, H - floorH, b.d + 0.5, wallM, b.x, floorH, b.z, tile); // jettied upper floor
    box(g, b.w + 0.6, 0.22, b.d + 0.6, F(std({ color: b.timberColor || '#4a3424' })), b.x, floorH - 0.1, b.z);
  } else box(g, b.w, H - 0.6, b.d, wallM, b.x, 0.6, b.z, tile);
  // Roof
  const roofTex = b.type === 'barn' || b.type === 'mill' ? flowTex('thatch') : flowTex('roof');
  const rm = F(std({ map: roofTex, roughness: 0.85, color: new THREE.Color(b.roofColor || '#ffffff').lerp(new THREE.Color('#ffffff'), 0.7) }));
  const ridgeX = b.w >= b.d; const span = ridgeX ? b.d : b.w, len = ridgeX ? b.w : b.d;
  const rise = span * (b.type === 'chapel' ? 0.75 : 0.62), half = span / 2 + 0.6, ang = Math.atan2(rise, span / 2), sl = half / Math.cos(ang);
  const top = H + (b.style === 'timber' && floors > 1 ? 0.25 : 0);
  for (const sgn of [-1, 1]) {
    const slab = mesh(boxGeo(ridgeX ? len + 0.8 : 0.2, ridgeX ? 0.2 : sl, ridgeX ? sl : len + 0.8, 1), rm, b.x, top + rise / 2, b.z);
    if (ridgeX) { slab.geometry = boxGeo(len + 0.8, 0.2, sl, 1); slab.position.z = b.z + sgn * half / 2; slab.rotation.x = sgn * ang; }
    else { slab.geometry = boxGeo(sl, 0.2, len + 0.8, 1); slab.position.x = b.x + sgn * half / 2; slab.rotation.z = -sgn * ang; }
    g.add(slab);
  }
  const tri = new THREE.Shape([new THREE.Vector2(-span / 2, 0), new THREE.Vector2(span / 2, 0), new THREE.Vector2(0, rise)]);
  const gable = mesh(new THREE.ExtrudeGeometry(tri, { depth: len - 0.04, bevelEnabled: false }), wallM, 0, top, 0);
  if (ridgeX) { gable.rotation.y = Math.PI / 2; gable.position.set(x0 + 0.02, top, b.z); } else { gable.position.set(b.x, top, z0 + 0.02); }
  g.add(gable);
  if (b.chimney) box(g, 0.7, rise + 1.2, 0.7, F(std({ map: T.stone('#6a5a52') })), b.x + (ridgeX ? b.w * 0.28 : span * 0.22), top, b.z + (ridgeX ? -span * 0.18 : b.d * 0.28), 1);
  // Chapel bell tower / watchtower top
  if (b.type === 'chapel') {
    const tx = ridgeX ? x1 - 1.6 : b.x, tz = ridgeX ? b.z : z1 - 1.6;
    box(g, 2.6, H + rise + 2.5, 2.6, F(std({ map: T.stone('#9a948a') })), tx, 0, tz, 1.5);
    const spire = mesh(new THREE.ConeGeometry(2.1, 4.5, 4), rm, tx, H + rise + 2.5 + 2.25, tz); spire.rotation.y = Math.PI / 4; g.add(spire);
    g.add(mesh(new THREE.CircleGeometry(0.6, 12), emissive('#ffcf7a', 1.6), tx, H + rise + 0.8, tz + 1.31, false, false));
  }
  if (b.type === 'watchtower') {
    box(g, b.w + 1, 0.3, b.d + 1, F(std({ map: T.planks('#5a4030') })), b.x, H, b.z);
    const sp = mesh(new THREE.ConeGeometry(Math.max(b.w, b.d) * 0.8, 2.4, 4), rm, b.x, H + 2.9, b.z); sp.rotation.y = Math.PI / 4; g.add(sp);
    A.light(b.x, H + 1.2, b.z, '#ff9a4a', 30, 14, { flicker: true });
  }
  if (b.type === 'mill') { const wheel = mesh(new THREE.CylinderGeometry(2.2, 2.2, 0.5, 12), F(std({ map: T.planks('#5a4030') })), ridgeX ? x1 + 0.4 : b.x, 1.6, ridgeX ? b.z : z1 + 0.4); wheel.rotation.z = Math.PI / 2; if (!ridgeX) wheel.rotation.set(Math.PI / 2, 0, 0); g.add(wheel); wheel.userData.noMerge = true; A.spinners = (A.spinners || []).concat([{ m: wheel, ax: ridgeX ? 'x' : 'y', v: 0.6 }]); }
  // Windows with shutters + flower boxes
  const winOn = F(emissive('#ffb96a', 1.15)), winOff = F(std({ color: '#1a1e28', roughness: 0.3 }));
  const shutM = F(std({ color: b.timberColor || '#3a5a4a' })), flowerM = F(std({ color: '#c85a7a' })), boxM = F(std({ color: '#5a3a28' }));
  let seed = Math.abs(Math.round(b.x * 13 + b.z * 7)) + 1; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const faces = { s: [z1, 'x', 1], n: [z0, 'x', -1], e: [x1, 'z', 1], w: [x0, 'z', -1] };
  for (const [f, [pos, axis, out]] of Object.entries(faces)) {
    const L = axis === 'x' ? b.w : b.d; const n = Math.max(1, Math.floor(L / 2.6));
    for (let fl = 0; fl < floors; fl++) for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n * L - L / 2; const along = (axis === 'x' ? b.x : b.z) + t;
      if (b.door === f && fl === 0 && Math.abs(t) < 1.4) continue;
      const lit = rnd() < (b.lit ?? 0.5); const wy = fl * floorH + 1.5; const jet = b.style === 'timber' && fl > 0 ? 0.25 : 0;
      const p = pos + out * (0.04 + jet);
      const geo = axis === 'x' ? new THREE.BoxGeometry(0.8, 1.0, 0.06) : new THREE.BoxGeometry(0.06, 1.0, 0.8);
      g.add(mesh(geo, lit ? winOn : winOff, axis === 'x' ? along : p, wy, axis === 'x' ? p : along, false, false));
      for (const sd of [-1, 1]) { const sg = axis === 'x' ? new THREE.BoxGeometry(0.4, 1.05, 0.05) : new THREE.BoxGeometry(0.05, 1.05, 0.4); g.add(mesh(sg, shutM, axis === 'x' ? along + sd * 0.62 : p + out * 0.02, wy, axis === 'x' ? p + out * 0.02 : along + sd * 0.62, false, false)); }
      if (fl === 0 && rnd() < 0.6) { const bg = axis === 'x' ? new THREE.BoxGeometry(0.9, 0.22, 0.28) : new THREE.BoxGeometry(0.28, 0.22, 0.9);
        g.add(mesh(bg, boxM, axis === 'x' ? along : p + out * 0.14, wy - 0.62, axis === 'x' ? p + out * 0.14 : along, false, false));
        g.add(mesh(bg.clone().scale(0.9, 0.6, 0.9), flowerM, axis === 'x' ? along : p + out * 0.14, wy - 0.46, axis === 'x' ? p + out * 0.14 : along, false, false)); }
    }
  }
  // Door + lamp + sign
  const f = b.door || 's'; const ax = f === 's' || f === 'n' ? 'x' : 'z'; const out = f === 's' || f === 'e' ? 1 : -1;
  const dx = ax === 'x' ? b.x : (out > 0 ? x1 : x0), dz = ax === 'z' ? b.z : (out > 0 ? z1 : z0);
  const dg = ax === 'x' ? new THREE.BoxGeometry(1.3, 2.3, 0.12) : new THREE.BoxGeometry(0.12, 2.3, 1.3);
  g.add(mesh(dg, F(std({ map: T.planks('#5a3a24'), roughness: 0.8 })), dx + (ax === 'z' ? out * 0.05 : 0), 1.15 + 0.3, dz + (ax === 'x' ? out * 0.05 : 0)));
  const lx = dx + (ax === 'z' ? out * 0.4 : 1.0), lz = dz + (ax === 'x' ? out * 0.4 : 1.0);
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.3, 0.22), emissive('#ffb060', 3), lx, 2.7, lz, false, false));
  A.light(lx + (ax === 'z' ? out * 0.5 : 0), 2.5, lz + (ax === 'x' ? out * 0.5 : 0), '#ffb066', 9, 7);
  if (b.sign) {
    const sm = F(new THREE.MeshStandardMaterial({ map: T.label(b.sign.text, b.sign.color || '#e8c66a', '#2a1c14', 64, 20), roughness: 0.9 }));
    const sp = mesh(new THREE.BoxGeometry(ax === 'x' ? 0.08 : 1.4, 0.5, ax === 'x' ? 1.4 : 0.08), sm, dx + (ax === 'z' ? out * 0.9 : -1.6), 2.9, dz + (ax === 'x' ? out * 0.9 : -1.6));
    g.add(sp);
  }
  A.boxCol(x0, x1, z0, z1);
  if (b.type === 'chapel') { /* tower inside footprint already */ }
  A.fades.push({ kind: 'box', x0: x0 - 0.4, x1: x1 + 0.4, z0: z0 - 0.4, z1: z1 + 0.4, h: top + rise, mats, cur: 1 });
  if (b.enterable) {
    const doorPos = new THREE.Vector3(dx + (ax === 'z' ? out * 0.8 : 0), 0, dz + (ax === 'x' ? out * 0.8 : 0));
    A.interact.push({ kind: 'door', pos: doorPos, radius: 1.3, label: b.name, target: b.id, id: 'door:' + b.id });
  }
}

// ---------- Props ----------
export function pine(A, x, z, s = 1, col = true) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s);
  g.add(mesh(new THREE.CylinderGeometry(0.12, 0.2, 1.6, 5), std({ color: '#3a2a22' }), 0, 0.8, 0));
  const m1 = std({ color: '#1f3326', flatShading: true }), m2 = std({ color: '#26402c', flatShading: true });
  [[1.9, 2.2, 1.6], [1.5, 2.0, 2.9], [1.0, 1.7, 4.0]].forEach(([r, h, y], i) => g.add(mesh(new THREE.ConeGeometry(r, h, 7), i % 2 ? m2 : m1, 0, y, 0)));
  A.placeholder.add(g); if (col) A.circCol(x, z, 0.35 * s);
  [m1, m2].forEach(fadeable); A.fades.push({ kind: 'tree', x, z, r: 1.8 * s, h: 5 * s, mats: [m1, m2], cur: 1 });
}
function tree(A, x, z, s = 1) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s);
  g.add(mesh(new THREE.CylinderGeometry(0.16, 0.24, 2.4, 6), std({ color: '#3e2c22' }), 0, 1.2, 0));
  const l1 = std({ color: '#2d4628', flatShading: true }), l2 = std({ color: '#3a5530', flatShading: true });
  for (const [px, py, pz, r, m] of [[0, 3.0, 0, 1.5, l1], [0.7, 3.6, 0.3, 1.1, l2], [-0.6, 3.8, -0.3, 1.0, l1], [0.1, 4.5, 0, 0.8, l2]]) g.add(mesh(new THREE.IcosahedronGeometry(r, 0), m, px, py, pz));
  A.placeholder.add(g); A.circCol(x, z, 0.3 * s);
  [l1, l2].forEach(fadeable); A.fades.push({ kind: 'tree', x, z, r: 1.7 * s, h: 5.2 * s, mats: [l1, l2], cur: 1 });
}

const LABELS = { well: 'Well', cart: 'Cart', cart_broken: 'Broken cart', barrel: 'Barrel', crate: 'Crate', hay: 'Hay bale', haystack: 'Haystack', market_stall: 'Market stall', grave: 'Grave', tombstone_big: 'Old tomb', statue: 'Statue', signpost: 'Signpost', campfire: 'Campfire', noticeboard: 'Notice board', woodpile: 'Woodpile', scarecrow: 'Scarecrow', anvil_outside: 'Anvil', wagon_wheel: 'Wagon wheel', banner: 'Banner', bench: 'Bench', flowerbed: 'Flowers', lantern_post: 'Lantern', torch: 'Torch' };

export function buildMedievalProp(A, p) {
  const g = new THREE.Group(); g.position.set(p.x, 0, p.z); g.rotation.y = p.rot || 0;
  const add = (w, h, d, m, x, y, z, t) => box(g, w, h, d, m, x, y, z, t);
  const wood = std({ map: flowTex('planks') }), dark = std({ color: '#2e241e' }), stone = std({ map: flowTex('stone') });
  let col = 0.4, placed = true;
  switch (p.t) {
    case 'well': {
      const ring = mesh(new THREE.CylinderGeometry(1.0, 1.05, 0.9, 12, 1, true), stone, 0, 0.45, 0); ring.material.side = THREE.DoubleSide; g.add(ring);
      g.add(mesh(new THREE.CircleGeometry(0.95, 12).rotateX(-Math.PI / 2), std({ color: '#0a0c12', roughness: 0.05 }), 0, 0.3, 0));
      for (const s of [-1, 1]) add(0.12, 2.2, 0.12, wood, s * 0.95, 0, 0);
      const roof = mesh(new THREE.ConeGeometry(1.5, 0.9, 4), std({ map: T.roofTile('#6a3a30') }), 0, 2.55, 0); roof.rotation.y = Math.PI / 4; g.add(roof);
      add(0.25, 0.25, 0.25, wood, 0, 1.2, 0); col = 1.1; break;
    }
    case 'lantern_post': case 'torch': {
      const torch = p.t === 'torch';
      add(0.12, torch ? 1.8 : 2.6, 0.12, dark, 0, 0, 0);
      if (!torch) { add(0.6, 0.08, 0.08, dark, 0.25, 2.5, 0); add(0.26, 0.36, 0.26, emissive('#ffb060', 2.2), 0.5, 2.1, 0); A.light(p.x, 2.2, p.z, '#ffae5a', 42, 13, { street: true }); }
      else { add(0.22, 0.3, 0.22, emissive('#ff7a2a', 5), 0, 1.8, 0); A.light(p.x, 2.1, p.z, '#ff8a3a', 22, 9, { flicker: true, street: true }); }
      col = 0.15; break;
    }
    case 'campfire': {
      for (let i = 0; i < 5; i++) { const l = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 5), dark, 0, 0.1, 0); l.rotation.set(Math.PI / 2, (i / 5) * Math.PI, 0); g.add(l); }
      g.add(mesh(new THREE.ConeGeometry(0.35, 0.7, 6), emissive('#ff8a30', 4), 0, 0.4, 0, false, false));
      A.light(p.x, 0.9, p.z, '#ff8a3a', 30, 10, { flicker: true, street: true }); col = 0.5; break;
    }
    case 'cart': case 'cart_broken': {
      add(2.4, 0.5, 1.3, wood, 0, 0.6, 0); add(2.4, 0.4, 0.08, wood, 0, 1.1, 0.62); add(2.4, 0.4, 0.08, wood, 0, 1.1, -0.62);
      for (const [wx, wz] of [[0.7, 0.75], [0.7, -0.75]]) { const w = mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.1, 10), dark, wx, 0.55, wz); w.rotation.x = Math.PI / 2; g.add(w); }
      add(1.6, 0.08, 0.08, wood, -1.9, 0.6, 0.3); add(1.6, 0.08, 0.08, wood, -1.9, 0.6, -0.3);
      if (p.t === 'cart_broken') g.rotation.z = 0.15;
      for (const t of [-0.7, 0.7]) { const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0); A.circCol(p.x + t * c, p.z - t * s, 0.75); }
      col = 0; break;
    }
    case 'barrel': g.add(mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.9, 10), std({ map: T.planks('#7a5432') }), 0, 0.45, 0)); g.add(mesh(new THREE.TorusGeometry(0.39, 0.03, 4, 12).rotateX(Math.PI / 2), dark, 0, 0.7, 0)); col = 0.4; break;
    case 'crate': add(0.8, 0.8, 0.8, std({ map: T.planks('#8a6a42') }), 0, 0, 0, 0.8); col = 0.5; break;
    case 'hay': add(1.2, 0.6, 0.8, std({ map: T.thatch('#b89a50') }), 0, 0, 0, 1); col = 0.6; break;
    case 'haystack': g.add(mesh(new THREE.ConeGeometry(1.4, 2.2, 8), std({ map: T.thatch('#a88a48') }), 0, 1.1, 0)); col = 1.2; break;
    case 'fence': {
      const dx = (p.x2 ?? p.x) - p.x, dz = (p.z2 ?? p.z) - p.z, L = Math.hypot(dx, dz); g.rotation.y = 0;
      const n = Math.max(1, Math.round(L / 1.6));
      for (let i = 0; i <= n; i++) add(0.12, 1.0, 0.12, wood, dx * i / n, 0, dz * i / n);
      for (const y of [0.45, 0.85]) { const r = mesh(new THREE.BoxGeometry(L, 0.08, 0.06), wood, dx / 2, y, dz / 2); r.rotation.y = -Math.atan2(dz, dx); g.add(r); }
      for (let t = 0; t <= L; t += 0.5) A.circCol(p.x + dx * t / L, p.z + dz * t / L, 0.12);
      col = 0; break;
    }
    case 'tree': tree(A, p.x, p.z, p.s || 1); placed = false; break;
    case 'pine': pine(A, p.x, p.z, p.s || 1); placed = false; break;
    case 'bush': g.add(mesh(new THREE.IcosahedronGeometry(0.7, 0), std({ color: '#2f4a2a', flatShading: true }), 0, 0.45, 0)); col = 0.5; break;
    case 'bench': add(1.6, 0.08, 0.45, wood, 0, 0.45, 0); add(0.08, 0.45, 0.4, dark, -0.7, 0, 0); add(0.08, 0.45, 0.4, dark, 0.7, 0, 0); col = 0.5; break;
    case 'market_stall': {
      add(2.4, 0.9, 1.2, wood, 0, 0, 0);
      for (const [sx, sz] of [[-1.15, -0.55], [1.15, -0.55], [-1.15, 0.55], [1.15, 0.55]]) add(0.08, 2.3, 0.08, wood, sx, 0, sz);
      const c = mesh(boxGeo(2.7, 0.08, 1.7, 0.5), std({ map: T.stripes('#8a3a3a', '#d8c8a8') }), 0, 2.3, 0.1); c.rotation.x = 0.25; g.add(c);
      for (let i = 0; i < 5; i++) add(0.3, 0.2, 0.3, std({ color: ['#c84a3a', '#d8a83a', '#6a8a3a', '#8a5a3a', '#c8b88a'][i] }), -0.9 + i * 0.45, 0.9, 0);
      col = 1.1; break;
    }
    case 'grave': add(0.5, 0.75, 0.15, stone, 0, 0, 0); add(0.6, 0.06, 1.4, std({ map: T.dirt() }), 0, 0, 0.75); col = 0.3; break;
    case 'tombstone_big': add(1.2, 1.4, 0.5, stone, 0, 0, 0, 1); add(0.25, 0.8, 0.12, stone, 0, 1.4, 0); col = 0.8; break;
    case 'statue': add(1.4, 1.0, 1.4, stone, 0, 0, 0, 1); add(0.5, 1.4, 0.4, std({ color: '#8a8478' }), 0, 1.0, 0); g.add(mesh(new THREE.SphereGeometry(0.22, 8, 6), std({ color: '#8a8478' }), 0, 2.6, 0)); col = 0.8; break;
    case 'signpost': add(0.1, 2.0, 0.1, wood, 0, 0, 0); add(0.9, 0.22, 0.05, wood, 0.35, 1.7, 0); add(0.9, 0.22, 0.05, wood, -0.3, 1.35, 0.02); col = 0.15; break;
    case 'noticeboard': add(0.1, 1.9, 0.1, wood, -0.6, 0, 0); add(0.1, 1.9, 0.1, wood, 0.6, 0, 0); add(1.4, 0.9, 0.08, wood, 0, 0.9, 0); add(0.35, 0.45, 0.02, std({ color: '#d8ccb0' }), -0.3, 1.1, 0.05); add(0.3, 0.4, 0.02, std({ color: '#c8bca0' }), 0.25, 1.05, 0.05); col = 0.4; break;
    case 'woodpile': for (let i = 0; i < 9; i++) { const l = mesh(new THREE.CylinderGeometry(0.13, 0.13, 1.2, 6), std({ color: '#6a4a32' }), ((i % 3) - 1) * 0.27, 0.13 + Math.floor(i / 3) * 0.24, 0); l.rotation.x = Math.PI / 2; g.add(l); } col = 0.6; break;
    case 'flowerbed': add(1.6, 0.2, 0.7, std({ color: '#4a3424' }), 0, 0, 0); for (let i = 0; i < 6; i++) add(0.18, 0.18, 0.18, std({ color: ['#d85a7a', '#e8c84a', '#a87ad8'][i % 3] }), -0.6 + i * 0.24, 0.2, (i % 2 - 0.5) * 0.25); col = 0; break;
    case 'scarecrow': add(0.1, 2.2, 0.1, wood, 0, 0, 0); add(1.4, 0.1, 0.1, wood, 0, 1.6, 0); add(0.5, 0.7, 0.3, std({ color: '#7a6a4a' }), 0, 1.2, 0); g.add(mesh(new THREE.SphereGeometry(0.22, 6, 5), std({ color: '#c8b080' }), 0, 2.15, 0)); g.add(mesh(new THREE.ConeGeometry(0.4, 0.35, 8), std({ color: '#8a7040' }), 0, 2.4, 0)); col = 0.2; break;
    case 'anvil_outside': add(0.6, 0.5, 0.4, std({ color: '#3a2e28' }), 0, 0, 0); add(0.8, 0.25, 0.3, std({ color: '#3a3c42', metalness: 0.6, roughness: 0.4 }), 0, 0.5, 0); col = 0.4; break;
    case 'wagon_wheel': { const w = mesh(new THREE.TorusGeometry(0.55, 0.06, 4, 12), dark, 0, 0.55, 0); g.add(w); g.rotation.z = 0.2; col = 0; break; }
    case 'banner': add(0.08, 3.2, 0.08, dark, 0, 0, 0); add(0.7, 1.3, 0.03, std({ map: T.stripes('#6a2a3a', '#c8a84a') }), 0.38, 1.7, 0); col = 0.15; break;
    default: add(0.6, 0.6, 0.6, std({ color: '#777' }), 0, 0, 0);
  }
  if (placed) { A.placeholder.add(g); if (col > 0) A.circCol(p.x, p.z, col); }
  const label = p.label || LABELS[p.t] || p.t;
  if (p.loot) A.interact.push({ kind: 'loot', pos: new THREE.Vector3(p.x, 0, p.z), radius: Math.max(1.1, col + 0.8), label, table: p.loot, id: `${A.id}:${p.t}:${p.x}:${p.z}` });
  else if (p.examine) A.interact.push({ kind: 'examine', pos: new THREE.Vector3(p.x, 0, p.z), radius: Math.max(1.1, col + 0.8), label, text: p.examine, id: `${A.id}:x:${p.x}:${p.z}`, lore: true });
  if (p.loot && p.examine) A.interact.push({ kind: 'examine', pos: new THREE.Vector3(p.x, 0, p.z), radius: Math.max(1.0, col + 0.7), label, text: p.examine, id: `${A.id}:x:${p.x}:${p.z}`, lore: true });
}

// Optional Gaussian splat: public/assets/splats/<area>.spz (or .ply) replaces placeholder visuals; colliders stay.
export async function tryLoadSplat(area, url, xf = {}) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    if (!res.ok || (res.headers.get('content-type') || '').includes('text/html')) return false;
    const { SplatMesh } = await import('@sparkjsdev/spark');
    const s = new SplatMesh({ url }); s.position.fromArray(xf.pos || [0, 0, 0]); s.rotation.fromArray(xf.rot || [0, 0, 0]); s.scale.setScalar(xf.scale || 1);
    area.group.add(s); area.splat = s; area.placeholder.visible = false; return true;
  } catch (e) { console.warn('splat load failed', e); return false; }
}
