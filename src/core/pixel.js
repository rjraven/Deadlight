// Low-res render -> bloom -> grade/haze/grain/dither -> nearest upscale with sub-texel camera smoothing.
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const FS_QUAD = new THREE.PlaneGeometry(2, 2);
const QUAD_VS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

const GRADE_FS = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tMask;
uniform vec2 res; uniform float time;
uniform float exposure, saturation, haze, playerDepth, grain, vignette, rainFog, flash, paint, ink;
uniform vec3 shadowTint, highTint, hazeColor;
float bayer4(vec2 p){ int x=int(mod(p.x,4.)), y=int(mod(p.y,4.)); int i=x+y*4;
  float m[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[i]/16.; }
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
// Painterly: 4-sector Kuwahara (radius 2) — flattens surfaces into brush-like patches, keeps edges.
vec3 kuwa(vec2 uv, vec2 tx){
  vec3 mean[4]; float vr[4];
  for (int k = 0; k < 4; k++){ vec2 sg = vec2(k == 1 || k == 3 ? 1. : -1., k >= 2 ? 1. : -1.); vec3 s = vec3(0.), s2 = vec3(0.);
    for (int i = 0; i <= 2; i++) for (int j = 0; j <= 2; j++){ vec3 c = texture2D(tColor, uv + vec2(float(i), float(j)) * sg * tx).rgb; s += c; s2 += c * c; }
    s /= 9.; s2 = abs(s2 / 9. - s * s); mean[k] = s; vr[k] = s2.r + s2.g + s2.b; }
  vec3 r = mean[0]; float b = vr[0];
  for (int k = 1; k < 4; k++) if (vr[k] < b){ b = vr[k]; r = mean[k]; }
  return r; }
vec3 aces(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
void main(){
  vec2 tx = 1.0 / res;
  vec4 m0 = texture2D(tMask, vUv);
  float d = texture2D(tDepth, vUv).r;
  vec3 raw = texture2D(tColor, vUv).rgb;
  float chr = max(m0.r, max(m0.g, m0.b));
  vec3 c = mix(raw, kuwa(vUv, tx), paint * (1.0 - chr)) * exposure;
  // ink: darken where depth jumps (silhouettes of roofs, walls, props)
  float dd = max(max(abs(texture2D(tDepth, vUv + vec2(tx.x, 0.)).r - d), abs(texture2D(tDepth, vUv - vec2(tx.x, 0.)).r - d)),
                 max(abs(texture2D(tDepth, vUv + vec2(0., tx.y)).r - d), abs(texture2D(tDepth, vUv - vec2(0., tx.y)).r - d)));
  c *= 1.0 - smoothstep(0.0025, 0.012, dd) * ink * (1.0 - chr);
  vec4 mn = max(max(texture2D(tMask, vUv + vec2(tx.x, 0.)), texture2D(tMask, vUv - vec2(tx.x, 0.))), max(texture2D(tMask, vUv + vec2(0., tx.y)), texture2D(tMask, vUv - vec2(0., tx.y))));
  vec4 mi = min(min(texture2D(tMask, vUv + vec2(tx.x, 0.)), texture2D(tMask, vUv - vec2(tx.x, 0.))), min(texture2D(tMask, vUv + vec2(0., tx.y)), texture2D(tMask, vUv - vec2(0., tx.y))));
  float inside = max(m0.r, max(m0.g, m0.b));
  float hz = clamp((d - playerDepth) * haze + rainFog, 0., 0.85) * (1.0 - inside * 0.85);
  c = mix(c, hazeColor, hz * (1.0 - clamp(dot(c, vec3(.3,.5,.2)) * 0.6, 0., 0.7)));
  c = aces(c);
  float edgeIn = inside * (1.0 - min(mi.r + mi.g + mi.b, 1.0));
  c = mix(c, c * 1.35 + vec3(0.04), edgeIn * 0.6);
  float outP = (1.0 - inside) * mn.r, outE = (1.0 - inside) * mn.g, outN = (1.0 - inside) * mn.b;
  c = mix(c, vec3(0.03, 0.02, 0.05), outP * 0.92);
  c = mix(c, vec3(0.22, 0.02, 0.04), outE * 0.9);
  c = mix(c, vec3(0.02, 0.12, 0.12), outN * 0.85);
  float l = dot(c, vec3(.299,.587,.114));
  c = mix(vec3(l), c, saturation);
  c += shadowTint * (1. - smoothstep(0., .45, l)) * .22;
  c *= mix(vec3(1.), highTint, smoothstep(.35, 1., l) * .5);
  vec2 q = vUv - .5; c *= 1. - dot(q,q) * vignette;
  c += (h21(floor(vUv*res) + floor(time*12.)*0.37) - .5) * grain;
  c += flash;
  c = pow(max(c,0.), vec3(1./2.2));
  float lv = 40.; c = floor(c*lv + bayer4(floor(vUv*res)) ) / lv;
  gl_FragColor = vec4(c, 1.);
}`;

const UP_FS = /* glsl */`
precision highp float;
uniform sampler2D tex; uniform vec2 texSize; uniform float scale; uniform vec2 rem;
void main(){ vec2 p = gl_FragCoord.xy / scale; vec2 uv = (p + 1.0 + rem) / texSize; gl_FragColor = texture2D(tex, uv); }`;

export class PixelRenderer {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // grade pass does gamma
    this.targetHeight = 270;
    this.viewHeight = 9; // world units visible vertically (zoom)
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.yaw = Math.PI / 4; this.pitch = THREE.MathUtils.degToRad(52); this.dist = 60;
    this.grade = new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: GRADE_FS, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tMask: { value: null }, res: { value: new THREE.Vector2() }, time: { value: 0 },
        exposure: { value: 1 }, saturation: { value: 1 }, haze: { value: 4 }, playerDepth: { value: 0.5 }, grain: { value: 0.008 },
        vignette: { value: 0.9 }, rainFog: { value: 0 }, flash: { value: 0 }, paint: { value: 1 }, ink: { value: 0.45 },
        shadowTint: { value: new THREE.Color('#5a3a8a') }, highTint: { value: new THREE.Color('#ffd9b0') }, hazeColor: { value: new THREE.Color('#3a2c52') },
      },
    });
    this.up = new THREE.ShaderMaterial({
      vertexShader: QUAD_VS, fragmentShader: UP_FS, depthTest: false, depthWrite: false,
      uniforms: { tex: { value: null }, texSize: { value: new THREE.Vector2() }, scale: { value: 3 }, rem: { value: new THREE.Vector2() } },
    });
    this.quadScene = new THREE.Scene(); this.quadCam = new THREE.Camera();
    this.quad = new THREE.Mesh(FS_QUAD, this.grade); this.quad.frustumCulled = false; this.quadScene.add(this.quad);
    this.target = new THREE.Vector3(); this.rem = new THREE.Vector2();
    // Silhouette mask layers: 1 = player (dark outline), 2 = enemies (crimson), 3 = NPCs/mounts (teal)
    this.maskMats = [null, '#ff0000', '#00ff00', '#0000ff'].map((c) => c && new THREE.MeshBasicMaterial({ color: c, depthTest: false, depthWrite: false }));
    this.preRender = null; // hook (reflections)
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = Math.floor(innerWidth * dpr), H = Math.floor(innerHeight * dpr);
    this.renderer.setSize(W, H, false);
    this.renderer.domElement.style.width = innerWidth + 'px'; this.renderer.domElement.style.height = innerHeight + 'px';
    this.scale = Math.max(2, Math.round(H / this.targetHeight));
    this.w = Math.ceil(W / this.scale); this.h = Math.ceil(H / this.scale);
    const rw = this.w + 2, rh = this.h + 2;
    this.rw = rw; this.rh = rh;
    this.rtScene?.dispose(); this.rtFinal?.dispose();
    this.rtScene = new THREE.WebGLRenderTarget(rw, rh, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    this.rtScene.depthTexture = new THREE.DepthTexture(rw, rh);
    this.rtFinal = new THREE.WebGLRenderTarget(rw, rh, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    this.rtMask?.dispose();
    this.rtMask = new THREE.WebGLRenderTarget(rw, rh, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    this.bloom?.dispose();
    this.bloom = new UnrealBloomPass(new THREE.Vector2(rw, rh), 0.7, 0.32, 0.72);
    this.grade.uniforms.res.value.set(rw, rh);
    this.up.uniforms.texSize.value.set(rw, rh); this.up.uniforms.scale.value = this.scale;
    this.updateFrustum();
  }

  updateFrustum() {
    const vh = this.viewHeight * (this.rh / this.h);
    const vw = vh * (this.rw / this.rh);
    Object.assign(this.cam, { left: -vw / 2, right: vw / 2, top: vh / 2, bottom: -vh / 2 });
    this.cam.updateProjectionMatrix();
    this.texel = this.viewHeight / this.h;
  }

  setBloom(strength, threshold) { this.bloom.strength = strength; this.bloom.threshold = threshold; }

  // Place camera looking at target, snapped to the texel grid; remainder smooths the upscale.
  follow(target) {
    this.target.copy(target);
    const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    this.cam.position.copy(target).addScaledVector(dir, this.dist);
    this.cam.lookAt(target);
    this.cam.updateMatrixWorld();
    const R = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0);
    const U = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 1);
    const a = this.cam.position.dot(R), b = this.cam.position.dot(U), t = this.texel;
    const sa = Math.round(a / t) * t, sb = Math.round(b / t) * t;
    this.cam.position.addScaledVector(R, sa - a).addScaledVector(U, sb - b);
    this.cam.updateMatrixWorld();
    this.rem.set((a - sa) / t, (b - sb) / t);
  }

  depthOf(p) { const v = p.clone().project(this.cam); return v.z * 0.5 + 0.5; }

  render(scene, time) {
    const r = this.renderer;
    if (this.preRender) this.preRender(r, scene, this.cam);
    r.setRenderTarget(this.rtScene); r.clear(); r.render(scene, this.cam);
    this.bloom.render(r, null, this.rtScene, 0, false);
    // silhouettes
    const bg = scene.background, fog = scene.fog; scene.background = null; scene.fog = null;
    r.setRenderTarget(this.rtMask); r.setClearColor(0x000000, 0); r.clear();
    const ac = r.autoClear; r.autoClear = false;
    for (let L = 1; L <= 3; L++) { this.cam.layers.set(L); scene.overrideMaterial = this.maskMats[L]; r.render(scene, this.cam); }
    scene.overrideMaterial = null; this.cam.layers.set(0); r.autoClear = ac; scene.background = bg; scene.fog = fog;
    const g = this.grade.uniforms;
    g.tColor.value = this.rtScene.texture; g.tDepth.value = this.rtScene.depthTexture; g.tMask.value = this.rtMask.texture; g.time.value = time;
    this.quad.material = this.grade; r.setRenderTarget(this.rtFinal); r.render(this.quadScene, this.quadCam);
    this.up.uniforms.tex.value = this.rtFinal.texture; this.up.uniforms.rem.value.copy(this.rem);
    this.quad.material = this.up; r.setRenderTarget(null); r.render(this.quadScene, this.quadCam);
  }

  // world -> CSS pixel position (for HUD prompts)
  toScreen(p) {
    const v = p.clone().project(this.cam);
    const px = ((v.x * 0.5 + 0.5) * this.rw - 1 - this.rem.x) * this.scale;
    const py = ((v.y * 0.5 + 0.5) * this.rh - 1 - this.rem.y) * this.scale;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    return { x: px / dpr, y: innerHeight - py / dpr };
  }
}

// Screen-door (Bayer) fade for buildings that hide the player.
export function fadeable(mat) {
  mat.userData.fade = { value: 1 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFade = mat.userData.fade;
    sh.fragmentShader = 'uniform float uFade;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      if (uFade < 0.999) { ivec2 bp = ivec2(mod(floor(gl_FragCoord.xy), 4.0)); int bi = bp.x + bp.y * 4;
        float bm[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); float bt = (bm[bi] + 0.5) / 16.0;
        if (bt >= uFade) discard; }`);
  };
  mat.customProgramCacheKey = () => 'fade';
  return mat;
}
