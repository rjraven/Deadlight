// Albion-style skill aiming: hold a skill key to see exactly where it will land (range ring, target circle,
// line, cone or self radius), release to cast. Right click / Esc cancels.
import * as THREE from 'three';

const COL = '#6ad8ff';
const mat = (op) => new THREE.MeshBasicMaterial({ color: COL, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide });

export class Indicator {
  constructor(game) {
    this.g = game; this.group = new THREE.Group(); this.group.visible = false; this.group.renderOrder = 7; game.scene.add(this.group);
    this.range = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64), mat(0.35));
    this.circle = new THREE.Mesh(new THREE.CircleGeometry(1, 40), mat(0.2)); this.circleEdge = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 40), mat(0.85));
    this.line = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), mat(0.22));
    this.arrow = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-0.5, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0, 0.7)])), mat(0.8));
    this.cone = new THREE.Mesh(new THREE.CircleGeometry(1, 24, 0, 1), mat(0.25));
    for (const m of [this.range, this.circle, this.circleEdge, this.line, this.arrow, this.cone]) { m.rotation.x = -Math.PI / 2; m.renderOrder = 7; this.group.add(m); }
    this.def = null;
  }
  show(def) { this.def = def; this.group.visible = true; this.t = 0; this.arrow.material.color.set(COL); }
  hide() { this.def = null; this.group.visible = false; }

  update(dt) {
    const d = this.def; if (!d) return; this.t += dt;
    const p = this.g.player, sh = d.shape || {}, rm = 1 + (p.stats.mods.range_pct || 0) / 100;
    if (d.mech === 'charged') { const c = Math.min(1, this.t / 1.2); if (Math.random() < 0.3 + c) this.g.vfx?.emit(p.pos, { count: 1 + Math.floor(c * 3), color: c >= 1 ? '#ffd86a' : '#9fd8ff', core: '#ffffff', speed: 0.8, up: 0.6, radius: 0.5, life: 0.4, size: 4 + c * 4, grav: 0, y: 1.2 }); this.arrow.material.color.set(c >= 1 ? '#ffd86a' : COL); }
    const aim = this.g.aimPoint(), dx = aim.x - p.pos.x, dz = aim.z - p.pos.z, dist = Math.hypot(dx, dz) || 0.001, yaw = Math.atan2(dx, dz);
    const pulse = 0.75 + 0.25 * Math.sin(this.t * 8);
    for (const m of this.group.children) m.visible = false;
    const at = (m, x, z, y = 0.07) => { m.visible = true; m.position.set(x, y, z); };
    const t = sh.type;
    if (t === 'aoe_target') {
      const R = (sh.cast_range || 12), r = Math.min(dist, R); const tx = p.pos.x + dx / dist * r, tz = p.pos.z + dz / dist * r;
      at(this.range, p.pos.x, p.pos.z); this.range.scale.setScalar(R);
      at(this.circle, tx, tz); this.circle.scale.setScalar(sh.radius || 2); at(this.circleEdge, tx, tz, 0.075); this.circleEdge.scale.setScalar(sh.radius || 2); this.circleEdge.material.opacity = 0.85 * pulse;
    } else if (['projectile', 'beam', 'thrust', 'dash'].includes(t)) {
      const len = t === 'dash' ? (sh.distance || 4) : t === 'thrust' ? (sh.range || 3) * rm : (sh.range || 14) * rm, w = t === 'beam' ? (sh.width || 1.2) : t === 'thrust' ? (sh.width || 1.2) : t === 'dash' ? (sh.hit_width || 1.2) : 0.7;
      at(this.line, p.pos.x, p.pos.z); this.line.scale.set(w, len, 1); this.line.rotation.z = yaw + Math.PI;
      at(this.arrow, p.pos.x + Math.sin(yaw) * len, p.pos.z + Math.cos(yaw) * len, 0.075); this.arrow.scale.setScalar(Math.max(1, w) * 1.2); this.arrow.rotation.z = yaw + Math.PI; this.arrow.material.opacity = 0.85 * pulse;
      if (sh.count > 1 && sh.spread) { /* volleys: show the spread as a cone */ at(this.cone, p.pos.x, p.pos.z); const a = THREE.MathUtils.degToRad(sh.spread); this.cone.geometry.dispose(); this.cone.geometry = new THREE.CircleGeometry(1, 24, -a / 2, a); this.cone.scale.setScalar(len); this.cone.rotation.z = yaw - Math.PI / 2; }
    } else if (t === 'melee_arc') {
      const a = THREE.MathUtils.degToRad(sh.angle || 120); at(this.cone, p.pos.x, p.pos.z); this.cone.geometry.dispose(); this.cone.geometry = new THREE.CircleGeometry(1, 24, -a / 2, a);
      this.cone.scale.setScalar((sh.range || 2.5) * rm); this.cone.rotation.z = yaw - Math.PI / 2; this.cone.material.opacity = 0.28 * pulse + 0.08;
    } else {
      const r = sh.radius || (t === 'aoe_self' ? 3 : 1.3);
      at(this.circle, p.pos.x, p.pos.z); this.circle.scale.setScalar(r); at(this.circleEdge, p.pos.x, p.pos.z, 0.075); this.circleEdge.scale.setScalar(r); this.circleEdge.material.opacity = 0.85 * pulse;
    }
  }
}
