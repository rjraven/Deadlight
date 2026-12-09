// Procedural low-poly horse with jointed legs (walk/trot/gallop), rideable.
import * as THREE from 'three';

const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, ...o });
const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; return o; };

export class Horse {
  constructor(coat = '#6a4a32', mane = '#2a1e18') {
    const g = (this.group = new THREE.Group());
    const c = M(coat), m = M(mane), hoof = M('#1a1614'), tack = M('#3a2418'), metal = M('#8a8a90', { metalness: 0.7, roughness: 0.3 });
    this.body = new THREE.Group(); this.body.position.y = 1.25; g.add(this.body);
    this.body.add(box(0.62, 0.62, 1.55, c, 0, 0, 0));
    this.body.add(box(0.56, 0.5, 0.5, c, 0, 0.04, 0.62));
    this.body.add(box(0.56, 0.52, 0.45, c, 0, 0.02, -0.62));
    this.body.add(box(0.66, 0.12, 0.6, tack, 0, 0.33, 0.05)); // saddle
    this.body.add(box(0.7, 0.04, 0.7, M('#6a2a2a'), 0, 0.28, 0.05));
    this.neck = new THREE.Group(); this.neck.position.set(0, 0.2, 0.78); this.body.add(this.neck);
    const nk = box(0.3, 0.75, 0.32, c, 0, 0.32, 0.1); nk.rotation.x = 0.55; this.neck.add(nk);
    const mn = box(0.08, 0.7, 0.16, m, 0, 0.38, -0.05); mn.rotation.x = 0.55; this.neck.add(mn);
    this.head = new THREE.Group(); this.head.position.set(0, 0.68, 0.38); this.neck.add(this.head);
    const hd = box(0.24, 0.26, 0.6, c, 0, 0, 0.2); hd.rotation.x = 0.5; this.head.add(hd);
    this.head.add(box(0.06, 0.12, 0.05, c, 0.08, 0.2, -0.02)); this.head.add(box(0.06, 0.12, 0.05, c, -0.08, 0.2, -0.02));
    this.head.add(box(0.25, 0.04, 0.04, metal, 0, -0.12, 0.4));
    this.tail = new THREE.Group(); this.tail.position.set(0, 0.15, -0.85); this.body.add(this.tail);
    const tl = box(0.12, 0.7, 0.1, m, 0, -0.32, -0.08); tl.rotation.x = -0.3; this.tail.add(tl);
    this.legs = [];
    for (const [x, z, front] of [[0.2, 0.62, 1], [-0.2, 0.62, 1], [0.2, -0.62, 0], [-0.2, -0.62, 0]]) {
      const hip = new THREE.Group(); hip.position.set(x, -0.2, z); this.body.add(hip);
      hip.add(box(0.15, 0.55, 0.18, c, 0, -0.27, 0));
      const knee = new THREE.Group(); knee.position.y = -0.52; hip.add(knee);
      knee.add(box(0.1, 0.5, 0.11, c, 0, -0.25, 0)); knee.add(box(0.13, 0.08, 0.15, hoof, 0, -0.5, 0.01));
      this.legs.push({ hip, knee, front, side: x > 0 ? 1 : -1 });
    }
    this.radius = 0.7; this.phase = 0; this.speed = 0; this.yaw = 0; this.t = 0;
    g.traverse((o) => { if (o.isMesh) o.receiveShadow = true; });
  }
  get pos() { return this.group.position; }
  setMask(L) { this.group.traverse((o) => { if (o.isMesh) { o.layers.set(0); o.layers.enable(L); } }); }
  update(dt, speed) {
    this.t += dt; this.speed += (speed - this.speed) * Math.min(1, dt * 5);
    const s = this.speed; const gallop = THREE.MathUtils.clamp((s - 5) / 3, 0, 1);
    this.phase += dt * (s > 0.1 ? 3 + s * 1.1 : 0);
    const amp = Math.min(1, s / 2.5) * (0.45 + gallop * 0.35);
    // gait: walk = 4-beat, gallop = front pair vs back pair
    const offs = gallop > 0.5 ? [0, 0.15, 0.5, 0.65] : [0, 0.5, 0.75, 0.25];
    this.legs.forEach((l, i) => {
      const ph = (this.phase / (Math.PI * 2) + offs[i]) * Math.PI * 2;
      l.hip.rotation.x = Math.sin(ph) * amp;
      l.knee.rotation.x = (l.front ? -1 : 1) * Math.max(0, Math.cos(ph)) * amp * 1.4;
    });
    this.body.position.y = 1.25 + Math.abs(Math.sin(this.phase)) * 0.05 * (1 + gallop * 2);
    this.body.rotation.x = Math.sin(this.phase) * 0.04 * gallop;
    this.neck.rotation.x = Math.sin(this.phase + 1) * 0.1 * (0.3 + gallop) + (s < 0.1 ? Math.sin(this.t * 0.5) * 0.12 + 0.15 : 0);
    this.tail.rotation.x = 0.3 + Math.sin(this.t * 2) * 0.1 + gallop * 0.5; this.tail.rotation.z = Math.sin(this.t * 1.3) * 0.15;
  }
  seat() { return new THREE.Vector3(0, this.body.position.y + 0.38, 0.05); }
}
