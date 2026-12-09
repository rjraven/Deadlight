// Skill visual effects. Everything is pooled: additive sparks + soft smoke (two draw calls), shader quads for
// slashes / shockwaves / streaks / impact flashes (meshes are recycled, geometry and textures are shared),
// weapon-tip ribbons, hand charge glow, ground cracks, lingering embers / mist. Short-lived and crisp so the
// pixel grade keeps it readable. No per-frame allocations in update().
import * as THREE from 'three';
import { clone as skClone } from 'three/addons/utils/SkeletonUtils.js';
import { ACTIONS } from '../actors/rig.js';

export const ELEM = {
  fire: { core: '#ffd27a', glow: '#ff6a1a', dark: '#5a1a08', smoke: '#2a211e', rise: 1.6, grav: -0.5 },
  frost: { core: '#e8fbff', glow: '#6ad8ff', dark: '#1a4a6a', smoke: '#cfeeff', rise: 0.2, grav: 3.0 },
  storm: { core: '#f4ecff', glow: '#a87aff', dark: '#2a1a5a', smoke: '#5a4a8a', rise: 0.4, grav: 0 },
  holy: { core: '#fff6c8', glow: '#ffd24a', dark: '#6a5a1a', smoke: '#fff0b0', rise: 2.0, grav: -0.8 },
  shadow: { core: '#d8b8ff', glow: '#8a3aff', dark: '#1a0a2a', smoke: '#160a24', rise: 0.6, grav: -0.3 },
  nature: { core: '#e8ffc8', glow: '#7ad84a', dark: '#2a4a1a', smoke: '#6a8a4a', rise: 0.8, grav: 0.6 },
  steel: { core: '#ffffff', glow: '#9fd8ff', dark: '#2a3a4a', smoke: '#b8b0a0', rise: 0.2, grav: 3.0 },
  neutral: { core: '#ffffff', glow: '#ffe2b0', dark: '#4a3a2a', smoke: '#a89070', rise: 0.3, grav: 4.0 },
};
export const elemOf = (e) => ELEM[e] || ELEM.neutral;

const MAX = 2400, MAXS = 420, TAU = Math.PI * 2;
const VS = `attribute vec3 color; attribute float size; attribute float alpha; varying vec3 vC; varying float vA;
  void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = size; }`;
const FS = `varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;
  float core = smoothstep(0.5, 0.0, r); gl_FragColor = vec4(vC * (0.6 + core * 1.4), vA * core); }`;
const FS_SOFT = `varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard;
  gl_FragColor = vec4(vC, vA * smoothstep(0.5, 0.12, r)); }`;

// ---- shared geometry (never disposed)
const QUAD = new THREE.PlaneGeometry(1, 1);
const FLAT = new THREE.PlaneGeometry(2, 2); FLAT.rotateX(-Math.PI / 2);
const STRIP = new THREE.PlaneGeometry(1, 1); STRIP.translate(0, 0.5, 0); STRIP.rotateX(Math.PI / 2); // on the ground, z 0..1, uv.y 0..1
const TUBE = new THREE.CylinderGeometry(1, 1.25, 1, 14, 1, true); TUBE.translate(0, 0.5, 0);
const ARC_N = 32;
const ARC = (() => { const pos = [], idx = []; for (let i = 0; i <= ARC_N; i++) pos.push(i / ARC_N, 0, 0, i / ARC_N, 1, 0); for (let i = 0; i < ARC_N; i++) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g; })();

const UV_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const shader = (fs, uni, vs = UV_VS) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexShader: vs, fragmentShader: fs,
  uniforms: { uG: { value: new THREE.Color() }, uC: { value: new THREE.Color() }, uOp: { value: 1 }, ...uni } });
const RING_FS = `uniform vec3 uG, uC; uniform float uOp, uIn; varying vec2 vUv;
  void main(){ float r = length(vUv - 0.5) * 2.0; if (r > 1.0 || r < uIn) discard; float k = (r - uIn) / max(1e-3, 1.0 - uIn);
    float rim = smoothstep(0.62, 0.95, k); gl_FragColor = vec4(mix(uG, uC, rim) * 1.5, min(1.0, (k * k * 0.45 + rim) * uOp)); }`;
const SLASH_VS = `uniform float uA, uR0, uR1; varying vec2 vA; void main(){ vA = position.xy; float th = (position.x - 0.5) * uA; float r = mix(uR0, uR1, position.y);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(sin(th) * r, 0.0, cos(th) * r, 1.0); }`;
// crescent: revealed head-first, pointed at both ends, fattest behind the blade, white-hot rim; the tail catches up as it fades
const SLASH_FS = `uniform float uH, uT, uOp, uDir; uniform vec3 uG, uC; varying vec2 vA;
  void main(){ float q = uDir > 0.0 ? vA.x : 1.0 - vA.x; if (q > uH || q < uT) discard; float s = (q - uT) / max(1e-3, uH - uT);
    float inner = (1.0 - pow(sin(3.14159 * pow(s, 1.7)), 0.75)) * 0.94; if (vA.y < inner) discard;
    float w = (vA.y - inner) / max(1e-3, 1.0 - inner), rim = smoothstep(0.6, 1.0, w), head = smoothstep(0.5, 1.0, s);
    gl_FragColor = vec4(mix(uG, uC, clamp(rim + head * 0.5, 0.0, 1.0)) * 1.6, clamp((0.22 + 0.78 * rim + 0.3 * head) * (0.3 + 0.7 * s) * uOp, 0.0, 1.0)); }`;
// camera-facing glow / 4-point impact star (uRay 0 = soft orb, 1 = star)
const FLASH_FS = `uniform vec3 uG, uC; uniform float uOp, uRay, uRot; varying vec2 vUv;
  void main(){ vec2 d = vUv - 0.5; float c = cos(uRot), s = sin(uRot); d = vec2(c * d.x - s * d.y, s * d.x + c * d.y); float r = length(d) * 2.0;
    float core = smoothstep(0.6, 0.0, r); core *= core;
    float rays = max(smoothstep(0.05, 0.0, abs(d.y)) * smoothstep(0.5, 0.04, abs(d.x)), smoothstep(0.05, 0.0, abs(d.x)) * smoothstep(0.42, 0.04, abs(d.y)) * 0.8);
    float a = (core * (1.0 - 0.45 * uRay) + rays * uRay) * uOp; if (a < 0.012) discard;
    gl_FragColor = vec4(mix(uG, uC, clamp(core * 1.4 + rays, 0.0, 1.0)) * 1.7, min(1.0, a)); }`;
// lance (uMode 0: thin at the origin, bright pointed head) or beam (uMode 1: constant width, scrolling pulses)
const STREAK_FS = `uniform vec3 uG, uC; uniform float uOp, uMode, uTime; varying vec2 vUv;
  void main(){ float x = abs(vUv.x - 0.5) * 2.0, y = vUv.y; float w = mix(pow(y, 0.55) * smoothstep(1.0, 0.86, y), smoothstep(0.0, 0.04, y) * smoothstep(1.0, 0.9, y), uMode); if (x > w) discard;
    float core = 1.0 - x / max(w, 1e-3); float pulse = mix(1.0, 0.72 + 0.28 * sin(y * 26.0 - uTime * 34.0), uMode);
    gl_FragColor = vec4(mix(uG, uC, core * core) * 1.6, clamp(core * (0.25 + 0.75 * mix(y, 1.0, uMode)) * pulse * uOp * 1.3, 0.0, 1.0)); }`;
const COL_FS = `uniform vec3 uG, uC; uniform float uOp; varying vec2 vUv;
  void main(){ float y = vUv.y; gl_FragColor = vec4(mix(uC, uG, y) * 1.4, uOp * (0.3 + 0.7 * pow(1.0 - y, 1.5))); }`;
const RIB_VS = 'attribute vec2 aK; varying vec2 vK; void main(){ vK = aK; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const RIB_FS = `uniform vec3 uG, uC; uniform float uOp; varying vec2 vK;
  void main(){ float f = vK.x, v = vK.y; float cut = (1.0 - f) * 0.85; if (v < cut) discard; float w = (v - cut) / max(1e-3, 1.0 - cut), edge = smoothstep(0.45, 1.0, w);
    gl_FragColor = vec4(mix(uG, uC, edge * f) * 1.5, clamp(f * (0.12 + 0.88 * edge) * uOp, 0.0, 1.0)); }`;

// ---- cached canvas textures (white, tinted by the material colour)
const TEX = {};
function canvasTex(key, size, draw) {
  if (TEX[key]) return TEX[key];
  const cv = document.createElement('canvas'); cv.width = cv.height = size; const c = cv.getContext('2d'); c.translate(size / 2, size / 2); draw(c, size / 2);
  const t = new THREE.CanvasTexture(cv); t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; return (TEX[key] = t);
}
const rnd = (seed) => { let s = seed * 9301 + 49297; return () => ((s = (s * 9301 + 49297) % 233280) / 233280); };
function drawCracks(c, R, seed, fine) {
  const r = rnd(seed); c.strokeStyle = '#fff'; c.lineCap = 'round';
  for (let k = 0; k < 8; k++) { let a = k / 8 * TAU + r() * 0.5, d = R * 0.08, w = fine ? 1.6 : 2.6; c.beginPath(); c.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    const reach = R * (0.55 + r() * 0.4); while (d < reach) { d += R * (0.1 + r() * 0.14); a += (r() - 0.5) * 0.8; c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
      if (r() < 0.35) { const b = a + (r() < 0.5 ? 0.9 : -0.9), l = R * (0.1 + r() * 0.16); c.moveTo(Math.cos(a) * d, Math.sin(a) * d); c.lineTo(Math.cos(a) * d + Math.cos(b) * l, Math.sin(a) * d + Math.sin(b) * l); c.moveTo(Math.cos(a) * d, Math.sin(a) * d); } }
    c.lineWidth = w; c.stroke(); }
}
const crackTex = (v) => canvasTex('crack' + v, 64, (c, R) => drawCracks(c, R, 7 + v * 13, true));
const scorchTex = (v) => canvasTex('scorch' + v, 64, (c, R) => { const g = c.createRadialGradient(0, 0, 0, 0, 0, R * 0.94); g.addColorStop(0, 'rgba(255,255,255,0.85)'); g.addColorStop(0.55, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, R * 0.94, 0, 7); c.fill(); drawCracks(c, R, 7 + v * 13, false); });
const glyphTex = () => canvasTex('glyph', 128, (c, R) => { c.strokeStyle = '#fff'; c.lineWidth = 3; c.beginPath(); c.arc(0, 0, R * 0.92, 0, 7); c.stroke(); c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, R * 0.8, 0, 7); c.stroke(); c.beginPath(); c.arc(0, 0, R * 0.42, 0, 7); c.stroke();
  for (let k = 0; k < 24; k++) { const a = k / 24 * TAU, l = k % 2 ? 0.86 : 0.83; c.beginPath(); c.moveTo(Math.cos(a) * R * 0.8, Math.sin(a) * R * 0.8); c.lineTo(Math.cos(a) * R * l * 1.07, Math.sin(a) * R * l * 1.07); c.stroke(); }
  c.lineWidth = 2; for (let j = 0; j < 2; j++) { c.beginPath(); for (let k = 0; k <= 3; k++) { const a = k / 3 * TAU + j * Math.PI / 3 - Math.PI / 2; c[k ? 'lineTo' : 'moveTo'](Math.cos(a) * R * 0.8, Math.sin(a) * R * 0.8); } c.stroke(); }
  c.fillStyle = '#fff'; for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; c.beginPath(); c.arc(Math.cos(a) * R * 0.6, Math.sin(a) * R * 0.6, 3, 0, 7); c.fill(); } });

const texMat = (map, add) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending });
const MAKE = {
  ring: () => new THREE.Mesh(FLAT, shader(RING_FS, { uIn: { value: 0 } })),
  slash: () => new THREE.Mesh(ARC, shader(SLASH_FS, { uH: { value: 0 }, uT: { value: 0 }, uDir: { value: 1 }, uA: { value: 1 }, uR0: { value: 1 }, uR1: { value: 2 } }, SLASH_VS)),
  flash: () => new THREE.Mesh(QUAD, shader(FLASH_FS, { uRay: { value: 1 }, uRot: { value: 0 } })),
  streak: () => new THREE.Mesh(STRIP, shader(STREAK_FS, { uMode: { value: 0 }, uTime: { value: 0 } })),
  col: () => new THREE.Mesh(TUBE, shader(COL_FS, {})),
  scorch: () => new THREE.Mesh(FLAT, texMat(scorchTex(0), false)),
  glow: () => new THREE.Mesh(FLAT, texMat(crackTex(0), true)),
};
const NO_TRAIL = /^(roll|dash|hit|stagger|die|pickup|drink|interact|mount|dismount|block|parry|bow_|z_|boss_|cast_channel|wd_bandage|wd_breath|sh_|bo_beam|bo_spinshot|bo_dash)/;
const V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3(), BOX = new THREE.Box3(), M4 = new THREE.Matrix4();
const ease3 = (k) => 1 - (1 - k) * (1 - k) * (1 - k);

// Weapon / limb trail: a ribbon between two points sampled every frame (spline sub-sampled) while the point moves fast.
class Ribbon {
  constructor(scene, n = 44) {
    this.n = n; this.pts = new Float32Array(n * 6); this.age = new Float32Array(n); this.str = new Float32Array(n); this.count = 0; this.life = 0.15;
    const g = new THREE.BufferGeometry(); this.pos = new Float32Array(n * 6); this.k = new Float32Array(n * 4); const idx = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('aK', new THREE.BufferAttribute(this.k, 2)); g.setIndex(idx); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, shader(RIB_FS, {}, RIB_VS)); this.mesh.frustumCulled = false; this.mesh.renderOrder = 9; this.mesh.visible = false; scene.add(this.mesh);
    this.prevT = new THREE.Vector3(); this.prevB = new THREE.Vector3(); this.prev2T = new THREE.Vector3(); this.prev2B = new THREE.Vector3(); this.rel = new THREE.Vector3(); this.has = 0; this.on = false;
  }
  push(tx, ty, tz, bx, by, bz, s) {
    const n = this.n; this.pts.copyWithin(6, 0, (n - 1) * 6); this.age.copyWithin(1, 0, n - 1); this.str.copyWithin(1, 0, n - 1);
    const p = this.pts; p[0] = tx; p[1] = ty; p[2] = tz; p[3] = bx; p[4] = by; p[5] = bz; this.age[0] = 0; this.str[0] = s; if (this.count < n) this.count++;
  }
  // tip / base = this frame's world points; active = keep drawing
  sample(tip, base, active, strength, dt) {
    if (active && this.has >= 1) {
      const d = tip.distanceTo(this.prevT), steps = Math.max(1, Math.min(6, Math.ceil(d / 0.14)));
      if (!this.on) this.push(this.prevT.x, this.prevT.y, this.prevT.z, this.prevB.x, this.prevB.y, this.prevB.z, 0);
      for (let i = 1; i <= steps; i++) { const u = i / steps, h = this.has >= 2 ? u * (1 - u) * 0.5 : 0; // quadratic bend from the previous segment keeps fast arcs round
        this.push(this.prevT.x + (tip.x - this.prevT.x) * u + (this.prevT.x * 2 - this.prev2T.x - tip.x) * h, this.prevT.y + (tip.y - this.prevT.y) * u + (this.prevT.y * 2 - this.prev2T.y - tip.y) * h, this.prevT.z + (tip.z - this.prevT.z) * u + (this.prevT.z * 2 - this.prev2T.z - tip.z) * h,
          this.prevB.x + (base.x - this.prevB.x) * u + (this.prevB.x * 2 - this.prev2B.x - base.x) * h, this.prevB.y + (base.y - this.prevB.y) * u + (this.prevB.y * 2 - this.prev2B.y - base.y) * h, this.prevB.z + (base.z - this.prevB.z) * u + (this.prevB.z * 2 - this.prev2B.z - base.z) * h, strength);
        this.age[0] = (1 - u) * dt; }
    }
    this.on = active && this.has >= 1; this.prev2T.copy(this.has ? this.prevT : tip); this.prev2B.copy(this.has ? this.prevB : base); this.prevT.copy(tip); this.prevB.copy(base); if (this.has < 2) this.has++;
  }
  update(dt) {
    let c = this.count; for (let i = 0; i < c; i++) this.age[i] += dt; while (c > 0 && this.age[c - 1] > this.life) c--; this.count = c;
    if (c < 2) { if (this.mesh.visible) { this.mesh.visible = false; this.mesh.geometry.setDrawRange(0, 0); } return; }
    const P = this.pos, K = this.k, S = this.pts;
    for (let i = 0; i < c; i++) { const f = Math.max(0, 1 - this.age[i] / this.life) * this.str[i], a = i * 6, b = i * 4;
      P[a] = S[a]; P[a + 1] = S[a + 1]; P[a + 2] = S[a + 2]; P[a + 3] = S[a + 3]; P[a + 4] = S[a + 4]; P[a + 5] = S[a + 5]; K[b] = f; K[b + 1] = 1; K[b + 2] = f; K[b + 3] = 0; }
    const g = this.mesh.geometry; g.attributes.position.needsUpdate = true; g.attributes.aK.needsUpdate = true; g.setDrawRange(0, (c - 1) * 6); this.mesh.visible = true;
  }
  color(E) { const u = this.mesh.material.uniforms; u.uG.value.set(E.glow); u.uC.value.set(E.core); }
}

export class VFX {
  constructor(game) {
    this.g = game; const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX * 3); this.col = new Float32Array(MAX * 3); this.size = new Float32Array(MAX); this.alpha = new Float32Array(MAX);
    this.vel = new Float32Array(MAX * 3); this.life = new Float32Array(MAX); this.max = new Float32Array(MAX); this.s0 = new Float32Array(MAX); this.grav = new Float32Array(MAX); this.drag = new Float32Array(MAX);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1)); geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.points.frustumCulled = false; this.points.renderOrder = 8; game.scene.add(this.points);
    // soft pool: normal-blended puffs (dust, smoke, frost mist) that grow as they fade
    const sg = new THREE.BufferGeometry(); this.sp = new Float32Array(MAXS * 3); this.sc = new Float32Array(MAXS * 3); this.ss = new Float32Array(MAXS); this.sa = new Float32Array(MAXS);
    this.sv = new Float32Array(MAXS * 3); this.sl = new Float32Array(MAXS); this.sm = new Float32Array(MAXS); this.s0s = new Float32Array(MAXS); this.sgr = new Float32Array(MAXS); this.sop = new Float32Array(MAXS);
    sg.setAttribute('position', new THREE.BufferAttribute(this.sp, 3)); sg.setAttribute('color', new THREE.BufferAttribute(this.sc, 3)); sg.setAttribute('size', new THREE.BufferAttribute(this.ss, 1)); sg.setAttribute('alpha', new THREE.BufferAttribute(this.sa, 1));
    this.soft = new THREE.Points(sg, new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: FS_SOFT, transparent: true, depthWrite: false }));
    this.soft.frustumCulled = false; this.soft.renderOrder = 7; game.scene.add(this.soft);
    this.next = 0; this.snext = 0; this.live = 0; this.slive = 0; this.items = []; this.later = []; this.pools = {}; this.c = new THREE.Color(); this.c2 = new THREE.Color();
    this.ribbons = [0, 1, 2, 3].map(() => new Ribbon(game.scene)); this.trailEl = null; this.trailT = 0; this.clock = 0;
  }

  // ---------- particles ----------
  emit(p, o) {
    const n = o.count || 12; this.c.set(o.color); this.c2.set(o.core ?? o.color); this.live = Math.max(this.live, 2);
    for (let k = 0; k < n; k++) {
      const i = this.next; this.next = (this.next + 1) % MAX;
      const a = Math.random() * TAU, up = (o.up ?? 0.5) * (0.5 + Math.random()), sp = (o.speed ?? 3) * (0.35 + Math.random() * 0.65);
      let dx = Math.cos(a), dz = Math.sin(a);
      if (o.dir) { const sx = o.spread ?? 0.5; dx = o.dir.x + (Math.random() - 0.5) * sx * 2; dz = o.dir.z + (Math.random() - 0.5) * sx * 2; }
      const r = (o.radius || 0) * (o.rim ? 1 : Math.sqrt(Math.random()));
      this.pos[i * 3] = p.x + Math.cos(a) * r; this.pos[i * 3 + 1] = (p.y ?? 0) + (o.y ?? 0.6) + (Math.random() - 0.5) * (o.yJitter ?? 0.3); this.pos[i * 3 + 2] = p.z + Math.sin(a) * r;
      this.vel[i * 3] = dx * sp; this.vel[i * 3 + 1] = up * sp + (o.rise || 0); this.vel[i * 3 + 2] = dz * sp;
      const c = Math.random() < (o.coreMix ?? 0.35) ? this.c2 : this.c; this.col[i * 3] = c.r; this.col[i * 3 + 1] = c.g; this.col[i * 3 + 2] = c.b;
      this.max[i] = this.life[i] = (o.life || 0.6) * (0.6 + Math.random() * 0.8); this.s0[i] = (o.size || 5) * (0.6 + Math.random() * 0.8);
      this.grav[i] = o.grav ?? 4; this.drag[i] = o.drag ?? 2.2;
    }
  }
  // soft puffs: { count, color, speed, up, radius, rim, y, life, size, grav, rise, opacity, dir, spread }
  puff(p, o) {
    const n = o.count || 4; this.c.set(o.color || '#a89070'); this.slive = Math.max(this.slive, 2);
    for (let k = 0; k < n; k++) {
      const i = this.snext; this.snext = (this.snext + 1) % MAXS;
      const a = Math.random() * TAU, sp = (o.speed ?? 0.8) * (0.4 + Math.random() * 0.6), r = (o.radius || 0) * (o.rim ? 1 : Math.sqrt(Math.random()));
      let dx = Math.cos(a), dz = Math.sin(a); if (o.dir) { const sx = o.spread ?? 0.5; dx = o.dir.x + (Math.random() - 0.5) * sx * 2; dz = o.dir.z + (Math.random() - 0.5) * sx * 2; }
      this.sp[i * 3] = p.x + Math.cos(a) * r; this.sp[i * 3 + 1] = (p.y ?? 0) + (o.y ?? 0.25) + Math.random() * 0.2; this.sp[i * 3 + 2] = p.z + Math.sin(a) * r;
      this.sv[i * 3] = dx * sp; this.sv[i * 3 + 1] = (o.up ?? 0.3) * sp + (o.rise || 0); this.sv[i * 3 + 2] = dz * sp;
      const sh = 0.85 + Math.random() * 0.3; this.sc[i * 3] = this.c.r * sh; this.sc[i * 3 + 1] = this.c.g * sh; this.sc[i * 3 + 2] = this.c.b * sh;
      this.sm[i] = this.sl[i] = (o.life || 0.8) * (0.7 + Math.random() * 0.6); this.s0s[i] = (o.size || 12) * (0.7 + Math.random() * 0.6); this.sgr[i] = o.grav ?? -0.3; this.sop[i] = o.opacity ?? 0.5;
    }
  }
  // element-flavoured burst: sparks + glow motes + the element's own debris / smoke
  burst(p, el, power = 1, extra = {}) {
    const E = elemOf(el), pw = Math.min(power, 2.4);
    this.emit(p, { count: Math.round(22 * pw), color: E.glow, core: E.core, speed: 4.5 * pw, up: 0.6, life: 0.5, size: 6, grav: E.grav, rise: E.rise, ...extra });
    this.emit(p, { count: Math.round(8 * pw), color: E.core, core: '#ffffff', speed: 8 * pw, up: 0.5, life: 0.22, size: 3.5, grav: 6, drag: 4, y: extra.y, dir: extra.dir, spread: extra.spread, radius: extra.radius });
    if (el === 'shadow') { this.puff(p, { count: Math.round(5 * pw), color: E.smoke, speed: 1.4, up: 0.4, life: 0.9, size: 14, grav: -0.6, opacity: 0.6, y: extra.y ?? 0.6, radius: extra.radius }); this.emit(p, { count: Math.round(8 * pw), color: E.glow, core: E.core, speed: 1.2, up: 0.4, life: 0.9, size: 5, grav: -1.2, coreMix: 0.1, y: extra.y }); }
    else if (el === 'frost') { this.emit(p, { count: Math.round(10 * pw), color: '#ffffff', core: E.glow, speed: 6 * pw, up: 1.2, life: 0.4, size: 3, grav: 9, y: extra.y }); this.puff(p, { count: Math.round(4 * pw), color: E.smoke, speed: 1.2, up: 0.1, life: 0.9, size: 13, grav: 0.2, opacity: 0.32, y: 0.2, radius: extra.radius }); }
    else if (el === 'fire') { this.puff(p, { count: Math.round(4 * pw), color: E.smoke, speed: 0.9, up: 0.5, life: 1.1, size: 13, grav: -1.4, opacity: 0.45, y: extra.y ?? 0.6, radius: extra.radius }); this.emit(p, { count: Math.round(7 * pw), color: '#ff4a10', core: '#ffb060', speed: 1.4, up: 1, rise: 1.2, life: 0.9, size: 3.5, grav: -1.2, drag: 1, y: extra.y, radius: extra.radius }); }
    else if (el === 'storm') this.emit(p, { count: Math.round(10 * pw), color: E.core, core: '#ffffff', speed: 11 * pw, up: 0.4, life: 0.12, size: 4, grav: 0, drag: 0, y: extra.y });
    else if (el === 'holy') this.emit(p, { count: Math.round(9 * pw), color: E.glow, core: E.core, speed: 0.8, up: 1, rise: 2.4, life: 0.9, size: 4, grav: -0.6, radius: 0.4 + (extra.radius || 0), y: extra.y });
    else if (el === 'nature') this.emit(p, { count: Math.round(8 * pw), color: '#4aa83a', core: E.core, speed: 2.4, up: 1.2, life: 1.0, size: 4.5, grav: 2.2, drag: 3, y: extra.y });
    else this.puff(p, { count: Math.round(4 * pw), color: E.smoke, speed: 1.6, up: 0.25, life: 0.7, size: 11, grav: -0.2, opacity: el === 'steel' ? 0.25 : 0.45, y: 0.2, radius: extra.radius });
  }
  dust(p, radius = 0.6, n = 6, dir = null) { this.puff(p, { count: n, color: '#a89070', speed: 1.8, up: 0.2, radius, life: 0.7, size: 12, grav: -0.2, opacity: 0.42, y: 0.15, dir, spread: 0.7 }); }

  // where the caster's power gathers: staff tip / fist / palm (world space, written into out)
  handPoint(out, left = false) {
    const a = this.g.player?.actor, b = a?.rig?.b; if (!b) return out.set(0, 1.1, 0);
    const st = a.rig.stance, h = (left || st === 'bow') && st !== 'staff' ? b.leftHand : b.rightHand, w = this._weapon(h);
    if (w && (st === 'staff' || st === 'sword' || st === 'greatsword' || st === 'dual' || st === 'sword_shield')) { w.updateWorldMatrix(true, false); return out.copy(w.userData._tip).applyMatrix4(w.matrixWorld); }
    h.updateWorldMatrix(true, false); return out.setFromMatrixPosition(h.matrixWorld);
  }
  // energy gathering before a skill fires: motes spiral into the hand / weapon tip, a glow swells there, a light warms up.
  // p === player.pos follows the caster's hand; any other point charges on the spot.
  charge(p, el, dur = 0.5) {
    const E = elemOf(el), follow = p === this.g.player?.pos, at = new THREE.Vector3(p.x, follow ? 1.1 : 0.4, p.z), orb = this._flash(at, el, 0.1, 0); let acc = 0;
    const light = dur > 0.3 && this.g.fxLight ? this.g.fxLight(at, E.glow, 0, 4) : null;
    this.add(orb, dur + 0.06, (t, dt) => { const k = Math.min(1, t / dur); if (follow) this.handPoint(at); orb.position.copy(at); this._face(orb);
      const s = (0.18 + 0.5 * k * k) * (1 + 0.12 * Math.sin(t * 46)); orb.scale.setScalar(t > dur ? s * 1.8 : s); orb.material.uniforms.uOp.value = t > dur ? 0.9 : 0.35 + 0.5 * k; orb.material.uniforms.uRay.value = t > dur ? 1 : 0.25 * k;
      if (light) { light.position.copy(at); light.intensity = 3.5 * k; }
      acc += dt * (26 + 30 * k); while (acc >= 1) { acc -= 1; this.emit(at, { count: 1, color: E.glow, core: E.core, speed: -3.2, up: 0, radius: 0.75, rim: true, y: 0, yJitter: 0.9, life: 0.2, size: 4.5, grav: 0, drag: 0 }); } },
    () => { if (light) light.userData.free = true; });
  }
  trail(from, to, el, n = 14) { const E = elemOf(el); for (let k = 0; k <= n; k++) { const t = k / n; V1.set(from.x + (to.x - from.x) * t, 0, from.z + (to.z - from.z) * t); this.emit(V1, { count: 2, color: E.glow, core: E.core, speed: 0.6, up: 0.4, life: 0.4 + t * 0.2, size: 5, grav: E.grav * 0.3, y: 0.9 }); } }

  // ---------- meshes ----------
  // step(t, dt) runs every frame; pooled meshes (userData.pool) are recycled, anything else calls end() to clean up
  add(m, life, step, end) { this.g.scene.add(m); this.items.push({ m, t: 0, life, step, end }); step?.(0, 0); return m; }
  after(t, fn) { this.later.push({ t, fn }); }
  _get(kind, el) { const pool = this.pools[kind] || (this.pools[kind] = []); const m = pool.pop() || MAKE[kind](); m.userData.pool = kind; m.frustumCulled = false; m.renderOrder = 8; m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
    if (el !== undefined && m.material.uniforms) { const E = elemOf(el), u = m.material.uniforms; u.uG.value.set(E.glow); u.uC.value.set(E.core); u.uOp.value = 1; } return m; }
  _face(m) { const cam = this.g.px?.cam; if (cam) m.quaternion.copy(cam.quaternion); }
  _flash(p, el, size, ray) { const m = this._get('flash', el); m.position.set(p.x, p.y ?? 1, p.z); m.scale.setScalar(size); m.material.uniforms.uRay.value = ray; m.material.uniforms.uRot.value = 0; m.renderOrder = 10; this._face(m); return m; }

  shockwave(p, radius, el, dur = 0.45, width = 0.35) {
    const m = this._get('ring', el), u = m.material.uniforms; m.position.set(p.x, 0.08, p.z); m.scale.setScalar(0.2); u.uIn.value = 0;
    return this.add(m, dur, (t) => { const k = t / dur, r = 0.2 + radius * ease3(k); m.scale.setScalar(r); u.uIn.value = Math.max(0, 1 - (width * (1 + k)) / Math.max(r, 0.01)); u.uOp.value = (1 - k * k) * 0.95; });
  }
  // dark scorch / frost patch with cracks; the cracks glow hot for a moment and cool down
  decal(p, radius, el, dur = 2.5) {
    const E = elemOf(el), v = (Math.random() * 3) | 0, m = this._get('scorch'), rot = Math.random() * 6;
    m.material.map = scorchTex(v); m.material.color.set(E.dark); m.material.opacity = 0.85; m.rotation.y = rot; m.scale.setScalar(radius); m.position.set(p.x, 0.05, p.z); m.renderOrder = 3;
    const gl = this._get('glow'); gl.material.map = crackTex(v); gl.material.color.set(E.glow); gl.rotation.y = rot; gl.scale.setScalar(radius); gl.position.set(p.x, 0.06, p.z); gl.renderOrder = 4;
    const hot = Math.min(0.9, dur * 0.5); this.add(gl, hot, (t) => { const k = t / hot; gl.material.opacity = (1 - k) * (1 - k); });
    return this.add(m, dur, (t) => { m.material.opacity = 0.85 * Math.min(1, (dur - t) / (dur * 0.5)); });
  }
  crack(p, radius, el, dur = 3) { return this.decal(p, radius, el, dur); }
  column(p, el, height = 6, radius = 0.6, dur = 0.6) { // light pillar (holy smite, summon, lightning): soft shell + white core
    const m = this._get('col', el), c = this._get('col', el), u = m.material.uniforms, uc = c.material.uniforms; uc.uG.value.set('#ffffff');
    m.position.set(p.x, 0, p.z); c.position.set(p.x, 0, p.z);
    this.add(c, dur * 0.6, (t) => { const k = t / (dur * 0.6); c.scale.set(radius * 0.4 * (1 - k), height, radius * 0.4 * (1 - k)); uc.uOp.value = 1 - k; });
    return this.add(m, dur, (t) => { const k = t / dur, s = radius * (k < 0.12 ? 0.5 + k * 4.2 : 1 - (k - 0.12) * 0.8); m.scale.set(s, height, s); u.uOp.value = (1 - k) * 0.8; });
  }
  glyph(p, radius, el, dur = 1.2) { // magic circle on the ground: scales in with a little overshoot, turns, fades
    const E = elemOf(el), m = this._get('glow'); m.material.map = glyphTex(); m.material.color.set(E.glow); m.position.set(p.x, 0.07, p.z); m.renderOrder = 4; let rot = Math.random() * 6;
    return this.add(m, dur, (t, dt) => { const k = t / dur, a = Math.min(1, t / 0.18); rot += dt * 1.6; m.rotation.y = rot; m.material.opacity = Math.min(1, t / 0.1) * Math.min(1, (dur - t) / Math.min(0.4, dur * 0.4)) * (0.75 + 0.2 * Math.sin(t * 9)); m.scale.setScalar(radius * (0.5 + 0.5 * (1 + 2.4 * (a - 1) ** 3 + 1.4 * (a - 1) ** 2))); void k; });
  }
  afterimage(actor, el, n = 4, gap = 0.05) { // fading ghost copies along a dash
    for (let k = 0; k < n; k++) this.after(k * gap, () => {
      const ghost = skClone(actor.root), E = elemOf(el), mat = new THREE.MeshBasicMaterial({ color: k % 2 ? E.core : E.glow, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
      ghost.traverse((o) => { if (o.isMesh) { o.material = mat; o.layers.set(0); } });
      const holder = new THREE.Group(); holder.position.copy(actor.group.position); holder.quaternion.copy(actor.group.quaternion); holder.scale.copy(actor.group.scale); holder.add(ghost);
      this.add(holder, 0.32, (t) => { mat.opacity = 0.5 * (1 - t / 0.32) ** 2; }, () => mat.dispose());
    });
  }
  // Sweeping crescent: revealed head-first over the first third, pointed at both ends, then the tail catches up while it fades.
  slash(p, yaw, range, angleDeg, el, dir = 1, dur = 0.32, y = 0.9, tilt = 0) {
    const E = elemOf(el), a = THREE.MathUtils.degToRad(angleDeg), m = this._get('slash', el), u = m.material.uniforms;
    u.uA.value = a; u.uR0.value = range * 0.42; u.uR1.value = range; u.uDir.value = dir; u.uH.value = 0; u.uT.value = 0;
    m.position.set(p.x, y, p.z); m.rotation.set(tilt, yaw, 0, 'YXZ'); const px = p.x, pz = p.z; let shed = 0;
    return this.add(m, dur, (t) => {
      const k = t / dur, sw = Math.min(1, k / 0.34), h = ease3(sw); u.uH.value = h; u.uT.value = k < 0.2 ? 0 : Math.pow((k - 0.2) / 0.8, 1.6) * 0.92; u.uOp.value = k < 0.4 ? 1 : 1 - (k - 0.4) / 0.6;
      while (shed < h * 7) { const th = yaw + (dir > 0 ? -a / 2 + a * (shed / 7) : a / 2 - a * (shed / 7)); shed++;
        V1.set(px + Math.sin(th) * range, 0, pz + Math.cos(th) * range); V2.set(Math.sin(th), 0, Math.cos(th)); this.emit(V1, { count: 3, color: E.glow, core: E.core, speed: 3.2, up: 0.4, life: 0.3, size: 5, grav: E.grav, y, dir: V2, spread: 0.5 }); }
    });
  }
  streak(from, dir, length, el, width = 0.5, dur = 0.25, y = 0.9) { // tapered lance of light for thrusts / dashes
    const m = this._get('streak', el), u = m.material.uniforms; u.uMode.value = 0; m.rotation.y = Math.atan2(dir.x, dir.z); m.position.set(from.x, y, from.z); m.scale.set(width * 1.5, 1, length);
    return this.add(m, dur, (t) => { const k = t / dur; u.uOp.value = (1 - k) * (1 - k); m.scale.x = width * 1.5 * (1 - k * 0.7); });
  }
  // held beam that follows the caster's facing: outer glow + white core + muzzle bloom, pulses scroll down its length
  beam(src, length, width, el, dur) {
    const E = elemOf(el), a = this._get('streak', el), b = this._get('streak', el), orb = this._flash(src.pos, el, 1, 0.6), ua = a.material.uniforms, ub = b.material.uniforms; ua.uMode.value = ub.uMode.value = 1; ub.uG.value.set('#ffffff'); let acc = 0;
    this.add(b, dur, (t) => { ub.uOp.value = Math.min(1, t / 0.06) * Math.min(1, (dur - t) / 0.15); ub.uTime.value = t * 1.6; });
    this.add(orb, dur, (t) => { this._face(orb); orb.scale.setScalar(width * (1.5 + 0.25 * Math.sin(t * 40))); orb.material.uniforms.uRot.value = t * 5; orb.material.uniforms.uOp.value = Math.min(1, (dur - t) / 0.15); });
    return this.add(a, dur, (t, dt) => { const yaw = src.actor.yaw, sx = Math.sin(yaw), sz = Math.cos(yaw), inn = Math.min(1, t / 0.08), w = width * (0.9 + 0.12 * Math.sin(t * 31)) * inn;
      a.position.set(src.pos.x + sx * 0.6, 1.2, src.pos.z + sz * 0.6); a.rotation.y = yaw; a.scale.set(w * 1.5, 1, length * inn); b.position.copy(a.position); b.position.y = 1.22; b.rotation.y = yaw; b.scale.set(w * 0.5, 1, length * inn);
      orb.position.set(a.position.x, 1.25, a.position.z); ua.uOp.value = 0.85 * Math.min(1, (dur - t) / 0.15); ua.uTime.value = t;
      acc += dt * 60; while (acc >= 1) { acc -= 1; const d = Math.random() * length * inn; V1.set(a.position.x + sx * d, 0, a.position.z + sz * d); this.emit(V1, { count: 1, color: E.glow, core: E.core, speed: 1.6, up: 0.6, life: 0.3, size: 5, grav: E.grav * 0.3, y: 1.2, yJitter: width * 0.5 }); }
      V1.set(a.position.x + sx * length * inn, 0, a.position.z + sz * length * inn); if (Math.random() < dt * 30) this.emit(V1, { count: 2, color: E.glow, core: E.core, speed: 3, up: 0.8, life: 0.3, size: 5, grav: 3, y: 0.3 }); });
  }
  // impact frame: camera-facing star that pops and collapses (the single brightest frame of a hit)
  flash(p, el, size = 1.2, dur = 0.14, ray = 1) {
    const m = this._flash(p, el, size, ray), u = m.material.uniforms; u.uRot.value = Math.random() * 1.5;
    return this.add(m, dur, (t) => { const k = t / dur; this._face(m); m.scale.setScalar(size * (k < 0.25 ? 0.6 + 1.6 * k : 1 - 0.55 * (k - 0.25))); u.uOp.value = k < 0.3 ? 1 : 1 - (k - 0.3) / 0.7; });
  }
  // a hit landing on something: star flash + ring pop + directional sparks (+ light on heavy hits)
  impact(p, el, power = 1, dir = null) {
    const E = elemOf(el), y = p.y > 0.2 ? p.y : 1.0; V3.set(p.x, y, p.z);
    this.flash(V3, el, 0.9 + 0.7 * power, 0.1 + 0.05 * power);
    const r = this._flash(V3, el, 0.2, 0), u = r.material.uniforms; u.uG.value.set(E.core); this.add(r, 0.2, (t) => { const k = t / 0.2; this._face(r); r.scale.setScalar((0.5 + 1.6 * ease3(k)) * power); u.uOp.value = (1 - k) * 0.55; });
    this.emit(V3, { count: Math.round(10 * power), color: E.glow, core: E.core, speed: 7 * power, up: 0.5, life: 0.26, size: 4.5, grav: 7, drag: 3, y: 0, dir, spread: 0.9 });
    if (power >= 1.2 && this.g.flashLight) this.g.flashLight(V3, E.glow, 5 * power, 5);
  }
  // lingering aftermath on the ground: embers (fire), crawling mist (frost / shadow), motes (holy / nature), arcs (storm)
  linger(p, radius, el, dur = 2) {
    const E = elemOf(el), x = p.x, z = p.z, hold = new THREE.Object3D(); let acc = 0; const rate = Math.min(26, 6 + radius * 5);
    return this.add(hold, dur, (t, dt) => { acc += dt * rate * (1 - t / dur); while (acc >= 1) { acc -= 1; V1.set(x, 0, z);
      if (el === 'fire') { this.emit(V1, { count: 1, color: '#ff5a14', core: E.core, speed: 0.3, up: 1, rise: 1.4 + Math.random(), radius, life: 0.9, size: 3.5, grav: -0.8, drag: 0.6, y: 0.1 }); if (Math.random() < 0.3) this.puff(V1, { count: 1, color: E.smoke, speed: 0.3, rise: 0.8, radius: radius * 0.8, life: 1.3, size: 13, opacity: 0.3 }); }
      else if (el === 'frost') { if (Math.random() < 0.5) this.puff(V1, { count: 1, color: E.smoke, speed: 0.5, up: 0, radius, life: 1.4, size: 15, grav: 0, opacity: 0.22, y: 0.1 }); else this.emit(V1, { count: 1, color: '#ffffff', core: E.glow, speed: 0.1, up: 0.2, radius, life: 0.5, size: 3, grav: -0.3, y: 0.15, yJitter: 0.5 }); }
      else if (el === 'shadow') { if (Math.random() < 0.5) this.puff(V1, { count: 1, color: E.smoke, speed: 0.4, rise: 0.5, radius, life: 1.3, size: 14, opacity: 0.4 }); else this.emit(V1, { count: 1, color: E.glow, core: E.core, speed: 0.2, up: 1, rise: 0.9, radius, life: 0.9, size: 4, grav: -0.5, coreMix: 0.15, y: 0.1 }); }
      else if (el === 'storm') this.emit(V1, { count: 2, color: E.core, core: '#ffffff', speed: 5, up: 0.3, radius, life: 0.1, size: 3.5, grav: 0, drag: 0, y: 0.15, yJitter: 0.1 });
      else if (el === 'holy' || el === 'nature') this.emit(V1, { count: 1, color: E.glow, core: E.core, speed: 0.15, up: 1, rise: 1.2, radius, life: 1.0, size: 3.5, grav: -0.4, y: 0.1 });
      else this.puff(V1, { count: 1, color: E.smoke, speed: 0.4, rise: 0.3, radius, life: 1.0, size: 11, opacity: 0.25 }); } });
  }
  // rising double helix around a point (buffs, heals, summons)
  helix(p, el, radius = 0.7, height = 2, dur = 0.8, color = null) {
    const E = elemOf(el), x = p.x, z = p.z, hold = new THREE.Object3D(), a0 = Math.random() * 6; let acc = 0;
    return this.add(hold, dur, (t, dt) => { acc += dt * 70; while (acc >= 1) { acc -= 1; const k = t / dur; for (let s = 0; s < 2; s++) { const a = a0 + k * 9 + s * Math.PI; V1.set(x + Math.cos(a) * radius * (1 - k * 0.4), k * height, z + Math.sin(a) * radius * (1 - k * 0.4));
      this.emit(V1, { count: 1, color: color || E.glow, core: E.core, speed: 0.15, up: 0.3, rise: 0.5, life: 0.45, size: 5, grav: 0, y: 0.1, yJitter: 0.05 }); } } });
  }

  // ---------- projectiles (combat.js) ----------
  projTrail(pr, dt) {
    const m = pr.m, el = pr.hit?.element, E = elemOf(el), kind = m.userData.kind || 'bolt', elem = el && el !== 'neutral'; V1.set(m.position.x, 0, m.position.z); const y = m.position.y;
    pr._acc = (pr._acc || 0) + dt * (kind === 'arrow' || kind === 'knife' ? 45 : kind === 'stone' ? 30 : 90);
    while (pr._acc >= 1) { pr._acc -= 1;
      if (kind === 'arrow' || kind === 'knife') { if (elem) this.emit(V1, { count: 1, color: E.glow, core: E.core, speed: 0.5, up: 0.2, y, yJitter: 0.08, life: 0.28, size: 4, grav: E.grav * 0.3 }); else this.emit(V1, { count: 1, color: '#c8d8e8', core: '#ffffff', speed: 0.2, up: 0, y, yJitter: 0.04, life: 0.12, size: 2.5, grav: 0 }); }
      else if (kind === 'stone') this.puff(V1, { count: 1, color: '#9a9080', speed: 0.2, up: 0, life: 0.3, size: 5, opacity: 0.3, y: y - 0.1, grav: 0 });
      else { this.emit(V1, { count: 1, color: E.glow, core: E.core, speed: 0.7, up: 0.3, y, yJitter: 0.16, life: 0.34, size: kind === 'bolt' ? 5 : 6, grav: E.grav * 0.4 });
        if (el === 'fire' && Math.random() < 0.25) this.puff(V1, { count: 1, color: E.smoke, speed: 0.2, rise: 0.6, life: 0.6, size: 8, opacity: 0.3, y: y - 0.1 });
        if (el === 'frost' && Math.random() < 0.3) this.puff(V1, { count: 1, color: E.smoke, speed: 0.2, up: 0, life: 0.6, size: 8, opacity: 0.22, y: y - 0.2, grav: 0.6 }); } }
  }
  projHit(pos, kind, el, dir) { if (dir) dir = V1.set(dir.x, 0, dir.z).normalize(); V2.set(pos.x, 1.1, pos.z); this.impact(V2, el || 'neutral', kind === 'arrow' || kind === 'knife' || kind === 'stone' ? 0.7 : 1.1, dir); if (kind === 'stone') this.dust(pos, 0.2, 3); }

  // ---------- weapon / limb trails ----------
  _weapon(hand) { // the held weapon under a hand bone (cached tip / base in its local space)
    const at = this.g.player?.actor?.attach; if (!hand || !at) return null;
    for (let i = 0; i < hand.children.length; i++) { const w = hand.children[i]; if (!at.includes(w) || w.userData.offhand || w.userData.vertical) continue;
      if (!w.userData._tip) { BOX.makeEmpty(); w.updateMatrixWorld(true); M4.copy(w.matrixWorld).invert(); w.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); V1.copy(o.geometry.boundingBox.min).applyMatrix4(o.matrixWorld).applyMatrix4(M4); BOX.expandByPoint(V1); V1.copy(o.geometry.boundingBox.max).applyMatrix4(o.matrixWorld).applyMatrix4(M4); BOX.expandByPoint(V1); } });
        const s = BOX.getSize(new THREE.Vector3()), ax = s.x > s.y && s.x > s.z ? 'x' : s.y > s.z ? 'y' : 'z', far = Math.abs(BOX.max[ax]) > Math.abs(BOX.min[ax]) ? BOX.max[ax] : BOX.min[ax];
        w.userData._tip = new THREE.Vector3(); w.userData._tip[ax] = far; w.userData._base = new THREE.Vector3(); w.userData._base[ax] = far * 0.3; w.userData._len = Math.abs(far); }
      return w.userData._len > 0.3 ? w : null; }
    return null;
  }
  _trails(dt) {
    const p = this.g.player, a = p?.actor, rig = a?.rig, b = rig?.b; if (!b || dt <= 0) { for (const r of this.ribbons) r.update(dt); return; }
    const name = rig.action, def = name && ACTIONS[name]; let ok = !!def && !NO_TRAIL.test(name) && !p.dead;
    if (ok) { const t = rig.actionT, ev = def.ev ?? 0.5; ok = def.wrap != null ? t > 0.08 && t < 0.88 : t > ev - 0.32 && t < (def.evs ? def.evs[def.evs.length - 1] : ev) + 0.2; }
    const E = elemOf(this.trailT > 0 ? this.trailEl : 'steel'); this.trailT -= dt;
    const st = rig.stance, gp = a.group.position;
    for (let i = 0; i < 4; i++) {
      const R = this.ribbons[i]; let have = false, thr = 7;
      if (i < 2) { const hand = i ? b.leftHand : b.rightHand, w = this._weapon(hand);
        if (w) { w.updateWorldMatrix(true, false); V1.copy(w.userData._tip).applyMatrix4(w.matrixWorld); V2.copy(w.userData._base).applyMatrix4(w.matrixWorld); have = true; thr = 6 + w.userData._len * 3; }
        else if (hand && (st === 'unarmed' || st === 'gauntlet' || (st === 'tome' && !i))) { const fore = i ? b.leftLowerArm : b.rightLowerArm; hand.updateWorldMatrix(true, false); V2.setFromMatrixPosition(hand.matrixWorld); V3.setFromMatrixPosition(fore.matrixWorld);
          V3.subVectors(V2, V3).normalize(); V1.copy(V2).addScaledVector(V3, 0.2); V2.addScaledVector(V3, -0.16); have = true; thr = 6.5; } }
      else if (st === 'unarmed' || st === 'gauntlet' || st === 'bow') { const foot = i === 2 ? b.rightFoot : b.leftFoot, leg = i === 2 ? b.rightLowerLeg : b.leftLowerLeg; if (foot && leg) { foot.updateWorldMatrix(true, false); V1.setFromMatrixPosition(foot.matrixWorld); V2.setFromMatrixPosition(leg.matrixWorld).lerp(V1, 0.45); have = true; thr = 8; } }
      if (!have) { R.has = 0; R.on = false; R.update(dt); continue; }
      const rx = V1.x - gp.x, ry = V1.y - gp.y, rz = V1.z - gp.z, sp = R.has ? Math.hypot(rx - R.rel.x, ry - R.rel.y, rz - R.rel.z) / dt : 0; R.rel.set(rx, ry, rz);
      const act = ok && sp > (R.on ? thr * 0.45 : thr); if (act && !R.on) R.color(E);
      R.sample(V1, V2, act, Math.min(1, 0.35 + sp / (thr * 2.2)), dt); R.update(dt);
    }
  }

  update(dt) {
    this.clock += dt;
    for (let i = this.later.length - 1; i >= 0; i--) { const q = this.later[i]; if ((q.t -= dt) <= 0) { this.later.splice(i, 1); q.fn(); } }
    if (this.live > 0) { let any = 0;
      for (let i = 0; i < MAX; i++) {
        if (this.life[i] <= 0) { if (this.alpha[i] !== 0) { this.alpha[i] = 0; this.size[i] = 0; } continue; }
        any = 1; this.life[i] -= dt; const k = Math.max(0, this.life[i] / this.max[i]), dr = Math.exp(-this.drag[i] * dt);
        this.vel[i * 3] *= dr; this.vel[i * 3 + 2] *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt;
        this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] = Math.max(0.03, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt); this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
        this.alpha[i] = Math.min(1, k * 1.6); this.size[i] = this.s0[i] * (0.4 + 0.6 * k) * 0.6;
      }
      const a = this.points.geometry.attributes; a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = true; this.live = any ? 2 : this.live - 1; }
    if (this.slive > 0) { let any = 0;
      for (let i = 0; i < MAXS; i++) {
        if (this.sl[i] <= 0) { if (this.sa[i] !== 0) { this.sa[i] = 0; this.ss[i] = 0; } continue; }
        any = 1; this.sl[i] -= dt; const k = Math.max(0, this.sl[i] / this.sm[i]), dr = Math.exp(-2.6 * dt);
        this.sv[i * 3] *= dr; this.sv[i * 3 + 2] *= dr; this.sv[i * 3 + 1] = this.sv[i * 3 + 1] * dr - this.sgr[i] * dt;
        this.sp[i * 3] += this.sv[i * 3] * dt; this.sp[i * 3 + 1] = Math.max(0.05, this.sp[i * 3 + 1] + this.sv[i * 3 + 1] * dt); this.sp[i * 3 + 2] += this.sv[i * 3 + 2] * dt;
        this.sa[i] = this.sop[i] * Math.min(1, k * 1.8) * Math.min(1, (1 - k) * 8); this.ss[i] = this.s0s[i] * (0.45 + 0.75 * (1 - k));
      }
      const a = this.soft.geometry.attributes; a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = true; this.slive = any ? 2 : this.slive - 1; }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]; it.t += dt; if (it.t < it.life) { it.step?.(it.t, dt); continue; }
      this.g.scene.remove(it.m); it.end?.(); const k = it.m.userData.pool; if (k) this.pools[k].push(it.m); this.items.splice(i, 1);
    }
    this._trails(dt);
  }
}
