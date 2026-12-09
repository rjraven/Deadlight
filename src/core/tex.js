// Procedural pixel textures (nearest-filtered, tiny canvases).
import * as THREE from 'three';

const cache = new Map();

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function hex(c) { return new THREE.Color(c); }
function shade(c, k) { const o = hex(c); o.multiplyScalar(k); return '#' + o.getHexString(); }

function make(key, size, draw) {
  if (cache.has(key)) return cache.get(key);
  const cv = document.createElement('canvas');
  cv.width = size[0]; cv.height = size[1];
  const g = cv.getContext('2d');
  draw(g, size[0], size[1]);
  const t = new THREE.CanvasTexture(cv);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestMipmapLinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
}

function noise(g, w, h, base, amt, seed) {
  const r = rng(seed);
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = 1 + (r() - 0.5) * amt;
    g.fillStyle = shade(base, k); g.fillRect(x, y, 1, 1);
  }
}

export const T = {
  asphalt: () => make('asphalt', [32, 32], (g, w, h) => {
    noise(g, w, h, '#2b2a30', 0.25, 3);
    const r = rng(9);
    for (let i = 0; i < 14; i++) { g.fillStyle = r() > 0.5 ? '#38363d' : '#222127'; g.fillRect(r() * w | 0, r() * h | 0, 1 + (r() * 2 | 0), 1); }
  }),
  concrete: () => make('concrete', [32, 32], (g, w, h) => {
    noise(g, w, h, '#6d6a70', 0.12, 4);
    g.fillStyle = '#58555c'; g.fillRect(0, 0, w, 1); g.fillRect(0, 0, 1, h);
  }),
  grass: () => make('grass', [32, 32], (g, w, h) => {
    noise(g, w, h, '#33402e', 0.3, 5);
    const r = rng(11);
    for (let i = 0; i < 40; i++) { g.fillStyle = r() > 0.5 ? '#41503a' : '#283222'; g.fillRect(r() * w | 0, r() * h | 0, 1, 2); }
  }),
  dirt: () => make('dirt', [32, 32], (g, w, h) => noise(g, w, h, '#4a3f36', 0.25, 6)),
  brick: (c = '#7a4038') => make('brick' + c, [32, 32], (g, w, h) => {
    g.fillStyle = shade(c, 0.6); g.fillRect(0, 0, w, h);
    const r = rng(7);
    for (let y = 0; y < h; y += 4) for (let x = -4; x < w; x += 8) {
      const ox = (y / 4) % 2 ? 4 : 0;
      g.fillStyle = shade(c, 0.85 + r() * 0.3); g.fillRect(x + ox, y, 7, 3);
    }
  }),
  siding: (c = '#8c8a7a') => make('siding' + c, [16, 16], (g, w, h) => {
    for (let y = 0; y < h; y++) { g.fillStyle = shade(c, y % 4 === 3 ? 0.62 : (y % 4 === 0 ? 1.08 : 1)); g.fillRect(0, y, w, 1); }
  }),
  stucco: (c = '#a49a88') => make('stucco' + c, [32, 32], (g, w, h) => noise(g, w, h, c, 0.12, 8)),
  shingle: (c = '#3d3438') => make('shingle' + c, [16, 16], (g, w, h) => {
    g.fillStyle = shade(c, 0.7); g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) {
      g.fillStyle = shade(c, 0.9 + ((x * 7 + y * 3) % 5) * 0.05); g.fillRect(x + ((y / 4) % 2 ? 2 : 0), y, 3, 3);
    }
  }),
  roofFlat: () => make('roofflat', [32, 32], (g, w, h) => noise(g, w, h, '#4a4650', 0.18, 12)),
  tile: (a = '#d8d4cc', b = '#b9b4ab', n = 8) => make('tile' + a + b + n, [n * 2, n * 2], (g, w, h) => {
    g.fillStyle = a; g.fillRect(0, 0, w, h); g.fillStyle = b; g.fillRect(0, 0, n, n); g.fillRect(n, n, n, n);
  }),
  wood: (c = '#6b4a32') => make('wood' + c, [16, 16], (g, w, h) => {
    for (let y = 0; y < h; y++) { g.fillStyle = shade(c, y % 4 === 0 ? 0.7 : 0.95 + ((y * 13) % 7) * 0.02); g.fillRect(0, y, w, 1); }
    g.fillStyle = shade(c, 0.6); for (let y = 0; y < h; y += 4) g.fillRect((y * 5) % w, y, 1, 4);
  }),
  stripes: (a, b) => make('stripe' + a + b, [8, 8], (g, w, h) => {
    for (let x = 0; x < w; x++) { g.fillStyle = (x >> 1) % 2 ? a : b; g.fillRect(x, 0, 1, h); }
  }),
  metal: (c = '#6a7078') => make('metal' + c, [16, 16], (g, w, h) => noise(g, w, h, c, 0.08, 14)),
  label: (text, fg = '#ffcf6a', bg = '#140f18', w = 64, h = 16) => make('label' + text + fg + bg + w, [w, h], (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = `bold ${h - 4}px "Pixelify Sans", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 1);
  }),
  window: (lit) => make('win' + lit, [8, 8], (g, w, h) => {
    g.fillStyle = lit ? '#ffd08a' : '#1c2230'; g.fillRect(0, 0, w, h);
    g.fillStyle = lit ? '#f2b066' : '#262e40'; g.fillRect(0, 4, w, 1); g.fillRect(4, 0, 1, h);
    if (lit) { g.fillStyle = '#c98848'; g.fillRect(0, 6, w, 2); }
  }),
};

// Paved-area mask for wet reflections: painted by the town builder.
export function makeMask(w, h) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  const t = new THREE.CanvasTexture(cv); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
  return { cv, g, t };
}

// ---- Medieval set ----
Object.assign(T, {
  cobble: (c = '#5a5660') => make('cobble' + c, [32, 32], (g, w, h) => {
    g.fillStyle = shade(c, 0.45); g.fillRect(0, 0, w, h);
    const r = rng(21);
    for (let y = 0; y < h; y += 4) for (let x = ((y / 4) % 2) * 2; x < w; x += 5) {
      g.fillStyle = shade(c, 0.8 + r() * 0.45); g.fillRect(x, y, 4, 3);
      g.fillStyle = shade(c, 1.25); g.fillRect(x, y, 3, 1);
    }
  }),
  dirtRoad: () => make('dirtroad', [32, 32], (g, w, h) => {
    noise(g, w, h, '#5a4838', 0.22, 31); const r = rng(33);
    for (let i = 0; i < 30; i++) { g.fillStyle = r() > 0.5 ? '#6a5848' : '#43362a'; g.fillRect(r() * w | 0, r() * h | 0, 2, 1); }
  }),
  stone: (c = '#7a7470') => make('stone' + c, [32, 32], (g, w, h) => {
    g.fillStyle = shade(c, 0.5); g.fillRect(0, 0, w, h); const r = rng(41);
    for (let y = 0; y < h; y += 6) { let x = -((y / 6) % 2) * 4; while (x < w) { const bw = 5 + (r() * 5 | 0); g.fillStyle = shade(c, 0.82 + r() * 0.35); g.fillRect(x, y, bw - 1, 5); g.fillStyle = shade(c, 1.15); g.fillRect(x, y, bw - 1, 1); x += bw; } }
  }),
  timber: (wall = '#d8cfb8', beam = '#4a3424') => make('timber' + wall + beam, [32, 32], (g, w, h) => {
    noise(g, w, h, wall, 0.08, 51);
    g.fillStyle = beam; g.fillRect(0, 0, 3, h); g.fillRect(w - 3, 0, 3, h); g.fillRect(0, 0, w, 3); g.fillRect(0, h - 3, w, 3); g.fillRect(14, 0, 3, h);
    g.fillRect(0, 15, w, 2);
    for (let i = 0; i < 12; i++) { g.fillRect(3 + i, 3 + i, 2, 1); g.fillRect(w - 5 - i, 17 + i * 0.9, 2, 1); }
  }),
  thatch: (c = '#8a7040') => make('thatch' + c, [16, 16], (g, w, h) => {
    noise(g, w, h, c, 0.15, 61); for (let y = 0; y < h; y += 3) { g.fillStyle = shade(c, 0.65); g.fillRect(0, y, w, 1); }
  }),
  roofTile: (c = '#7a3a30') => make('rooftile' + c, [16, 16], (g, w, h) => {
    g.fillStyle = shade(c, 0.6); g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) for (let x = (y / 4) % 2 ? 2 : 0; x < w; x += 4) { g.fillStyle = shade(c, 0.9 + ((x + y) % 3) * 0.08); g.fillRect(x, y, 3, 3); g.fillStyle = shade(c, 1.2); g.fillRect(x, y, 3, 1); }
  }),
  planks: (c = '#6b4a32') => make('planks' + c, [16, 16], (g, w, h) => {
    for (let x = 0; x < w; x++) { g.fillStyle = shade(c, x % 4 === 0 ? 0.62 : 0.92 + ((x * 7) % 5) * 0.03); g.fillRect(x, 0, 1, h); }
  }),
  water: () => make('water', [16, 16], (g, w, h) => noise(g, w, h, '#1a2a38', 0.15, 71)),
});

// ---- Painted textures from Google Flow (public/assets/tex/*.png) ----
const loader = new THREE.TextureLoader();
export function flowTex(name) {
  const key = 'flow:' + name; if (cache.has(key)) return cache.get(key);
  const t = loader.load(`assets/tex/${name}.png`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapLinearFilter;
  cache.set(key, t); return t;
}
