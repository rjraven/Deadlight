// Shared character body: VRM clone + rig + gear layers + collision movement.
import * as THREE from 'three';
import { Rig } from './rig.js';
import { cloneBase, addGarment, addHair } from './vrm.js';
import { weaponMesh, helmMesh, capeMesh, swayCape } from './gear.js';
import { ITEMS } from '../game/items.js';

const BOW_TWIST = Math.PI / 2; // the aim pose twists the forearm a quarter turn; this keeps the bow upright when drawn
const SHELL_ORDER = ['legs', 'feet', 'body', 'hands'];

export class Actor {
  constructor(base, { kind = 'player', hair, tint = null, mask = 1 } = {}) {
    this.base = base; this.kind = kind; this.maskLayer = mask;
    this.root = cloneBase(base);
    this.group = new THREE.Group(); this.group.add(this.root);
    this.bindGrip = this.captureGrip(base);
    this.rig = new Rig(this.root, base.boneNames, { kind: kind === 'npc' ? 'player' : kind });
    this.layers = []; this.attach = []; this.cape = null;
    this.radius = 0.3; this.yaw = 0; this.vel = new THREE.Vector3();
    if (tint) this.tint(tint);
    this.hair = addHair(base, this.root, hair || (base.sex === 'female' ? '#4a2e24' : '#2a1e1a'), base.sex === 'female');
    this.setMask(mask);
  }
  get pos() { return this.group.position; }

  // Rest-pose frames of both hands (relative to the actor) so held items can be oriented in body space,
  // independent of how each VRM's hand bones happen to be rotated.
  captureGrip(base) {
    this.root.updateMatrixWorld(true); const out = {};
    const find = (n) => { let r = null; this.root.traverse((o) => { if (!r && o.isBone && o.name === base.boneNames?.[n]) r = o; }); return r; };
    for (const side of ['left', 'right']) {
      const hand = find(side + 'Hand'), upper = find(side + 'UpperArm'); if (!hand || !upper) continue;
      const q = new THREE.Quaternion(); hand.getWorldQuaternion(q);
      const armDir = new THREE.Vector3().setFromMatrixPosition(hand.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(upper.matrixWorld)).normalize();
      out[side] = { q, armDir };
    }
    return out;
  }
  // Orient a held mesh so its local +Z points along `fwd` and +Y along `up` (both in rest-pose body space).
  orientInHand(mesh, side, fwd, up) {
    const g = this.bindGrip?.[side]; if (!g) return;
    const z = fwd.clone().normalize(), x = new THREE.Vector3().crossVectors(up, z).normalize(), y = new THREE.Vector3().crossVectors(z, x);
    const want = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
    mesh.quaternion.copy(g.q.clone().invert().multiply(want));
  }

  setMask(L) { this.maskLayer = L; this.group.traverse((o) => { if (o.isMesh) { o.layers.set(0); if (L) o.layers.enable(L); } }); }

  tint(t) {
    const key = 'tint:' + t.skin + (t.opacity ?? 1);
    const cache = this.base[key] || (this.base[key] = new Map());
    this.root.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material;
      if (!cache.has(m.uuid)) {
        const z = m.clone();
        if (/SKIN|FACE/.test(m.name)) z.color.set(t.skin); else if (/EyeIris/.test(m.name)) { z.color.set('#000'); z.emissive = new THREE.Color(t.eyes || '#ff3a2a'); z.emissiveIntensity = 3; } else if (/EyeWhite/.test(m.name)) z.color.set('#2a2420');
        if (t.opacity != null && t.opacity < 1) { z.transparent = true; z.opacity = t.opacity; z.depthWrite = false; }
        cache.set(m.uuid, z);
      }
      o.material = cache.get(m.uuid);
    });
    this.tintInfo = t;
  }

  dress(equip) {
    for (const m of this.layers) m.parent?.remove(m);
    for (const m of this.attach) m.parent?.remove(m);
    this.layers = []; this.attach = []; this.cape = null;
    const grime = this.kind === 'player' || this.kind === 'npc' ? 0 : 0.75;
    for (const s of SHELL_ORDER) {
      const it = equip[s] && ITEMS[equip[s].id]; const a = it?.armor || it?.clothing;
      if (a?.regions?.length) {
        const m = addGarment(this.base, this.root, it, grime);
        if (this.tintInfo?.opacity < 1) { m.material.transparent = true; m.material.opacity = this.tintInfo.opacity; m.material.depthWrite = false; }
        this.layers.push(m);
      }
    }
    const b = this.rig.b; const head = b.head, rh = b.rightHand, lh = b.leftHand, chest = b.upperChest || b.chest;
    const hat = equip.head && ITEMS[equip.head.id];
    let hideHair = false;
    if (hat) { const h = helmMesh(hat, this.base.head); if (h) { head.add(h); this.attach.push(h); hideHair = h.userData.hidesHair; } }
    this.hair.visible = !hideHair;
    const main = equip.main && ITEMS[equip.main.id], sub = equip.sub && ITEMS[equip.sub.id];
    if (main?.weapon) { const w = weaponMesh(main);
      if (main.weapon.weaponType === 'bow') { lh.add(w); w.position.set(0, 0, 0); this.orientInHand(w, 'left', this.bindGrip.left?.armDir || new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)); w.rotateZ(BOW_TWIST); }
      else rh.add(w); this.attach.push(w); }
    if (sub?.weapon) {
      const w = weaponMesh(sub);
      if (w.userData.back) { chest.add(w); w.position.set(0.12, 0.05, -0.18); w.rotation.set(0.3, 0, 0.2); }
      else if (w.userData.offhand === 'shield') { lh.add(w); w.position.set(-0.05, 0, 0.0); w.rotation.set(0, Math.PI / 2, 0); }
      else lh.add(w);
      this.attach.push(w);
    }
    const cape = equip.cape && ITEMS[equip.cape.id];
    if (cape) { const c = capeMesh(cape); chest.add(c); this.attach.push(c); this.cape = c; }
    this.rig.stance = stanceFor(main, sub);
    this.setMask(this.maskLayer);
  }

  face(yaw, dt, k = 12) {
    let d = yaw - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    const step = d * Math.min(1, dt * k); this.turnRate = dt > 0 ? step / dt : 0;
    this.yaw += step; this.group.rotation.y = this.yaw;
  }
  animate(dt, speed, sprint, t) {
    this.rig.update(dt, { speed, turn: this.turnRate || 0, sprint, grounded: true });
    this.turnRate = (this.turnRate || 0) * 0.8;
    swayCape(this.cape, speed, t);
  }
  move(dx, dz, colliders, boxesOnly) { const p = this.pos; p.x += dx; p.z += dz; collide(p, this.radius, colliders, boxesOnly); }
}

export function stanceFor(main, sub) {
  const mt = main?.weapon?.weaponType, st = sub?.weapon?.weaponType;
  if (!mt) return 'unarmed';
  if (mt === 'sword' && st === 'shield') return 'sword_shield';
  if (mt === 'sword' && st === 'dagger') return 'dual';
  return { sword: 'sword', greatsword: 'greatsword', bow: 'bow', staff: 'staff', tome: 'tome', gauntlet: 'gauntlet' }[mt] || 'sword';
}

// Uniform grid over the collider list (rebuilt when the list changes): the big world has thousands of colliders.
const GRID = new WeakMap(), CELL = 8;
function gridFor(cols) {
  let G = GRID.get(cols); if (G && G.n === cols.length) return G;
  G = { n: cols.length, cells: new Map() };
  for (const c of cols) { const x0 = c.t === 'b' ? c.x0 : c.x - c.r, x1 = c.t === 'b' ? c.x1 : c.x + c.r, z0 = c.t === 'b' ? c.z0 : c.z - c.r, z1 = c.t === 'b' ? c.z1 : c.z + c.r;
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) { const k = i * 4096 + j; let a = G.cells.get(k); if (!a) G.cells.set(k, (a = [])); a.push(c); } }
  GRID.set(cols, G); return G;
}
export function collidersNear(cols, x, z, r = 1) {
  if (cols.length < 64) return cols; const G = gridFor(cols), out = new Set();
  for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) { const a = G.cells.get(i * 4096 + j); if (a) for (const c of a) out.add(c); }
  return out;
}
export function collide(p, r, cols, boxesOnly = false) {
  const near = collidersNear(cols, p.x, p.z, r + 0.5);
  for (let it = 0; it < 2; it++) for (const c of near) {
    if (c.t === 'b') {
      if (p.x < c.x0 - r || p.x > c.x1 + r || p.z < c.z0 - r || p.z > c.z1 + r) continue;
      const qx = Math.max(c.x0, Math.min(p.x, c.x1)), qz = Math.max(c.z0, Math.min(p.z, c.z1));
      const dx = p.x - qx, dz = p.z - qz; const d = Math.hypot(dx, dz);
      if (d > 1e-5) { if (d < r) { p.x = qx + dx / d * r; p.z = qz + dz / d * r; } }
      else { const o = [[p.x - c.x0 + r, -1, 0], [c.x1 - p.x + r, 1, 0], [p.z - c.z0 + r, 0, -1], [c.z1 - p.z + r, 0, 1]].sort((a, b) => a[0] - b[0])[0]; p.x += o[1] * o[0]; p.z += o[2] * o[0]; }
    } else if (!boxesOnly) {
      const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), m = r + c.r;
      if (d < m && d > 1e-5) { p.x = c.x + dx / d * m; p.z = c.z + dz / d * m; }
    }
  }
}
