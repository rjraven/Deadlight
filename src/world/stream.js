// Distance streaming for the big outdoor world: anything far from the player is not drawn (and its shadow is skipped).
// Static scenery is culled by the bounding sphere of each direct child of the area group (two levels for big groups);
// characters (NPCs, horses) by distance. Enemy camps already spawn/despawn by distance (game/progression.js).
import * as THREE from 'three';
const S = new THREE.Sphere(), B = new THREE.Box3();

export class Streamer {
  constructor(g) { this.g = g; this.t = 0; this.items = null; this.actors = new WeakSet(); this.meshes = new WeakMap(); }
  // build the list of cullable scenery once (and again when the area's children change)
  collect(A) {
    const g = this.g, acts = new Set([...g.npcs, ...(g.horses || [])].map((a) => a.group)); for (const e of A.enemies) acts.add(e.group);
    const out = [];
    const add = (o, depth) => {
      if (o.userData.noCull || acts.has(o) || o.isLight) return;
      B.setFromObject(o); if (B.isEmpty()) return; B.getBoundingSphere(S);
      if (S.radius > 70 && depth < 2 && o.children.length > 1) { for (const c of o.children) add(c, depth + 1); return; } // big group: cull its parts
      if (S.radius > 140) return; // ground planes, world edges: always on
      out.push({ o, c: S.center.clone(), r: S.radius });
    };
    for (const c of A.group.children) add(c, 0);
    this.items = out; this.n = A.group.children.length;
  }
  update(dt) {
    const g = this.g, A = g.area; if (!g.player || g.areaId !== 'village') return;
    if ((this.t -= dt) > 0) return; this.t = 0.25;
    if (!this.items || this.n !== A.group.children.length) this.collect(A);
    const p = g.player.pos, R = 52 + (g.px.viewHeight || 10) * 1.5;
    for (const it of this.items) { const d = Math.hypot(it.c.x - p.x, it.c.z - p.z) - it.r; it.o.visible = d < R; }
    for (const a of g.npcs) a.group.visible = a.pos.distanceTo(p) < 34;
    // only characters near the player cast real shadows (each VRM shadow pass costs as much as drawing it)
    for (const a of [...g.npcs, ...A.enemies]) { if (!a.group.visible) continue; const near = a.pos.distanceTo(p) < 13; if (a._shNear === near) continue; a._shNear = near;
      let ms = this.meshes.get(a.group); if (!ms) { ms = []; a.group.traverse((o) => { if (o.isMesh && o.castShadow) ms.push(o); }); this.meshes.set(a.group, ms); } for (const m of ms) m.castShadow = near; }
    for (const h of g.horses || []) if (!h.rider) h.group.visible = h.pos.distanceTo(p) < 34;
  }
}
