// Painted village: a fixed ortho "projector" shares the game camera angle. Its image plane is a grid of tiles;
// each tile holds a hand-painted (Google Flow, Nano Banana Pro) image made from a padded guide render.
// Static village surfaces take their colour from the painting and are still lit live (day/night, lanterns).
// Tiles overlap by MARGIN and are feather-blended; a projector depth map keeps hidden surfaces on their own textures.
import * as THREE from 'three';

export const MARGIN = 0.15; // padding on each side of a tile, as a fraction of the tile

export class PaintProjector {
  constructor(yaw, pitch, bounds = { x0: -66, x1: 66, z0: -66, z1: 66, y0: 0, y1: 12 }, grid = 8) {
    this.grid = grid;
    const cam = (this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 60, 340));
    const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    cam.position.copy(dir).multiplyScalar(200); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    const inv = cam.matrixWorldInverse; let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
    for (const x of [bounds.x0, bounds.x1]) for (const y of [bounds.y0, bounds.y1]) for (const z of [bounds.z0, bounds.z1]) {
      const v = new THREE.Vector3(x, y, z).applyMatrix4(inv); minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x); minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const side = Math.max(maxX - minX, maxY - minY);
    Object.assign(cam, { left: (minX + maxX) / 2 - side / 2, right: (minX + maxX) / 2 + side / 2, bottom: (minY + maxY) / 2 - side / 2, top: (minY + maxY) / 2 + side / 2 });
    cam.updateProjectionMatrix();
    this.viewProj = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.metresPerTile = side / grid;
    this.avail = new Uint8Array(grid * grid * 4);
    this.availTex = new THREE.DataTexture(this.avail, grid, grid); this.availTex.needsUpdate = true;
    this.mats = []; this.count = 0;
    this.uniforms = { uPP: { value: this.viewProj }, uPAtlas: { value: null }, uPDepth: { value: null }, uPAvail: { value: this.availTex },
      uPGrid: { value: grid }, uPMargin: { value: MARGIN }, uPMix: { value: 1.0 }, uPOn: { value: 0 }, uPTime: { value: 0 } };
  }

  // Padded camera for one tile (guide renders)
  tileCamera(i, j, pad = MARGIN) {
    const c = this.cam.clone(); const s = (this.cam.right - this.cam.left) / this.grid;
    c.left = this.cam.left + (i - pad) * s; c.right = this.cam.left + (i + 1 + pad) * s;
    c.bottom = this.cam.bottom + (j - pad) * s; c.top = this.cam.bottom + (j + 1 + pad) * s;
    c.updateProjectionMatrix(); return c;
  }
  tileOf(p) { const v = p.clone().applyMatrix4(this.viewProj); return [Math.floor((v.x * 0.5 + 0.5) * this.grid), Math.floor((v.y * 0.5 + 0.5) * this.grid)]; }
  tileCenter(i, j) {
    const g = this.grid, nx = ((i + 0.5) / g) * 2 - 1, ny = ((j + 0.5) / g) * 2 - 1;
    const o = new THREE.Vector3(nx, ny, -1).unproject(this.cam), d = new THREE.Vector3(nx, ny, 1).unproject(this.cam).sub(o).normalize();
    return o.addScaledVector(d, -o.y / d.y);
  }

  bakeDepth(renderer, root) {
    const S = 2048; this.depthRT?.dispose();
    this.depthRT = new THREE.WebGLRenderTarget(S, S); this.depthRT.depthTexture = new THREE.DepthTexture(S, S);
    const tmp = new THREE.Scene(), parent = root.parent, vis = root.visible; tmp.add(root); root.visible = true;
    renderer.setRenderTarget(this.depthRT); renderer.clear(); renderer.render(tmp, this.cam); renderer.setRenderTarget(null);
    parent?.add(root); root.visible = vis;
    this.uniforms.uPDepth.value = this.depthRT.depthTexture;
  }

  // tiles: [{ i, j, url }]; each image is the padded tile view.
  async load(tiles, slot = 1024) {
    if (!tiles.length) return 0;
    const g = this.grid, cv = document.createElement('canvas'); cv.width = cv.height = g * slot; const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high'; let n = 0;
    await Promise.all(tiles.map(async (t) => {
      try {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = t.url; });
        ctx.drawImage(img, t.i * slot, (g - 1 - t.j) * slot, slot, slot); this.avail[(t.j * g + t.i) * 4] = 255; n++;
      } catch { /* tile not painted yet */ }
    }));
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    this.uniforms.uPAtlas.value?.dispose(); this.uniforms.uPAtlas.value = tex; this.availTex.needsUpdate = true; this.count = n;
    return n;
  }

  // Patch a static material so its albedo comes from the painting where available.
  apply(mat) {
    if (mat.userData.painted) return; mat.userData.painted = true;
    const prev = mat.onBeforeCompile; const U = this.uniforms; const water = !!mat.userData.water;
    mat.onBeforeCompile = (sh, r) => {
      prev?.(sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'varying vec3 vPW;\n' + sh.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vPW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = `varying vec3 vPW; uniform mat4 uPP; uniform sampler2D uPAtlas, uPDepth, uPAvail; uniform float uPGrid, uPMargin, uPMix, uPOn, uPTime;
        vec4 samplePaint(){
          if (uPOn < 0.5) return vec4(0.0); vec4 c = uPP * vec4(vPW, 1.0); vec3 n = c.xyz / c.w; vec2 uv = n.xy * 0.5 + 0.5;
          if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) return vec4(0.0);
          ${water ? 'uv += vec2(sin(vPW.z * 1.7 + uPTime * 1.9) + sin(vPW.x * 2.3 - uPTime * 1.3), cos(vPW.x * 1.5 + uPTime * 1.6)) * 0.00035;' : ''}
          if (n.z * 0.5 + 0.5 > texture2D(uPDepth, uv).r + 0.0012) return vec4(0.0);
          vec2 cg = uv * uPGrid; vec2 base = floor(cg - 0.5); vec3 acc = vec3(0.0); float wsum = 0.0;
          float span = 1.0 + 2.0 * uPMargin, edge = uPMargin / span;
          for (int dx = 0; dx < 2; dx++) for (int dy = 0; dy < 2; dy++) {
            vec2 t = base + vec2(float(dx), float(dy)); if (t.x < 0.0 || t.y < 0.0 || t.x >= uPGrid || t.y >= uPGrid) continue;
            if (texture2D(uPAvail, (t + 0.5) / uPGrid).r < 0.5) continue;
            vec2 l = (cg - t + uPMargin) / span; if (l.x < 0.0 || l.y < 0.0 || l.x > 1.0 || l.y > 1.0) continue;
            float w = clamp(min(min(l.x, 1.0 - l.x), min(l.y, 1.0 - l.y)) / edge, 0.0, 1.0); w = w * w * (3.0 - 2.0 * w);
            acc += texture2D(uPAtlas, (t + l) / uPGrid).rgb * w; wsum += w; }
          if (wsum < 0.001) return vec4(0.0);
          return vec4(acc / wsum, clamp(wsum, 0.0, 1.0)); }
        ` + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
          { vec4 pc = samplePaint(); diffuseColor.rgb = mix(diffuseColor.rgb, pc.rgb, pc.a * uPMix);
            ${water ? `float fl = sin(vMapUv.y * 9.0 - uPTime * 2.6 + sin(vMapUv.x * 5.0 + uPTime * 0.7) * 1.8);
            float sp = smoothstep(0.82, 1.0, fl) * (0.55 + 0.45 * sin(vPW.x * 3.1 + vPW.z * 2.7 + uPTime * 4.0));
            diffuseColor.rgb += vec3(0.55, 0.75, 0.8) * sp * 0.35; diffuseColor.rgb *= 0.94 + 0.06 * sin(vMapUv.y * 3.0 - uPTime * 1.4);` : ''} }`);
    };
    const key = mat.customProgramCacheKey?.() || ''; mat.customProgramCacheKey = () => key + '|paint';
    mat.needsUpdate = true; this.mats.push(mat);
  }

  // Apply to every static, lit material under root (skips shader overlays, glowing lamps, transparent bits).
  applyTree(root) {
    root.traverse((o) => {
      if (!o.isMesh || o.userData.noPaint) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m?.isMeshStandardMaterial || m.transparent) continue;
        if (m.emissiveIntensity > 0 && m.emissive && m.emissive.getHex() !== 0 && m.color.getHex() === 0) continue;
        this.apply(m);
      }
    });
  }
}
