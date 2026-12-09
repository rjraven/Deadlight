// Planar wet-ground reflections (works with the ortho camera), masked to paved areas + puddles.
import * as THREE from 'three';

export class WetReflection {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType });
    this.vcam = new THREE.OrthographicCamera();
    this.texMatrix = new THREE.Matrix4();
    this.overlays = [];
    this.uniforms = { tRefl: { value: this.rt.texture }, texMatrix: { value: this.texMatrix }, wet: { value: 0 }, time: { value: 0 }, rain: { value: 0 } };
    this.enabled = true;
  }

  overlay(maskTex, channel, rect, y) {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...this.uniforms, tMask: { value: maskTex }, ch: { value: new THREE.Vector4(...channel) }, rect: { value: new THREE.Vector4(...rect) } },
      vertexShader: /* glsl */`
        uniform mat4 texMatrix; varying vec4 vRefl; varying vec2 vW;
        void main(){ vec4 w = modelMatrix * vec4(position,1.); vW = w.xz; vRefl = texMatrix * vec4(w.x, 0., w.z, 1.); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D tRefl, tMask; uniform vec4 ch, rect; uniform float wet, time, rain; varying vec4 vRefl; varying vec2 vW;
        float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        void main(){
          vec2 muv = (vW - rect.xy) / rect.zw;
          float m = dot(texture2D(tMask, muv), ch);
          if (m < 0.05 || wet < 0.01) discard;
          float puddle = smoothstep(0.55, 0.9, m);
          float refl = mix(0.10, 0.85, puddle) * smoothstep(0.05, 0.35, m) * wet;
          vec2 uv = vRefl.xy / vRefl.w;
          vec2 cell = floor(vW * 3.0);
          float rip = sin(time * 9.0 + h(cell) * 40.0) * rain * (0.3 + puddle);
          uv.x += rip * 0.0012;
          vec3 c = vec3(0.);
          for (int i = -2; i <= 2; i++) c += texture2D(tRefl, uv + vec2(0., float(i) * 0.006 * (1.0 + rain))).rgb;
          c /= 5.0;
          gl_FragColor = vec4(c * refl, 1.0);
        }`,
    });
    return mat;
  }

  render(renderer, scene, cam, w, h) {
    if (!this.enabled || this.uniforms.wet.value < 0.01) return;
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    const v = this.vcam;
    Object.assign(v, { left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom, near: cam.near, far: cam.far });
    v.updateProjectionMatrix();
    const p = cam.position.clone(); p.y = -p.y;
    const rot = new THREE.Matrix4().extractRotation(cam.matrixWorld);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(cam.position); look.y = -look.y;
    v.position.copy(p);
    v.up.set(0, 1, 0).applyMatrix4(rot).reflect(new THREE.Vector3(0, 1, 0));
    v.lookAt(look); v.updateMatrixWorld();
    this.texMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.texMatrix.multiply(v.projectionMatrix).multiply(v.matrixWorldInverse);
    for (const o of this.overlays) o.visible = false;
    renderer.setRenderTarget(this.rt); renderer.clear(); renderer.render(scene, v);
    for (const o of this.overlays) o.visible = true;
  }
}
