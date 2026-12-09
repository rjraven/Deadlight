// Clock, weather state machine, rain particles, sky/ambient/grade parameters, dynamic light pool.
import * as THREE from 'three';
import { wetMats } from './build.js';

export const WEATHERS = {
  clear: { rain: 0, cloud: 0.1, fog: 0.0, wind: 0.1 },
  cloudy: { rain: 0, cloud: 0.7, fog: 0.05, wind: 0.3 },
  drizzle: { rain: 0.35, cloud: 0.8, fog: 0.08, wind: 0.2 },
  rain: { rain: 0.8, cloud: 0.9, fog: 0.12, wind: 0.4 },
  storm: { rain: 1.0, cloud: 1.0, fog: 0.16, wind: 0.9 },
  fog: { rain: 0, cloud: 0.6, fog: 0.42, wind: 0.05 },
};
// Mostly fair weather; rain is an occasional event, storms are rare.
const NEXT = { clear: ['clear', 'clear', 'clear', 'cloudy', 'fog'], cloudy: ['clear', 'clear', 'cloudy', 'drizzle'], drizzle: ['cloudy', 'cloudy', 'rain'], rain: ['drizzle', 'drizzle', 'storm'], storm: ['rain'], fog: ['clear', 'clear', 'cloudy'] };

const KEYS = [ // hour, sun, ambient color, ambient k, exposure, shadowTint, haze
  [0, 0.0, '#3a3068', 0.88, 1.35, '#5a3a8a', '#2a2244'],
  [5, 0.0, '#40366a', 0.88, 1.35, '#5a3a8a', '#3a2c52'],
  [6.5, 0.5, '#c89a8a', 1.0, 1.0, '#6a4a7a', '#a88aa0'],
  [9, 1.0, '#b8c4d8', 1.4, 0.9, '#3a4a6a', '#aab4c8'],
  [16, 1.0, '#c8c0b0', 1.4, 0.9, '#3a4a6a', '#b4b0b8'],
  [18.5, 0.45, '#d8906a', 1.0, 1.0, '#6a3a6a', '#a07088'],
  [20, 0.0, '#40326a', 0.88, 1.3, '#5a3a8a', '#3a2c52'],
  [24, 0.0, '#3a3068', 0.88, 1.35, '#5a3a8a', '#2a2244'],
];

export class Weather {
  constructor(scene) {
    this.scene = scene;
    this.hour = 8; this.day = 1; this.minutesPerHour = 60; // real seconds per game hour
    this.state = 'clear'; this.cur = { ...WEATHERS.clear }; this.timer = 6;
    this.hemi = new THREE.HemisphereLight('#4a3a7a', '#1a1420', 0.6); scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#9aa8ff', 0.6);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 80 });
    this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun, this.sun.target);
    this.lightning = 0; this.indoor = false;
    this.buildRain();
  }

  buildRain() {
    const N = 1400;
    const g = new THREE.PlaneGeometry(0.025, 0.55);
    const m = new THREE.MeshBasicMaterial({ color: '#c8c4e8', transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
    this.drops = new THREE.InstancedMesh(g, m, N); this.drops.frustumCulled = false; this.drops.renderOrder = 5;
    this.dropData = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { this.dropData[i * 3] = Math.random() * 30 - 15; this.dropData[i * 3 + 1] = Math.random() * 14; this.dropData[i * 3 + 2] = Math.random() * 30 - 15; }
    const sg = new THREE.RingGeometry(0.04, 0.09, 6).rotateX(-Math.PI / 2);
    const sm = new THREE.MeshBasicMaterial({ color: '#d0cce8', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending });
    this.splash = new THREE.InstancedMesh(sg, sm, 220); this.splash.frustumCulled = false;
    this.splashT = new Float32Array(220).map(() => Math.random());
    this.splashP = new Float32Array(220 * 2);
    this.scene.add(this.drops, this.splash);
    this.dummy = new THREE.Object3D();
  }

  set(state) { this.state = state; this.timer = (WEATHERS[state].rain ? 1.5 : 4) + Math.random() * 5; }
  get isNight() { return this.hour < 6 || this.hour >= 20; }
  get rain() { return this.indoor ? 0 : this.cur.rain; }

  update(dt, center, camYaw, colliders) {
    // clock
    this.hour += dt / this.minutesPerHour;
    if (this.hour >= 24) { this.hour -= 24; this.day++; }
    // weather transitions (in game hours)
    this.timer -= dt / this.minutesPerHour;
    if (this.timer <= 0) { const opts = NEXT[this.state]; this.set(opts[Math.floor(Math.random() * opts.length)]); }
    const tgt = WEATHERS[this.state], k = 1 - Math.exp(-dt * 0.15);
    for (const key in this.cur) this.cur[key] += (tgt[key] - this.cur[key]) * k;
    // sky keys
    let a = KEYS[0], b = KEYS[1];
    for (let i = 0; i < KEYS.length - 1; i++) if (this.hour >= KEYS[i][0] && this.hour < KEYS[i + 1][0]) { a = KEYS[i]; b = KEYS[i + 1]; }
    const t = (this.hour - a[0]) / (b[0] - a[0]);
    const L = (i) => a[i] + (b[i] - a[i]) * t;
    const C = (i) => new THREE.Color(a[i]).lerp(new THREE.Color(b[i]), t);
    this.sunK = L(1);
    const cloud = this.cur.cloud;
    this.hemi.color.copy(C(2)); this.hemi.intensity = L(3) * (1 - cloud * 0.35) * (this.indoor ? 0.7 : 1);
    this.hemi.groundColor.copy(C(2)).multiplyScalar(0.3);
    this.sun.intensity = (this.sunK * 2.2 * (1 - cloud * 0.7) + (1 - this.sunK) * 0.35) * (this.indoor ? 0.0 : 1);
    this.sun.color.set(this.sunK > 0.2 ? '#ffe8c8' : '#8a9aff');
    const ang = ((this.hour - 6) / 12) * Math.PI;
    const sd = this.sunK > 0.05 ? new THREE.Vector3(Math.cos(ang) * 20, 25, -10) : new THREE.Vector3(-12, 30, -18);
    this.sun.position.copy(center).add(sd); this.sun.target.position.copy(center);
    this.grade = { exposure: L(4), shadowTint: C(5), haze: C(6), fog: this.cur.fog + this.cur.rain * 0.06, night: 1 - this.sunK, cloud };
    if (this.bloodK > 0.01) { const k = this.bloodK; this.grade.shadowTint.lerp(new THREE.Color('#9a1a2a'), k * 0.8); this.grade.haze.lerp(new THREE.Color('#5a0a14'), k * 0.7); this.hemi.color.lerp(new THREE.Color('#c83a3a'), k * 0.5); this.grade.fog += k * 0.05; }
    // lightning
    if (this.state === 'storm' && !this.indoor && Math.random() < dt * 0.08) this.lightning = 1;
    this.lightning = Math.max(0, this.lightning - dt * 3);
    this.flash = this.lightning > 0 ? (Math.sin(this.lightning * 40) > 0 ? this.lightning * 0.25 : 0) : 0;
    // wet surfaces
    this.wet = Math.min(1, (this.wet ?? 0.8) + (this.cur.rain > 0.1 ? dt * 0.05 : -dt * 0.004));
    for (const m of wetMats) m.roughness = THREE.MathUtils.lerp(0.75, 0.22, this.wet);
    this.updateRain(dt, center, camYaw, colliders);
  }

  updateRain(dt, center, yaw) {
    const r = this.rain; const N = this.drops.count; const active = Math.floor(N * r);
    this.drops.visible = this.splash.visible = r > 0.01;
    if (!this.drops.visible) return;
    const d = this.dummy, wind = this.cur.wind;
    for (let i = 0; i < N; i++) {
      const o = i * 3; let y = this.dropData[o + 1] - dt * (13 + (i % 7));
      if (y < 0) { y += 14; this.dropData[o] = Math.random() * 30 - 15; this.dropData[o + 2] = Math.random() * 30 - 15; }
      this.dropData[o + 1] = y;
      if (i >= active) { d.scale.setScalar(0); } else { d.scale.setScalar(1); }
      d.position.set(center.x + this.dropData[o] + wind * y * 0.3, y, center.z + this.dropData[o + 2]);
      d.rotation.set(0, yaw, -wind * 0.3); d.updateMatrix(); this.drops.setMatrixAt(i, d.matrix);
    }
    this.drops.instanceMatrix.needsUpdate = true;
    const S = this.splash.count, act = Math.floor(S * r);
    for (let i = 0; i < S; i++) {
      this.splashT[i] += dt * 3.5;
      if (this.splashT[i] > 1) { this.splashT[i] = 0; this.splashP[i * 2] = center.x + Math.random() * 26 - 13; this.splashP[i * 2 + 1] = center.z + Math.random() * 26 - 13; }
      const t = this.splashT[i]; const s = i < act ? 0.3 + t * 0.9 : 0;
      d.position.set(this.splashP[i * 2], 0.14, this.splashP[i * 2 + 1]); d.rotation.set(0, 0, 0); d.scale.set(s, 1, s * 0.7); d.updateMatrix();
      this.splash.setMatrixAt(i, d.matrix);
    }
    this.splash.instanceMatrix.needsUpdate = true;
    this.splash.material.opacity = 0.5;
  }

  save() { return { hour: this.hour, day: this.day, state: this.state, wet: this.wet }; }
  load(s) { Object.assign(this, { hour: s.hour, day: s.day, wet: s.wet }); this.set(s.state); this.cur = { ...WEATHERS[s.state] }; }
}

// Fixed pool of point lights assigned to the nearest light sources (avoids shader recompiles).
export class LightPool {
  constructor(scene, n = 14) {
    this.lights = [];
    for (let i = 0; i < n; i++) { const l = new THREE.PointLight('#fff', 0, 8, 2); scene.add(l); this.lights.push(l); }
  }
  update(sources, center, time, night) {
    const sorted = sources.map((s) => [s, s.pos.distanceToSquared(center)]).sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i], e = sorted[i];
      if (!e) { l.intensity = 0; continue; }
      const s = e[0];
      let k = s.intensity * (s.street ? 0.25 + night * 0.75 : 0.5 + night * 0.5);
      if (s.flicker) k *= Math.random() < 0.08 ? 0.2 : 1;
      if (s.flash === 'police') { const ph = (time * 2.2) % 1; l.color.set(ph < 0.5 ? '#ff2a2a' : '#2a5aff'); k *= 0.6 + 0.4 * Math.abs(Math.sin(time * 14)); }
      else l.color.copy(s.color);
      l.position.copy(s.pos); l.intensity = k; l.distance = s.distance;
    }
  }
}
