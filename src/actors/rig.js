// Procedural humanoid animation on raw VRM bones (works on cheap clones).
// Layered: gait/idle base (foot IK) -> stance arms -> aim -> riding -> keyframed actions (per-channel masks)
// -> per-channel damped springs -> bones. All angles are degrees, all lengths are metres on a 0.9 m-hip character.
import * as THREE from 'three';

const RAD = Math.PI / 180, DEG = 180 / Math.PI, TAU = Math.PI * 2;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const frac = (x) => x - Math.floor(x);
const hash = (n) => frac(Math.sin(n * 127.1 + 311.7) * 43758.5453);
const vnoise = (t, seed = 0) => { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return lerp(hash(i + seed * 57.3), hash(i + 1 + seed * 57.3), u) * 2 - 1; };

// ---------------------------------------------------------------- channels
const H = 0, SP = 6, CH = 9, UC = 12, NK = 15, HD = 18, STAB = 21, SHL = 22, SHR = 24, AL = 26, AR = 34, LL = 42, LR = 54, N = 66;
// hips: px py pz rx ry rz | arm: sw ab tw el hx hy hz grip | leg: fx fy fz pitch yaw swivel fk thX thY thZ knee foot
const REST_ARM = [4, 9, 12, 14, 0, 0, -6, 0.3];

const EASE = {
  lin: (t) => t, in: (t) => t * t, in3: (t) => t * t * t, out: (t) => 1 - (1 - t) * (1 - t), out3: (t) => 1 - (1 - t) ** 3,
  io: (t) => t * t * (3 - 2 * t), io3: (t) => t * t * t * (t * (6 * t - 15) + 10), snap: (t) => 1 - (1 - t) ** 4,
  back: (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2, anti: (t) => 2.2 * t * t * t - 1.2 * t * t,
};

const put = (out, o, arr, n) => { if (arr) for (let i = 0; i < n; i++) if (arr[i] != null) out[o + i] = arr[i]; };
export function compilePose(p) {
  const o = new Float32Array(N).fill(NaN);
  put(o, H, p.hips, 6); put(o, SP, p.spine, 3); put(o, CH, p.chest, 3); put(o, UC, p.uc, 3); put(o, NK, p.neck, 3); put(o, HD, p.head, 3);
  if (p.stab != null) o[STAB] = p.stab;
  put(o, SHL, p.shL, 2); put(o, SHR, p.shR, 2);
  put(o, AL, p.aL, 4); put(o, AL + 4, p.hL, 3); if (p.gL != null) o[AL + 7] = p.gL;
  put(o, AR, p.aR, 4); put(o, AR + 4, p.hR, 3); if (p.gR != null) o[AR + 7] = p.gR;
  if (p.fL) { put(o, LL, p.fL, 6); o[LL + 6] = 0; } if (p.fR) { put(o, LR, p.fR, 6); o[LR + 6] = 0; }
  if (p.kL) { put(o, LL + 7, p.kL, 5); o[LL + 6] = 1; } if (p.kR) { put(o, LR + 7, p.kR, 5); o[LR + 6] = 1; }
  return o;
}
const SWAP = [['aL', 'aR'], ['hL', 'hR'], ['gL', 'gR'], ['fL', 'fR'], ['kL', 'kR'], ['shL', 'shR']];
function mir(p) { // mirror a sparse pose left<->right
  const q = { ...p };
  for (const [a, b] of SWAP) { q[a] = p[b]; q[b] = p[a]; if (q[a] === undefined) delete q[a]; if (q[b] === undefined) delete q[b]; }
  if (p.hips) { q.hips = [...p.hips]; for (const i of [0, 4, 5]) if (q.hips[i] != null) q.hips[i] = -q.hips[i]; }
  for (const k of ['spine', 'chest', 'uc', 'neck', 'head']) if (p[k]) { q[k] = [...p[k]]; for (const i of [1, 2]) if (q[k][i] != null) q[k][i] = -q[k][i]; }
  return q;
}

// ---------------------------------------------------------------- stances
// a: [swing, abduct, twist-in, elbow]  h: [roll-in, blade-to-fingers, wrist-ext]  g: grip  sw: gait swing scale
// tw: body yaw (blading), stag: right foot back (m), cr: crouch (m)
const relaxed = { a: [4, 9, 12, 14], h: [0, 0, -6], g: 0.3, sw: 1 };
const STANCES = {
  unarmed: { L: relaxed, R: relaxed, tw: 0, stag: 0, cr: 0 },
  sword: { L: { a: [0, 12, 16, 28], h: [0, 0, -6], g: 0.45, sw: 0.8 }, R: { a: [-6, 14, 4, 34], h: [0, 36, 0], g: 1, sw: 0.3 }, tw: -10, stag: 0.1, cr: 0.012 },
  sword_shield: { L: { a: [-22, 14, 52, 88], h: [0, 0, 0], g: 1, sw: 0.12 }, R: { a: [-6, 16, 4, 40], h: [0, 34, 0], g: 1, sw: 0.3 }, tw: 14, stag: -0.12, cr: 0.02 },
  greatsword: { L: { a: [2, 10, 14, 24], h: [0, 0, -6], g: 0.5, sw: 0.7 }, R: { a: [-28, 16, -4, 128], h: [0, -10, 0], g: 1, sw: 0.1 }, tw: -6, stag: 0.08, cr: 0.01 },
  bow: { L: { a: [-4, 12, 6, 30], h: [0, 35, 0], g: 1, sw: 0.3 }, R: { a: [2, 9, 14, 22], h: [0, 0, -6], g: 0.4, sw: 0.8 }, tw: 6, stag: -0.05, cr: 0 },
  staff: { L: { a: [4, 10, 12, 18], h: [0, 0, -6], g: 0.3, sw: 0.8 }, R: { a: [-24, 20, 6, 62], h: [-18, 0, 0], g: 1, sw: 0.08 }, tw: -4, stag: 0.04, cr: 0 },
  tome: { L: { a: [-12, 6, 34, 96], h: [-70, 0, 10], g: 0.15, sw: 0.06 }, R: { a: [2, 10, 12, 26], h: [0, 0, -6], g: 0.3, sw: 0.7 }, tw: 4, stag: 0, cr: 0 },
  gauntlet: { L: { a: [-50, 20, 25, 115], h: [0, 0, 0], g: 1, sw: 0.15 }, R: { a: [-30, 22, 25, 125], h: [0, 0, 0], g: 1, sw: 0.15 }, tw: 18, stag: -0.16, cr: 0.03 },
  dual: { L: { a: [-6, 16, 4, 36], h: [0, 34, 0], g: 1, sw: 0.35 }, R: { a: [-10, 16, 4, 42], h: [0, 34, 0], g: 1, sw: 0.35 }, tw: -6, stag: 0.08, cr: 0.02 },
};
const NST = 21, LEAD = 0.03;
function stanceVec(s) { return [...s.L.a, ...s.L.h, s.L.g, ...s.R.a, ...s.R.h, s.R.g, s.L.sw, s.R.sw, s.tw, s.stag, s.cr]; }

// ---------------------------------------------------------------- key poses
const BOW_AIM = { hips: [0, -0.03, 0, 0, -32, 0], spine: [0, -18, 0], chest: [-2, -22, 0], neck: [0, 30, 0], head: [0, 36, 0], stab: 0,
  aL: [-90, 74, 0, 4], hL: [0, 0, 0], gL: 1, aR: [-4, 96, 0, 148], hR: [0, 0, 0], gR: 0.8, shR: [6, -14],
  fL: [0.03, 0, 0.2, 0, -4, 0], fR: [0.05, 0, -0.2, 0, 62, 0] };
const AIM = {
  bow: BOW_AIM,
  staff: { chest: [-3, 12, 0], aR: [-78, 8, 20, 26], hR: [0, -30, 0], gR: 1, aL: [-50, 16, 30, 60], gL: 0.2 },
  tome: { chest: [-2, -6, 0], aL: [-48, 4, 30, 82], hL: [-74, 0, 14], gL: 0.1, aR: [-86, 14, 14, 22], hR: [0, 0, 50], gR: 0.05, head: [4, 0, 0] },
  sword_shield: { hips: [0, -0.07, 0, 4, 22, 0], spine: [6, 6, 0], aL: [-66, 4, 72, 98], hL: [0, 0, 0], gL: 1, shL: [6, 10], aR: [8, 20, 10, 60], hR: [8, 10, 0], head: [6, -22, 0] },
  gauntlet: { hips: [0, -0.05, 0, 4, 0, 0], aL: [-58, 14, 28, 128], aR: [-52, 16, 28, 132], head: [8, 0, 0], shL: [8, 4], shR: [8, 4] },
  sword: { hips: [0, -0.05, 0, 3, -14, 0], aR: [-62, -4, 52, 96], hR: [30, 30, 0], aL: [-30, 14, 30, 60] },
  dual: { hips: [0, -0.05, 0, 3, 0, 0], aR: [-64, -8, 56, 100], hR: [30, 30, 0], aL: [-58, -6, 56, 96], hL: [30, 30, 0] },
  greatsword: { hips: [0, -0.04, 0, 3, -18, 0], aR: [-9, -12, 9, 83], hR: [26, 37, 0], aL: [-3, -25, 8, 57], gL: 1 },
  unarmed: { aL: [-40, 16, 24, 100], aR: [-36, 16, 24, 104], gL: 0.8, gR: 0.8 },
};
const RIDE = { hips: [0, 0, 0, -6, 0, 0], spine: [8, 0, 0], chest: [2, 0, 0], stab: 0.8,
  aL: [-34, 10, 34, 72], hL: [0, 0, 0], gL: 1, aR: [-34, 10, 34, 72], hR: [0, 0, 0], gR: 1,
  kL: [-72, 10, 30, 82, -6], kR: [-72, 10, 30, 82, -6] };
const TUCK = { spine: [34, 0, 0], chest: [30, 0, 0], neck: [26, 0, 0], head: [22, 0, 0], stab: 0,
  aL: [-58, 14, 62, 118], aR: [-58, 14, 62, 118], hR: [0, 40, 0], gL: 0.8, gR: 1, kL: [-128, 0, 8, 138, 20], kR: [-124, 0, 8, 134, 20] };
const LYING = { hips: [0, -0.795, -0.74, -90, 0, 0], spine: [-4, 0, 2], chest: [-2, 0, 0], neck: [-4, 0, 0], head: [-6, 24, 0], stab: 0,
  aL: [6, 46, -30, 28], hL: [0, 0, 10], gL: 0.35, aR: [4, 62, -40, 44], hR: [0, 0, 10], gR: 0.4,
  kL: [-4, 14, 12, 8, 34], kR: [-14, 20, 9, 32, 30] };
const PRONE = { hips: [0, -0.8, 0, 86, 0, 0], spine: [-6, 0, 0], chest: [-8, 0, 0], neck: [-20, 0, 0], head: [-24, 0, 0], stab: 0,
  aL: [-150, 30, 0, 60], aR: [-140, 34, 0, 80], gL: 0.4, gR: 0.4, kL: [2, 0, 6, 6, 50], kR: [0, 0, 8, 10, 50] };

// ---------------------------------------------------------------- actions
// keys: [t, sparsePose, ease-into]; unspecified channels follow the base (locomotion) pose.
// lower: 'full' hips+legs always follow the action | 'still' only while standing (legs keep walking otherwise)
const SL1_WIND = { hips: [-0.02, -0.05, -0.05, 0, -16, 0], spine: [-2, -14, 0], chest: [-4, -22, -4], head: [2, 26, 0],
  aR: [-116, 78, -15, 108], hR: [-85, 70, 0], gR: 1, aL: [-46, 20, 30, 62], shR: [8, -8], fL: [0, 0, 0.1, 0, 0, 0], fR: [0.02, 0, -0.14, 0, 28, 0] };
const SL1_HIT = { hips: [0.02, -0.1, 0.12, 6, 18, 0], spine: [6, 16, 0], chest: [6, 26, 4], head: [0, -30, 0],
  aR: [-60, -14, 4, 40], hR: [85, 71, 0], gR: 1, aL: [16, 26, 10, 60], shR: [0, 12], fL: [0, 0, 0.3, 0, -6, 0], fR: [0.02, 0, -0.2, 30, 22, 0] };
const SL1_FOLLOW = { hips: [0.03, -0.11, 0.13, 8, 26, 0], spine: [8, 20, 0], chest: [8, 30, 6], head: [0, -36, 0],
  aR: [-58, -43, 45, 35], hR: [85, 70, 0], gR: 1, aL: [26, 30, 10, 66], fL: [0, 0, 0.3, 0, -6, 0], fR: [0.02, 0, -0.2, 34, 22, 0] };
const SL2_WIND = { hips: [0.03, -0.08, 0.06, 6, 22, 0], spine: [6, 20, 0], chest: [6, 30, 4], head: [0, -34, 0],
  aR: [-94, -51, 42, 88], hR: [48, 60, 0], gR: 1, aL: [20, 26, 10, 60], fL: [0, 0, 0.26, 0, -6, 0], fR: [0.02, 0, -0.2, 26, 22, 0] };
const SL2_HIT = { hips: [-0.02, -0.09, 0.14, 4, -18, 0], spine: [2, -16, 0], chest: [0, -26, -4], head: [0, 30, 0],
  aR: [-66, 8, -13, 36], hR: [-85, 71, 0], gR: 1, aL: [-30, 30, 30, 70], shR: [0, -10], fL: [0, 0, 0.3, 0, -6, 0], fR: [0.04, 0, -0.18, 24, 26, 0] };
const SL2_FOLLOW = { hips: [-0.03, -0.09, 0.14, 4, -26, 0], spine: [0, -20, 0], chest: [-2, -30, -6], head: [0, 38, 0],
  aR: [-89, 58, -48, 62], hR: [-85, 52, 0], gR: 1, aL: [-40, 26, 34, 80], fL: [0, 0, 0.3, 0, -6, 0], fR: [0.04, 0, -0.18, 24, 26, 0] };
const OVER_WIND = { hips: [0, -0.04, -0.08, -6, -8, 0], spine: [-10, -6, 0], chest: [-12, -8, 0], head: [10, 8, 0],
  aR: [-146, 30, 13, 100], hR: [-85, 70, 0], gR: 1, aL: [-64, 22, 30, 50], shR: [12, 0], fL: [0, 0, 0.06, 0, 0, 0], fR: [0.02, 0, -0.14, 0, 20, 0] };
const OVER_HIT = { hips: [0, -0.2, 0.2, 16, 10, 0], spine: [18, 8, 0], chest: [16, 10, 0], head: [-20, -10, 0],
  aR: [-70, -10, -4, 2], hR: [-15, 71, 0], gR: 1, aL: [28, 30, 10, 50], fL: [0, 0, -0.16, 30, 0, 0], fR: [0.02, 0, 0.4, 0, 6, 0] };
const GS_WIND = { hips: [0, -0.05, -0.1, -8, -10, 0], spine: [-12, -8, 0], chest: [-12, -10, 0], head: [12, 12, 0],
  aR: [-145, 18, 15, 102], hR: [-85, 70, 0], gR: 1, aL: [-135, -50, 13, 90], hL: [0, 0, 0], gL: 1, shL: [12, 0], shR: [12, 0], fL: [0, 0, 0.1, 0, 0, 0], fR: [0.03, 0, -0.18, 0, 24, 0] };
const GS_HIT = { hips: [0, -0.24, 0.16, 20, 8, 0], spine: [22, 6, 0], chest: [18, 6, 0], head: [-22, -8, 0],
  aR: [-39, -21, -13, 33], hR: [-85, 71, 0], gR: 1, aL: [-19, -28, 0, 48], hL: [0, 0, 0], gL: 1, fL: [0.03, 0, 0.36, 0, -8, 0], fR: [0.04, 0, -0.24, 30, 26, 0] };
const THR_WIND = { hips: [0, -0.08, -0.1, 4, -28, 0], spine: [2, -14, 0], chest: [0, -18, 0], head: [0, 40, 0],
  aR: [46, -4, -37, 126], hR: [62, 53, 0], gR: 1, aL: [-70, 14, 20, 30], gL: 0.2, fL: [0, 0, 0.1, 0, 0, 0], fR: [0.03, 0, -0.2, 0, 36, 0] };
const THR_HIT = { hips: [0, -0.16, 0.26, 14, 24, 0], spine: [10, 12, 0], chest: [6, 16, 0], head: [-16, -34, 0],
  aR: [-83, -13, -13, 2], hR: [-52, 71, 0], gR: 1, aL: [34, 28, 10, 40], shR: [0, 16], fL: [0, 0, 0.5, 0, -4, 0], fR: [0.03, 0, -0.3, 34, 30, 0] };
const SPIN_ARM = { aR: [-110, 80, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-10, 70, 0, 50] };
const JAB = { hips: [0, -0.08, 0.1, 6, -20, 0], spine: [4, -12, 0], chest: [2, -20, 0], head: [0, 34, 0], aL: [-86, 2, 60, 4], hL: [0, 0, 0], gL: 1, aR: [-30, 14, 50, 130], gR: 1, shL: [4, 16], fL: [0, 0, 0.26, 0, 0, 0], fR: [0.03, 0, -0.16, 20, 30, 0] };
const CROSS = { hips: [0, -0.1, 0.14, 8, 34, 0], spine: [6, 18, 0], chest: [4, 26, 0], head: [0, -44, 0], aR: [-88, -6, 60, 4], hR: [0, 0, 0], gR: 1, aL: [-36, 16, 50, 128], gL: 1, shR: [4, 18], fL: [0, 0, 0.26, 0, 0, 0], fR: [0.03, 0, -0.14, 40, 20, 0] };
const HOOK_WIND = { hips: [0, -0.1, 0.04, 6, 26, 0], spine: [4, 14, 0], chest: [2, 18, 0], head: [0, -32, 0], aL: [-70, 64, 20, 96], gL: 1, aR: [-36, 14, 50, 128], gR: 1 };
const HOOK = { hips: [0, -0.1, 0.1, 6, -40, 0], spine: [4, -22, 0], chest: [2, -30, 4], head: [0, 54, 0], aL: [-84, -14, 20, 98], hL: [0, 0, 0], gL: 1, aR: [-30, 16, 50, 130], gR: 1, shL: [6, 14], fL: [0, 0, 0.2, 0, -30, 0], fR: [0.03, 0, -0.16, 20, 30, 0] };
const UPPER_WIND = { hips: [0, -0.24, 0, 16, 26, 0], spine: [14, 14, 6], chest: [8, 12, 4], head: [-16, -24, 0], aR: [10, 14, 30, 100], hR: [0, 0, 0], gR: 1, aL: [-46, 14, 50, 124], gL: 1 };
const UPPER = { hips: [0, 0.03, 0.12, -4, -30, 0], spine: [-8, -16, 0], chest: [-8, -20, 0], head: [0, 30, 0], aR: [-128, 2, 40, 96], hR: [0, 0, 0], gR: 1, aL: [-10, 20, 40, 110], gL: 1, shR: [14, 8], fL: [0, 0, 0.18, 0, 0, 0], fR: [0.03, 0, -0.1, 44, 10, 0] };
const NOCK = { hips: [0, -0.02, 0, 0, -20, 0], spine: [0, -10, 0], chest: [0, -12, 0], head: [6, 22, 0], stab: 0, aL: [-62, 50, 10, 30], gL: 1, aR: [-48, 4, 70, 104], gR: 0.7, fL: [0.02, 0, 0.14, 0, -2, 0], fR: [0.04, 0, -0.14, 0, 46, 0] };
const LOOSE = { ...BOW_AIM, aR: [0, 112, 0, 84], gR: 0.1, aL: [-90, 78, 0, 2], shR: [4, -22] };
const CAST_WIND = { hips: [0, -0.05, -0.05, 0, -18, 0], chest: [-2, -16, 0], head: [0, 26, 0], aR: [-30, 20, 50, 132], hR: [0, 0, 20], gR: 0.6, aL: [-10, 18, 20, 40] };
const CAST_HIT = { hips: [0, -0.08, 0.1, 6, 20, 0], chest: [4, 20, 0], head: [0, -30, 0], aR: [-90, 4, 30, 6], hR: [0, 0, 62], gR: 0, aL: [26, 26, 10, 50], shR: [0, 16], fL: [0, 0, 0.2, 0, 0, 0], fR: [0.03, 0, -0.14, 26, 24, 0] };
const CHANNEL = { hips: [0, -0.06, 0, 2, 0, 0], spine: [-4, 0, 0], chest: [-6, 0, 0], head: [6, 0, 0], aL: [-80, 22, 20, 30], hL: [0, 0, 50], gL: 0, aR: [-80, 22, 20, 30], hR: [0, 0, 50], gR: 0, shL: [8, 6], shR: [8, 6], fL: [0.05, 0, 0.1, 0, 4, 0], fR: [0.05, 0, -0.1, 0, 20, 0] };
const SUMMON_UP = { hips: [0, 0.01, -0.02, -6, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-14, 0, 0], stab: 0.2, aR: [-166, 14, 0, 16], hR: [0, 20, 0], gR: 1, aL: [-60, 50, 0, 30], hL: [-60, 0, 30], gL: 0, shR: [16, 0] };
const SUMMON_SLAM = { hips: [0, -0.44, 0.1, 30, 0, 0], spine: [22, 0, 0], chest: [14, 0, 0], head: [-26, 0, 0], stab: 0.2, aR: [-50, 6, 20, 14], hR: [0, 40, 0], gR: 1, aL: [-46, 12, 20, 12], hL: [0, 0, 60], gL: 0, fL: [0.04, 0, 0.24, 0, 0, 0], fR: [0.06, 0, -0.26, 50, 16, 0] };
const BLOCK_W = { hips: [0, -0.08, -0.03, 4, -12, 0], spine: [4, -4, 0], head: [6, 12, 0], aR: [-49, 1, 5, 92], hR: [77, 27, 0], gR: 1, aL: [-48, -4, 50, 100], gL: 0.3, shR: [6, 8], fL: [0, 0, 0.12, 0, 0, 0], fR: [0.04, 0, -0.14, 0, 30, 0] };
const PARRY_HIT = { hips: [0, -0.06, 0.02, 2, -22, 0], spine: [0, -12, 0], chest: [-4, -18, 0], head: [0, 30, 0], aR: [-71, 33, -1, 69], hR: [19, 50, 0], gR: 1, aL: [-20, 22, 20, 50], shR: [6, -8] };
const FLINCH = { hips: [0, -0.04, -0.07, -6, 6, 0], spine: [-12, 6, 0], chest: [-8, 4, 0], neck: [-6, 0, 0], head: [-10, -8, 6], stab: 0.2, shL: [10, 0], shR: [10, 0], aL: [-12, 22, 20, 46], aR: [-8, 24, 20, 40] };
const STAG_A = { hips: [0.03, -0.08, -0.22, -12, 10, 3], spine: [-18, 8, 4], chest: [-12, 6, 0], head: [-16, -10, 8], stab: 0, aL: [-50, 58, 0, 40], aR: [-30, 66, 0, 34], gL: 0, fL: [0, 0, 0.1, -20, 0, 0], fR: [0.05, 0, -0.42, 0, 20, 0] };
const STAG_B = { hips: [0.02, -0.16, -0.2, 16, -4, -2], spine: [16, -4, 0], chest: [10, 0, 0], head: [6, 0, 0], stab: 0.3, aL: [-30, 34, 10, 50], aR: [-36, 30, 10, 60], fL: [0.03, 0, -0.06, 0, -10, 0], fR: [0.05, 0, -0.42, 0, 20, 0] };

// ---- combo / dash / boss key poses
const ov = (a, b) => ({ ...a, ...b });
const GUARD = { hips: [0, -0.06, 0.05, 4, 10, 0], aL: [-50, 20, 25, 115], hL: [0, 0, 0], gL: 1, aR: [-34, 22, 25, 125], hR: [0, 0, 0], gR: 1, head: [4, -8, 0] };
const SA1_END = ov(SL1_FOLLOW, { hips: [0.02, -0.08, 0.1, 5, 18, 0], spine: [5, 14, 0], chest: [5, 22, 4], head: [0, -26, 0] });
const SA2_HIT = ov(SL2_HIT, { hips: [-0.02, -0.11, 0.2, 5, -22, 0], fL: [0.05, 0, -0.1, 24, -10, 0], fR: [0.1, 0, 0.3, 0, 16, 0] });
const SA2_FOLLOW = ov(SL2_FOLLOW, { hips: [-0.03, -0.11, 0.22, 5, -32, 0], fL: [0.05, 0, -0.1, 28, -10, 0], fR: [0.1, 0, 0.3, 0, 16, 0] });
const SA2_END = ov(SA2_FOLLOW, { hips: [-0.02, -0.08, 0.18, 4, -22, 0], spine: [0, -14, 0], chest: [-2, -22, -4], head: [0, 28, 0] });
const SA3_HIT = ov(OVER_HIT, { hips: [0, -0.26, 0.24, 20, 12, 0], spine: [22, 8, 0] });
const THR_COIL = ov(THR_WIND, { hips: [0, -0.2, -0.16, 8, -36, 0], spine: [4, -18, 0], chest: [0, -22, 0], head: [-6, 52, 0], fL: [0, 0, 0.14, 0, 0, 0], fR: [0.04, 0, -0.26, 10, 40, 0] });
const THR_BIG = ov(THR_HIT, { hips: [0, -0.26, 0.34, 20, 30, 0], spine: [12, 14, 0], chest: [8, 20, 0], head: [-26, -40, 0], aL: [44, 30, 10, 30], shR: [2, 20], fL: [0, 0, 0.64, 0, -4, 0], fR: [0.03, 0, -0.44, 44, 30, 0] });
// greatsword: two-handed horizontal sweep
const GSW_WIND = { hips: [-0.03, -0.14, -0.08, 2, -34, 0], spine: [0, -18, 0], chest: [-2, -26, -4], head: [0, 56, 0],
  aR: [-104, 72, -12, 104], hR: [-85, 70, 0], gR: 1, aL: [-84, -34, 30, 84], hL: [0, 0, 0], gL: 1, shR: [6, -10], shL: [4, 16], fL: [0.04, 0, 0.16, 0, -6, 0], fR: [0.06, 0, -0.22, 0, 36, 0] };
const GSW_HIT = { hips: [0.03, -0.2, 0.14, 8, 30, 0], spine: [6, 20, 0], chest: [6, 30, 4], head: [0, -54, 0],
  aR: [-62, -18, 6, 34], hR: [85, 71, 0], gR: 1, aL: [-56, 6, 40, 70], hL: [0, 0, 0], gL: 1, shR: [0, 14], fL: [0.04, 0, 0.36, 0, -10, 0], fR: [0.05, 0, -0.26, 30, 24, 0] };
const GSW_FOLLOW = ov(GSW_HIT, { hips: [0.04, -0.2, 0.16, 8, 46, 0], spine: [8, 24, 0], chest: [8, 34, 6], head: [0, -70, 0], aR: [-58, -43, 45, 40], aL: [-46, 22, 44, 104] });
const GS_LEAP = ov(GS_WIND, { hips: [0, 0.14, 0.04, -12, -6, 0], spine: [-18, -6, 0], chest: [-14, -8, 0], fL: [0, 0.2, 0.14, 24, 0, 0], fR: [0.03, 0.28, -0.14, 40, 20, 0] });
const GS_SLAM = ov(GS_HIT, { hips: [0, -0.34, 0.3, 26, 8, 0], spine: [26, 6, 0], fL: [0.04, 0, 0.5, 0, -8, 0], fR: [0.05, 0, -0.3, 40, 26, 0] });
// fists
const DP_COIL = { hips: [0, -0.26, -0.12, 10, -38, 0], spine: [6, -16, 0], chest: [2, -24, 0], head: [-6, 60, 0], aR: [24, 24, 40, 132], hR: [0, 0, 0], gR: 1, aL: [-72, 10, 40, 56], hL: [0, 0, 0], gL: 1, shR: [6, -14], fL: [0, 0, 0.14, 0, 0, 0], fR: [0.04, 0, -0.3, 20, 38, 0] };
const DP_HIT = ov(CROSS, { hips: [0, -0.22, 0.36, 18, 46, 0], spine: [8, 20, 0], chest: [8, 32, 0], head: [-22, -76, 0], aL: [34, 24, 30, 124], shR: [6, 24], fL: [0, 0, 0.62, 0, -6, 0], fR: [0.03, 0, -0.46, 50, 24, 0] });
const UPPER_BIG = ov(UPPER, { hips: [0, 0.1, 0.16, -8, -34, 0], spine: [-12, -18, 0], aR: [-140, 4, 40, 84], fL: [0, 0.06, 0.2, 14, 0, 0], fR: [0.03, 0.12, -0.06, 50, 10, 0] });
// staff / tome
const STF_PULL = { hips: [0, -0.1, -0.08, 4, -26, 0], spine: [2, -12, 0], chest: [0, -18, 0], head: [0, 40, 0], aR: [-34, 22, 30, 120], hR: [0, 40, 0], gR: 1, aL: [-74, 12, 30, 40], hL: [0, 0, 40], gL: 0, fL: [0, 0, 0.1, 0, 0, 0], fR: [0.03, 0, -0.2, 0, 34, 0] };
const STF_JAB = { hips: [0, -0.14, 0.2, 10, 22, 0], spine: [8, 12, 0], chest: [4, 18, 0], head: [-12, -34, 0], aR: [-86, 2, 20, 6], hR: [0, 66, 0], gR: 1, aL: [30, 28, 10, 40], shR: [2, 18], fL: [0, 0, 0.42, 0, -4, 0], fR: [0.03, 0, -0.26, 34, 28, 0] };
const TM_SWEEP_W = { hips: [0, -0.06, 0, 2, 24, 0], spine: [2, 12, 0], chest: [2, 18, 0], head: [0, -30, 0], aR: [-74, -30, 40, 104], hR: [0, 0, 30], gR: 0.2, fL: [0, 0, 0.1, 0, 0, 0], fR: [0.03, 0, -0.1, 0, 20, 0] };
const TM_SWEEP = { hips: [0, -0.09, 0.1, 4, -22, 0], spine: [0, -14, 0], chest: [-2, -22, 0], head: [0, 36, 0], aR: [-88, 40, 0, 6], hR: [0, 0, 60], gR: 0, shR: [4, -6], fL: [0.06, 0, -0.06, 16, -8, 0], fR: [0.1, 0, 0.24, 0, 14, 0] };
const TM_RAISE = { hips: [0, 0.03, -0.06, -8, -10, 0], spine: [-10, -6, 0], chest: [-10, -8, 0], head: [-6, 12, 0], aL: [-150, 24, 30, 44], hL: [-70, 0, 10], gL: 0.15, shL: [14, 0], aR: [-20, 30, 40, 126], hR: [0, 0, 30], gR: 0.5, fL: [0, 0, 0.06, 0, 0, 0], fR: [0.03, 0, -0.12, 0, 20, 0] };
const TM_B1 = ov(CAST_HIT, { aL: [-140, 26, 30, 50], hL: [-70, 0, 10], gL: 0.15, shL: [12, 0] });
const TM_B2 = { hips: [0, -0.16, 0.22, 12, 0, 0], spine: [10, 0, 0], chest: [6, 0, 0], head: [-16, 0, 0], aL: [-84, 14, 30, 30], hL: [-40, 0, 40], gL: 0.1, aR: [-88, 14, 20, 6], hR: [0, 0, 64], gR: 0, shL: [4, 14], shR: [4, 14], fL: [0.03, 0, 0.4, 0, -4, 0], fR: [0.04, 0, -0.24, 34, 22, 0] };
// bow
const POWER_AIM = ov(BOW_AIM, { hips: [0, -0.1, -0.06, -4, -34, 0], spine: [-6, -18, 0], chest: [-6, -24, 0], aR: [-4, 104, 0, 152], shR: [8, -22], fL: [0.03, 0, 0.3, 0, -4, 0], fR: [0.06, 0, -0.26, 0, 66, 0] });
const POWER_LOOSE = ov(LOOSE, { hips: [0, -0.08, -0.12, -8, -36, 0], spine: [-8, -18, 0], chest: [-8, -24, 0], aR: [10, 118, 0, 60], shR: [6, -28], fL: [0.03, 0, 0.3, 0, -4, 0], fR: [0.06, 0, -0.26, 0, 66, 0] });
// dash
const DASH = { hips: [0, -0.3, 0.1, 36, 0, 0], spine: [14, 0, 0], chest: [8, 0, 0], neck: [-12, 0, 0], head: [-26, 0, 0], stab: 0, aL: [52, 26, 10, 24], aR: [56, 28, 10, 28], gL: 0.7, gR: 1, fL: [0, 0.03, 0.5, -10, 0, 0], fR: [0.02, 0.12, -0.56, 62, 0, 0] };
// boss (armoured revenant, two-handed weapon)
const BS_PREP = { hips: [0, -0.16, 0.02, 12, -10, 0], spine: [10, -6, 0], chest: [6, -8, 0], head: [-14, 14, 0], aR: [-30, 20, 10, 70], hR: [-40, 60, 0], gR: 1, aL: [-50, -16, 30, 70], hL: [0, 0, 0], gL: 1, fL: [0.06, 0, 0.1, 0, -8, 0], fR: [0.08, 0, -0.14, 0, 26, 0] };
const BS_UP = ov(GS_WIND, { hips: [0, 0.02, -0.16, -14, -10, 0], spine: [-18, -8, 0], chest: [-16, -10, 0], head: [22, 12, 0], shL: [18, 0], shR: [18, 0], fL: [0.06, 0, 0.12, 0, -8, 0], fR: [0.08, 0, -0.2, 0, 26, 0] });
const BS_DOWN = ov(GS_HIT, { hips: [0, -0.36, 0.28, 28, 8, 0], spine: [28, 6, 0], chest: [20, 6, 0], head: [-30, -8, 0], fL: [0.06, 0, 0.46, 0, -8, 0], fR: [0.08, 0, -0.28, 36, 26, 0] });
const BW_WIND = { hips: [0, -0.32, -0.02, 12, 64, 0], spine: [8, 22, 0], chest: [4, 28, 0], head: [-8, -84, 0], stab: 0, aR: [-56, -40, 60, 96], hR: [20, 20, 0], gR: 1, aL: [-24, 30, 10, 100], gL: 1, fL: [0.08, 0, 0.1, 0, -20, 0], fR: [0.1, 0, -0.1, 0, 10, 0] };
const BCHARGE = { hips: [0, -0.2, 0.06, 22, -30, 0], spine: [18, -10, 0], chest: [14, -14, 6], neck: [-10, 14, 0], head: [-20, 24, 0], stab: 0, shL: [14, 16], aL: [-34, 6, 70, 124], hL: [0, 0, 0], gL: 1, aR: [34, 26, 0, 44], gR: 1, fL: [0.04, 0, 0.22, 0, -6, 0], fR: [0.06, 0, -0.3, 30, 20, 0] };
const ROAR_IN = { hips: [0, -0.2, 0.02, 16, 0, 0], spine: [18, 0, 0], chest: [12, 0, 0], head: [10, 0, 0], stab: 0, aL: [-40, 0, 50, 110], aR: [-40, 0, 50, 110], gL: 1, gR: 1, shL: [6, 14], shR: [6, 14], fL: [0.06, 0, 0.04, 0, 0, 0], fR: [0.08, 0, -0.06, 0, 16, 0] };
const ROAR = { hips: [0, -0.06, -0.04, -10, 0, 0], spine: [-16, 0, 0], chest: [-16, 0, 0], neck: [-4, 0, 0], head: [-6, 0, 0], stab: 0, aL: [-6, 64, -34, 54], hL: [0, 0, -20], gL: 0.3, aR: [-6, 64, -34, 54], hR: [0, 20, -10], gR: 1, shL: [10, -12], shR: [10, -12], fL: [0.12, 0, 0.06, 0, 6, 0], fR: [0.14, 0, -0.08, 0, 22, 0] };
const shake = (lo, hi, f, amp, chans) => function (r, t, T, w) { const k = w * sstep(lo, lo + 0.08, t) * (1 - sstep(hi - 0.04, hi, t)); if (k <= 0) return; const a = Math.sin(r.t * f) * amp * k; for (let i = 0; i < chans.length; i++) T[chans[i]] += i & 1 ? -a : a; };

export const ACTIONS = {
  slash1: { dur: 0.52, ev: 0.42, lower: 'still', keys: [[0.28, SL1_WIND, 'out'], [0.44, SL1_HIT, 'in3'], [0.6, SL1_FOLLOW, 'out3'], [0.72, SL1_FOLLOW, 'lin'], [1, {}, 'io']] },
  slash2: { dur: 0.5, ev: 0.4, lower: 'still', keys: [[0.26, SL2_WIND, 'out'], [0.42, SL2_HIT, 'in3'], [0.58, SL2_FOLLOW, 'out3'], [0.7, SL2_FOLLOW, 'lin'], [1, {}, 'io']] },
  slash3: { dur: 0.8, ev: 0.5, lower: 'still', keys: [[0.34, OVER_WIND, 'out'], [0.42, OVER_WIND, 'lin'], [0.53, OVER_HIT, 'in3'], [0.74, { ...OVER_HIT, hips: [0, -0.24, 0.2, 18, 10, 0] }, 'out3'], [1, {}, 'io']] },
  heavy: { dur: 1.1, ev: 0.52, lower: 'still', keys: [[0.36, GS_WIND, 'out'], [0.45, { ...GS_WIND, spine: [-15, -8, 0] }, 'lin'], [0.55, GS_HIT, 'in3'], [0.76, { ...GS_HIT, hips: [0, -0.28, 0.16, 22, 8, 0] }, 'out3'], [1, {}, 'io']] },
  thrust: { dur: 0.55, ev: 0.42, lower: 'still', keys: [[0.3, THR_WIND, 'out'], [0.44, THR_HIT, 'in3'], [0.62, THR_HIT, 'lin'], [1, {}, 'io']] },
  spin: { dur: 0.75, ev: 0.45, lower: 'full', wrap: H + 4, keys: [
    [0.2, { hips: [0, -0.14, 0, 6, 50, 0], spine: [4, 16, 0], chest: [2, 20, 0], head: [0, -40, 0], aR: [-60, -34, 60, 100], hR: [20, 20, 0], gR: 1, aL: [-20, 40, 10, 60] }, 'out'],
    [0.5, { hips: [0, -0.1, 0, 4, -150, 0], spine: [2, -14, 0], chest: [0, -18, 0], head: [0, -20, 0], stab: 0, ...SPIN_ARM, kL: [-22, 10, 10, 36, 4], kR: [-6, 10, 14, 30, 16] }, 'in'],
    [0.74, { hips: [0, -0.1, 0, 4, -330, 0], spine: [2, -16, 0], chest: [0, -20, 0], head: [0, 20, 0], stab: 0, ...SPIN_ARM, kL: [-20, 10, 12, 34, 6], kR: [-8, 10, 12, 32, 12] }, 'lin'],
    [0.88, { hips: [0, -0.1, 0, 4, -372, 0], stab: 0, spine: [0, -14, 0], chest: [0, -16, 0], aR: [-40, 96, 0, 30], hR: [0, 30, 0], gR: 1 }, 'out'], [1, { hips: [0, 0, 0, 0, -360, 0], stab: 0 }, 'io']] },
  punch1: { dur: 0.3, ev: 0.36, lower: 'still', keys: [[0.14, { aL: [-30, 16, 50, 128], hips: [0, -0.07, 0, 4, 8, 0] }, 'out'], [0.38, JAB, 'in'], [0.52, JAB, 'lin'], [1, {}, 'io']] },
  punch2: { dur: 0.36, ev: 0.4, lower: 'still', keys: [[0.2, { aR: [-10, 20, 46, 132], hips: [0, -0.08, -0.03, 4, -14, 0], chest: [0, -10, 0] }, 'out'], [0.42, CROSS, 'in'], [0.58, CROSS, 'lin'], [1, {}, 'io']] },
  punch3: { dur: 0.46, ev: 0.44, lower: 'still', keys: [[0.26, HOOK_WIND, 'out'], [0.46, HOOK, 'in3'], [0.62, { ...HOOK, hips: [0, -0.1, 0.1, 6, -50, 0] }, 'out'], [1, {}, 'io']] },
  uppercut: { dur: 0.6, ev: 0.46, lower: 'still', keys: [[0.3, UPPER_WIND, 'out'], [0.48, UPPER, 'in3'], [0.66, { ...UPPER, hips: [0, 0.05, 0.12, -6, -34, 0] }, 'out'], [1, {}, 'io']] },
  bow_draw: { dur: 0.7, hold: true, lower: 'still', keys: [[0.34, NOCK, 'io'], [1, BOW_AIM, 'io']] },
  bow_release: { dur: 0.5, ev: 0.06, lower: 'still', keys: [[0, BOW_AIM], [0.14, LOOSE, 'snap'], [0.45, LOOSE, 'lin'], [1, {}, 'io']] },
  cast: { dur: 0.5, ev: 0.45, lower: 'still', keys: [[0.3, CAST_WIND, 'out'], [0.46, CAST_HIT, 'in3'], [0.66, CAST_HIT, 'lin'], [1, {}, 'io']] },
  cast_channel: { dur: 0.5, hold: true, ev: 0.9, lower: 'still', keys: [[0.4, { aL: [-40, 30, 30, 90], aR: [-40, 30, 30, 90], hips: [0, -0.03, -0.03, -2, 0, 0], gL: 0.3, gR: 0.3 }, 'out'], [1, CHANNEL, 'back']],
    fn(r, t, T, w) { const k = w * sstep(0.6, 1, t), a = Math.sin(r.t * 5.3) * 3 * k, b = Math.sin(r.t * 31) * 0.8 * k; T[AL] += a + b; T[AR] += a - b; T[AL + 3] += -a * 1.5; T[AR + 3] += -a * 1.5; T[H + 1] += Math.sin(r.t * 5.3 + 1) * 0.008 * k; } },
  summon: { dur: 1.4, ev: 0.62, lower: 'still', keys: [[0.2, { hips: [0, -0.08, 0, 6, 0, 0], aR: [-30, 16, 30, 90], gR: 1 }, 'io'], [0.42, SUMMON_UP, 'back'], [0.52, SUMMON_UP, 'lin'], [0.63, SUMMON_SLAM, 'in3'], [0.82, SUMMON_SLAM, 'lin'], [1, {}, 'io']],
    fn(r, t, T, w) { const k = w * sstep(0.36, 0.46, t) * (1 - sstep(0.5, 0.56, t)); T[AR + 5] += Math.sin(r.t * 26) * 22 * k; } },
  block: { dur: 0.16, hold: true, lower: 'still', keys: [[1, BLOCK_W, 'out']] },
  block_shield: { dur: 0.16, hold: true, lower: 'still', keys: [[1, AIM.sword_shield, 'out']] },
  parry: { dur: 0.36, ev: 0.3, lower: 'still', keys: [[0.16, { ...BLOCK_W, aR: [-70, -24, 66, 104] }, 'out'], [0.34, PARRY_HIT, 'snap'], [0.56, PARRY_HIT, 'lin'], [1, {}, 'io']] },
  roll: { dur: 0.72, lower: 'full', wrap: H + 3, keys: [
    [0.13, { hips: [0, -0.3, 0.06, 46, 0, 0], spine: [20, 0, 0], chest: [16, 0, 0], head: [10, 0, 0], stab: 0, aL: [-74, 12, 30, 40], aR: [-74, 12, 30, 40], kL: [-96, 0, 6, 108, -20], kR: [-70, 0, 6, 100, -10] }, 'out'],
    [0.3, { ...TUCK, hips: [0, -0.55, 0.04, 118, 0, 0] }, 'lin'], [0.5, { ...TUCK, hips: [0, -0.6, 0, 196, 0, 0] }, 'lin'], [0.7, { ...TUCK, hips: [0, -0.58, 0, 290, 0, 0] }, 'lin'],
    [0.86, { hips: [0, -0.5, 0, 374, 0, 0], spine: [16, 0, 0], chest: [10, 0, 0], head: [-10, 0, 0], stab: 0, aL: [-50, 20, 30, 60], aR: [-50, 20, 30, 60], kL: [-112, 0, 10, 136, -30], kR: [-98, 0, 10, 140, -8] }, 'lin'],
    [1, { hips: [0, -0.1, 0, 360, 0, 0], stab: 0, spine: [8, 0, 0], kL: [-30, 0, 4, 44, -14], kR: [-14, 0, 4, 40, -20] }, 'out']] },
  hit: { dur: 0.36, lower: 'still', keys: [[0.2, FLINCH, 'snap'], [0.36, FLINCH, 'lin'], [1, {}, 'io']] },
  stagger: { dur: 0.9, lower: 'full', keys: [[0.16, STAG_A, 'snap'], [0.3, STAG_A, 'lin'], [0.56, STAG_B, 'io'], [0.72, STAG_B, 'lin'], [1, {}, 'io']] },
  die: { dur: 1.25, hold: true, lower: 'full', keys: [
    [0.14, { hips: [0, -0.1, -0.08, -10, 8, 0], spine: [-20, 6, 0], chest: [-14, 0, 0], head: [-24, -10, 0], stab: 0, aL: [-40, 50, 0, 40], aR: [-24, 60, 0, 30], gL: 0.1, gR: 0.3, kL: [-12, 0, 4, 40, -18], kR: [4, 0, 4, 44, -20] }, 'snap'],
    [0.4, { hips: [0, -0.34, -0.3, -38, 4, 0], spine: [6, 0, 0], chest: [8, 0, 0], head: [16, 0, 0], stab: 0, aL: [-60, 40, 0, 50], aR: [-50, 50, 0, 40], kL: [-58, 6, 8, 92, 0], kR: [-36, 8, 8, 80, 0] }, 'io'],
    [0.62, LYING, 'in'], [0.72, { ...LYING, hips: [0, -0.77, -0.76, -86, 0, 0], kL: [-20, 14, 12, 26, 30], kR: [-28, 20, 9, 50, 30], head: [8, 20, 0] }, 'out'], [0.86, LYING, 'io'], [1, LYING, 'lin']] },
  pickup: { dur: 0.7, ev: 0.48, lower: 'still', keys: [[0.46, { hips: [0, -0.46, 0.02, 34, 8, 0], spine: [26, 6, 0], chest: [12, 6, 0], head: [-12, -8, 0], stab: 0.3, aR: [-56, 4, 24, 16], hR: [0, 0, -10], gR: 0, aL: [10, 20, 10, 60], fL: [0.03, 0, 0.14, 0, 0, 0], fR: [0.05, 0, -0.16, 40, 14, 0] }, 'io'], [0.56, { hips: [0, -0.48, 0.02, 36, 8, 0], spine: [28, 6, 0], aR: [-52, 4, 24, 20], gR: 1, fL: [0.03, 0, 0.14, 0, 0, 0], fR: [0.05, 0, -0.16, 40, 14, 0] }, 'lin'], [1, {}, 'io']] },
  drink: { dur: 1.3, ev: 0.55, lower: 'none', keys: [[0.24, { aR: [-58, 0, 62, 136], hR: [-30, 0, 0], gR: 0.9, head: [-4, 0, 0] }, 'io'], [0.36, { aR: [-66, 2, 64, 142], hR: [-60, 0, 0], gR: 0.9, spine: [-4, 0, 0], chest: [-4, 0, 0], head: [-22, 0, 0], stab: 0 }, 'io'], [0.72, { aR: [-72, 4, 64, 144], hR: [-80, 0, 0], gR: 0.9, spine: [-6, 0, 0], chest: [-6, 0, 0], head: [-28, 0, 0], stab: 0 }, 'lin'], [1, {}, 'io']] },
  interact: { dur: 0.6, ev: 0.45, lower: 'none', keys: [[0.4, { spine: [6, 8, 0], chest: [4, 10, 0], aR: [-68, 4, 24, 38], hR: [0, 0, 20], gR: 0.1, head: [6, -8, 0] }, 'io'], [0.6, { spine: [7, 9, 0], chest: [4, 10, 0], aR: [-72, 4, 24, 30], hR: [0, 0, 10], gR: 0.6 }, 'lin'], [1, {}, 'io']] },
  z_attack: { dur: 0.9, ev: 0.5, lower: 'still', keys: [
    [0.34, { hips: [0, -0.02, -0.06, -8, 0, 0], spine: [-14, -8, 0], chest: [-12, -6, 0], head: [4, 0, 10], stab: 0, aL: [-150, 30, 10, 60], aR: [-164, 34, 0, 46], hL: [0, 0, -30], hR: [0, 0, -30], gL: 0.5, gR: 0.5, shL: [14, 0], shR: [14, 0] }, 'out'],
    [0.42, { spine: [-16, -10, 0], aL: [-152, 30, 10, 64], aR: [-168, 34, 0, 50] }, 'lin'],
    [0.54, { hips: [0, -0.14, 0.16, 18, 8, 0], spine: [24, 10, 0], chest: [18, 6, 0], head: [-24, 0, -8], stab: 0, aL: [-58, -8, 30, 40], aR: [-42, -18, 40, 30], hL: [0, 0, -40], hR: [0, 0, -40], gL: 0.5, gR: 0.5, fL: [0.04, 0, 0.3, 0, 0, 0], fR: [0.04, 0, -0.14, 30, 10, 0] }, 'in3'],
    [0.72, { hips: [0, -0.16, 0.16, 22, 10, 0], spine: [28, 12, 0], chest: [18, 6, 0], aL: [-30, -14, 40, 50], aR: [-16, -20, 50, 44], fL: [0.04, 0, 0.3, 0, 0, 0], fR: [0.04, 0, -0.14, 30, 10, 0] }, 'out'], [1, {}, 'io']] },
  z_lunge: { dur: 0.85, ev: 0.52, lower: 'full', keys: [
    [0.32, { hips: [0, -0.26, -0.12, 22, 0, 0], spine: [16, 0, 0], head: [-30, 0, 0], stab: 0, aL: [30, 30, 10, 70], aR: [36, 30, 10, 76], hL: [0, 0, -30], hR: [0, 0, -30], fL: [0.04, 0, 0.06, 0, 0, 0], fR: [0.04, 0, -0.1, 20, 0, 0] }, 'out'],
    [0.52, { hips: [0, -0.1, 0.42, 40, 0, 0], spine: [10, 0, 0], chest: [4, 0, 0], neck: [-20, 0, 0], head: [-34, 0, 0], stab: 0, aL: [-104, 6, 30, 26], aR: [-110, 6, 30, 22], hL: [0, 0, -40], hR: [0, 0, -40], gL: 0.6, gR: 0.6, fL: [0.03, 0, 0.36, 0, 0, 0], fR: [0.04, 0, -0.42, 56, 0, 0] }, 'in3'],
    [0.7, { hips: [0, -0.18, 0.4, 46, 0, 0], spine: [16, 0, 0], neck: [-14, 0, 0], head: [-14, 0, 0], stab: 0, aL: [-84, -14, 40, 70], aR: [-88, -14, 40, 70], fL: [0.03, 0, 0.36, 0, 0, 0], fR: [0.04, 0, -0.3, 50, 0, 0] }, 'out'], [1, {}, 'io']] },
  z_rise: { dur: 1.8, lower: 'full', snap: true, keys: [[0, PRONE], [0.16, { ...PRONE, head: [-34, 16, 0], aR: [-130, 40, 0, 100] }, 'io'],
    [0.46, { hips: [0, -0.56, -0.06, 58, 0, 0], spine: [-10, 0, 0], chest: [-12, 0, 0], neck: [-20, 0, 0], head: [-26, -10, 0], stab: 0, aL: [-88, 16, 10, 12], aR: [-92, 18, 10, 16], gL: 0.2, gR: 0.2, kL: [-112, 0, 8, 128, 30], kR: [-60, 0, 8, 110, 50] }, 'io'],
    [0.74, { hips: [0, -0.36, -0.02, 36, 6, 0], spine: [16, 0, 0], chest: [8, 0, 0], head: [-16, 8, 0], stab: 0, aL: [-40, 20, 20, 40], aR: [-30, 24, 20, 50], kL: [-104, 0, 8, 96, -18], kR: [-50, 0, 8, 104, 0] }, 'io'], [1, {}, 'io']] },
  mount: { dur: 0.9, lower: 'full', keys: [[0.24, { hips: [0, -0.22, 0, 14, 0, 0], spine: [10, 0, 0], aL: [-80, 10, 20, 40], aR: [-80, 10, 20, 40], gL: 1, gR: 1 }, 'io'],
    [0.6, { hips: [0.06, 0.08, 0, 10, 0, 10], spine: [8, 0, -8], aL: [-60, 10, 30, 70], aR: [-60, 10, 30, 70], gL: 1, gR: 1, kL: [-30, 0, 10, 50, 10], kR: [-40, 0, 74, 70, 10] }, 'out'], [1, RIDE, 'io']] },
  dismount: { dur: 0.8, lower: 'full', keys: [[0, RIDE], [0.4, { hips: [0.06, 0.08, 0, 10, 0, 10], spine: [8, 0, -8], aL: [-60, 10, 30, 70], aR: [-60, 10, 30, 70], kL: [-30, 0, 10, 50, 10], kR: [-40, 0, 74, 70, 10] }, 'io'],
    [0.76, { hips: [0, -0.24, 0, 14, 0, 0], spine: [10, 0, 0], aL: [-30, 20, 20, 40], aR: [-30, 20, 20, 40] }, 'in'], [1, {}, 'io']] },
  // ---- weapon combos (see COMBOS). Mid-combo steps end in their follow-through; `out` (s) is the recovery fade when nothing chains.
  sword_a1: { dur: 0.46, ev: 0.4, out: 0.26, lower: 'still', keys: [[0.24, SL1_WIND, 'out'], [0.42, SL1_HIT, 'in3'], [0.62, SL1_FOLLOW, 'out3'], [1, SA1_END, 'io']] },
  sword_a2: { dur: 0.46, ev: 0.4, out: 0.26, lower: 'still', keys: [[0.22, SL2_WIND, 'out'], [0.42, SA2_HIT, 'in3'], [0.62, SA2_FOLLOW, 'out3'], [1, SA2_END, 'io']] },
  sword_a3: { dur: 0.58, ev: 0.46, out: 0.28, lower: 'still', keys: [[0.3, OVER_WIND, 'out'], [0.36, OVER_WIND, 'lin'], [0.48, OVER_HIT, 'in3'], [0.7, SA3_HIT, 'out3'], [1, OVER_HIT, 'io']] },
  sword_a4: { dur: 0.72, ev: 0.5, lower: 'full', keys: [[0.28, THR_COIL, 'out'], [0.38, ov(THR_COIL, { hips: [0, -0.22, -0.18, 8, -38, 0] }), 'lin'], [0.52, THR_BIG, 'in3'], [0.76, ov(THR_BIG, { hips: [0, -0.28, 0.36, 22, 32, 0] }), 'out'], [1, {}, 'io']] },
  gs_a1: { dur: 0.72, ev: 0.46, out: 0.3, lower: 'still', keys: [[0.3, GSW_WIND, 'out'], [0.36, ov(GSW_WIND, { chest: [-2, -30, -4] }), 'lin'], [0.48, GSW_HIT, 'in3'], [0.66, GSW_FOLLOW, 'out3'], [1, ov(GSW_FOLLOW, { hips: [0.04, -0.16, 0.14, 8, 40, 0] }), 'io']] },
  gs_a2: { dur: 0.86, ev: 0.5, lower: 'full', wrap: H + 4, keys: [
    [0.22, { hips: [0, -0.24, 0, 8, 58, 0], spine: [6, 20, 0], chest: [4, 26, 0], head: [0, -60, 0], stab: 0, aR: [-60, -38, 60, 96], hR: [20, 20, 0], gR: 1, aL: [-40, 20, 30, 100], gL: 1 }, 'out'],
    [0.52, { hips: [0, -0.2, 0.04, 6, -150, 0], spine: [2, -16, 0], chest: [0, -20, 0], head: [0, -20, 0], stab: 0, ...SPIN_ARM, aL: [-20, 60, 0, 70], kL: [-26, 12, 10, 44, 4], kR: [-8, 12, 14, 38, 16] }, 'in'],
    [0.74, { hips: [0, -0.2, 0.04, 6, -330, 0], spine: [2, -18, 0], chest: [0, -22, 0], head: [0, 20, 0], stab: 0, ...SPIN_ARM, aL: [-20, 60, 0, 70], kL: [-24, 12, 12, 42, 6], kR: [-10, 12, 12, 40, 12] }, 'lin'],
    [0.88, { hips: [0, -0.14, 0, 4, -374, 0], stab: 0, spine: [0, -14, 0], chest: [0, -18, 0], aR: [-40, 96, 0, 30], hR: [0, 30, 0], gR: 1 }, 'out'], [1, { hips: [0, -0.04, 0, 0, -360, 0], stab: 0 }, 'io']] },
  gs_a3: { dur: 1.0, ev: 0.56, lower: 'full', keys: [[0.26, ov(GS_WIND, { hips: [0, -0.14, -0.1, -4, -10, 0] }), 'out'], [0.44, GS_LEAP, 'io'], [0.57, GS_SLAM, 'in3'], [0.8, ov(GS_SLAM, { hips: [0, -0.38, 0.3, 28, 8, 0] }), 'out3'], [1, {}, 'io']] },
  fist_a1: { dur: 0.28, ev: 0.38, out: 0.22, lower: 'still', keys: [[0.14, { aL: [-30, 16, 50, 128], gL: 1, hips: [0, -0.07, 0, 4, 10, 0] }, 'out'], [0.4, JAB, 'in'], [0.6, JAB, 'lin'], [1, GUARD, 'io']] },
  fist_a2: { dur: 0.32, ev: 0.4, out: 0.22, lower: 'still', keys: [[0.18, { aR: [-10, 20, 46, 132], gR: 1, hips: [0, -0.08, -0.02, 4, -16, 0], chest: [0, -12, 0] }, 'out'], [0.42, CROSS, 'in'], [0.62, CROSS, 'lin'], [1, ov(GUARD, { hips: [0, -0.07, 0.08, 4, 16, 0] }), 'io']] },
  fist_hook: { dur: 0.4, ev: 0.44, out: 0.22, lower: 'still', keys: [[0.24, HOOK_WIND, 'out'], [0.46, HOOK, 'in3'], [0.66, ov(HOOK, { hips: [0, -0.1, 0.1, 6, -52, 0] }), 'out'], [1, ov(GUARD, { hips: [0, -0.07, 0.08, 4, -14, 0] }), 'io']] },
  fist_a3: { dur: 0.56, ev: 0.46, out: 0.24, lower: 'still', keys: [[0.3, UPPER_WIND, 'out'], [0.48, UPPER_BIG, 'in3'], [0.68, ov(UPPER_BIG, { hips: [0, 0.12, 0.16, -10, -38, 0] }), 'out'], [1, ov(GUARD, { hips: [0, -0.1, 0.1, 6, -10, 0] }), 'io']] },
  fist_a4: { dur: 0.64, ev: 0.5, lower: 'full', keys: [[0.28, DP_COIL, 'out'], [0.38, ov(DP_COIL, { hips: [0, -0.28, -0.14, 10, -40, 0] }), 'lin'], [0.52, DP_HIT, 'in3'], [0.76, ov(DP_HIT, { hips: [0, -0.24, 0.38, 20, 50, 0] }), 'out'], [1, {}, 'io']] },
  staff_a1: { dur: 0.5, ev: 0.42, out: 0.26, lower: 'still', keys: [[0.26, SL1_WIND, 'out'], [0.44, SL1_HIT, 'in3'], [0.64, SL1_FOLLOW, 'out3'], [1, SA1_END, 'io']] },
  staff_a2: { dur: 0.5, ev: 0.46, out: 0.26, lower: 'still', keys: [[0.28, STF_PULL, 'out'], [0.48, STF_JAB, 'in3'], [0.7, ov(STF_JAB, { aR: [-80, 6, 20, 24] }), 'out'], [1, ov(STF_JAB, { hips: [0, -0.1, 0.14, 6, 14, 0], aR: [-70, 10, 20, 40] }), 'io']] },
  staff_a3: { dur: 0.9, ev: 0.6, lower: 'still', keys: [[0.18, { hips: [0, -0.1, 0, 6, 0, 0], aR: [-40, 16, 30, 96], gR: 1 }, 'out'], [0.4, SUMMON_UP, 'back'], [0.5, SUMMON_UP, 'lin'], [0.61, SUMMON_SLAM, 'in3'], [0.82, SUMMON_SLAM, 'lin'], [1, {}, 'io']] },
  tome_a1: { dur: 0.42, ev: 0.45, out: 0.24, lower: 'still', keys: [[0.28, CAST_WIND, 'out'], [0.46, CAST_HIT, 'in3'], [0.7, CAST_HIT, 'lin'], [1, ov(CAST_HIT, { aR: [-70, 10, 30, 40], hips: [0, -0.06, 0.08, 4, 14, 0] }), 'io']] },
  tome_a2: { dur: 0.44, ev: 0.45, out: 0.24, lower: 'still', keys: [[0.26, TM_SWEEP_W, 'out'], [0.47, TM_SWEEP, 'in3'], [0.7, ov(TM_SWEEP, { aR: [-84, 56, 0, 10] }), 'out'], [1, ov(TM_SWEEP, { aR: [-70, 50, 0, 40] }), 'io']] },
  tome_a3: { dur: 0.95, ev: 0.5, evs: [0.5, 0.7], lower: 'still', keys: [[0.3, TM_RAISE, 'out'], [0.4, TM_RAISE, 'lin'], [0.51, TM_B1, 'in3'], [0.61, ov(TM_B1, { aR: [-50, 20, 40, 110], hR: [0, 0, 30], hips: [0, -0.1, 0.04, 6, -8, 0], chest: [0, -10, 0] }), 'out'], [0.71, TM_B2, 'in3'], [0.86, TM_B2, 'lin'], [1, {}, 'io']] },
  bow_quick: { dur: 0.5, ev: 0.62, lower: 'still', keys: [[0.26, NOCK, 'out'], [0.56, BOW_AIM, 'io'], [0.66, LOOSE, 'snap'], [0.84, LOOSE, 'lin'], [1, {}, 'io']] },
  bow_power: { dur: 1.1, ev: 0.7, lower: 'still', keys: [[0.18, NOCK, 'io'], [0.42, BOW_AIM, 'io'], [0.62, POWER_AIM, 'out'], [0.69, POWER_AIM, 'lin'], [0.75, POWER_LOOSE, 'snap'], [0.9, POWER_LOOSE, 'lin'], [1, {}, 'io']],
    fn: shake(0.46, 0.7, 34, 1.6, [AR + 1, AL + 1, AR]) },
  dash: { dur: 0.25, out: 0.2, lower: 'full', keys: [[0.3, DASH, 'out'], [0.8, ov(DASH, { hips: [0, -0.32, 0.14, 38, 0, 0] }), 'lin'], [1, { hips: [0, -0.16, 0.04, 14, 0, 0], spine: [8, 0, 0], aL: [20, 20, 10, 30], aR: [24, 22, 10, 34], fL: [0, 0, 0.3, 0, 0, 0], fR: [0.02, 0, -0.26, 30, 0, 0] }, 'io']] },
  // ---- boss (revenant): long readable wind-up, fast strike
  boss_slam: { dur: 1.6, ev: 0.69, lower: 'full', keys: [[0.14, BS_PREP, 'io'], [0.5, BS_UP, 'io'], [0.63, ov(BS_UP, { spine: [-22, -8, 0], hips: [0, 0.04, -0.18, -16, -10, 0] }), 'lin'], [0.7, BS_DOWN, 'in3'], [0.86, ov(BS_DOWN, { hips: [0, -0.4, 0.28, 30, 8, 0] }), 'out3'], [1, {}, 'io']],
    fn: shake(0.4, 0.65, 30, 1.4, [AR, AL, CH]) },
  boss_sweep: { dur: 1.4, ev: 0.6, lower: 'full', wrap: H + 4, keys: [
    [0.36, BW_WIND, 'io'], [0.5, ov(BW_WIND, { hips: [0, -0.36, -0.02, 14, 74, 0] }), 'lin'],
    [0.62, { hips: [0, -0.22, 0.04, 6, -150, 0], spine: [2, -16, 0], chest: [0, -20, 0], head: [0, -20, 0], stab: 0, ...SPIN_ARM, aL: [-20, 60, 0, 70], kL: [-26, 12, 10, 44, 4], kR: [-8, 12, 14, 38, 16] }, 'in'],
    [0.72, { hips: [0, -0.22, 0.04, 6, -330, 0], spine: [2, -18, 0], chest: [0, -22, 0], head: [0, 20, 0], stab: 0, ...SPIN_ARM, aL: [-20, 60, 0, 70], kL: [-24, 12, 12, 42, 6], kR: [-10, 12, 12, 40, 12] }, 'lin'],
    [0.84, { hips: [0, -0.16, 0, 4, -376, 0], stab: 0, spine: [0, -14, 0], chest: [0, -18, 0], aR: [-40, 96, 0, 30], hR: [0, 30, 0], gR: 1 }, 'out'], [1, { hips: [0, -0.04, 0, 0, -360, 0], stab: 0 }, 'io']] },
  boss_charge: { dur: 0.9, ev: 0.45, out: 0.3, lower: 'still', keys: [[0.24, { hips: [0, -0.04, -0.1, -8, -14, 0], spine: [-8, -6, 0], chest: [-8, -8, 0], head: [8, 10, 0], aL: [-50, 10, 60, 110], gL: 1, aR: [20, 30, 0, 50], gR: 1, shL: [10, 0], shR: [10, 0] }, 'io'], [0.45, BCHARGE, 'in'], [1, BCHARGE, 'lin']],
    fn(r, t, T, w) { const a = Math.sin(r.t * 13) * w; T[SP] += 2.5 * a; T[SHL] += 3 * a; T[AR] += 6 * a; } },
  boss_combo: { dur: 2.0, ev: 0.3, evs: [0.3, 0.54, 0.82], lower: 'still', keys: [
    [0.2, ov(SL1_WIND, { hips: [-0.02, -0.1, -0.08, 0, -28, 0], chest: [-4, -28, -4] }), 'io'], [0.26, ov(SL1_WIND, { hips: [-0.02, -0.11, -0.09, 0, -32, 0] }), 'lin'], [0.31, SL1_HIT, 'in3'], [0.38, SL1_FOLLOW, 'out3'],
    [0.46, SL2_WIND, 'io'], [0.5, SL2_WIND, 'lin'], [0.55, SA2_HIT, 'in3'], [0.62, SA2_FOLLOW, 'out3'],
    [0.73, BS_UP, 'io'], [0.78, BS_UP, 'lin'], [0.83, BS_DOWN, 'in3'], [0.92, BS_DOWN, 'lin'], [1, {}, 'io']] },
  boss_roar: { dur: 1.2, ev: 0.4, lower: 'still', keys: [[0.22, ROAR_IN, 'io'], [0.4, ROAR, 'back'], [0.8, ROAR, 'lin'], [1, {}, 'io']],
    fn: shake(0.36, 0.84, 38, 1.5, [AL + 1, AR + 1, HD, CH]) },
};
// ---------------------------------------------------------------- skill actions (one per active skill, see SKILL_ANIMS)
// Never shared with COMBOS / basic attacks. Arms are aimed for the body yaw of each key so strikes point at the target (+Z).
const HORSE = (w = 0.2) => ({ fL: [w, 0, 0.02, 0, 22, 0], fR: [w, 0, -0.02, 0, 22, 0] });
const KNEEL = { fL: [0.05, 0, 0.26, 0, -4, 0], fR: [0.06, 0, -0.3, 62, 14, 0] };
const FIST_L = { aL: [32, 22, 36, 108], hL: [0, 0, 0], gL: 1 }, FIST_R = { aR: [32, 22, 36, 108], hR: [0, 0, 0], gR: 1 };
const fns = (...f) => function (r, t, T, w) { for (let i = 0; i < f.length; i++) f[i](r, t, T, w); };
// sprinting legs (FK) under a body pitched `pitch` degrees, for dashes that cover ground
const runLegs = (lo, hi, pitch = 30, f = 21) => function (r, t, T, w) {
  const k = w * sstep(lo, lo + 0.1, t) * (1 - sstep(hi - 0.1, hi, t)); if (k <= 0) return;
  const s = Math.sin(r.t * f), c = Math.cos(r.t * f);
  for (const [o, d] of [[LL, 1], [LR, -1]]) {
    const P = [1, -(pitch + 6) - 44 * s * d, 0, 4, 60 + 44 * c * d, 20 - 20 * s * d];
    for (let i = 0; i < 6; i++) T[o + 6 + i] += (P[i] - T[o + 6 + i]) * k;
  }
};
// stance-aware hands for skills usable with several weapons: an empty right hand drops the weapon wrist (and opens into a casting palm when `palm` > 0),
// a tome stays cradled in the left hand (book = arm pose, or [from, to, t0, t1])
const EMPTY_R = { tome: 1, unarmed: 1, gauntlet: 1, bow: 1 };
const BOOK = [-48, 4, 30, 82, -74, 0, 14, 0.1], BOOK_UP = [-140, 26, 30, 50, -70, 0, 10, 0.15];
const hands = (palm = 0, book = null) => function (r, t, T, w) {
  const k = w * sstep(0, 0.12, t) * (1 - sstep(0.86, 1, t)); if (k <= 0) return;
  if (EMPTY_R[r.stance]) { T[AR + 4] *= 1 - 0.7 * k; T[AR + 5] *= 1 - k; if (palm) { T[AR + 6] += (palm - T[AR + 6]) * k; T[AR + 7] += (0.05 - T[AR + 7]) * k; } }
  if (book && r.stance === 'tome') {
    const u = book.length === 4 ? sstep(book[2], book[3], t) : 0, A = book.length === 4 ? book[0] : book, Bk = book.length === 4 ? book[1] : book;
    for (let i = 0; i < 8; i++) T[AL + i] += (lerp(A[i], Bk[i], u) - T[AL + i]) * k;
  }
};
const bowTilt = (e, o) => ov(BOW_AIM, { spine: [0, -18, e * 0.35], chest: [-2, -22, e * 0.45], aL: [-90, 74 + e * 0.2, 0, 4], aR: [-4, 96 - e * 0.2, 0, 148], ...o });
const bowLoose = (e, o) => ov(bowTilt(e), { aR: [0, 112 - e * 0.2, 0, 84], gR: 0.1, aL: [-90, 78 + e * 0.2, 0, 2], shR: [4, -22], ...o });

// ---- martial
const TWIN = { hips: [0, -0.22, 0.34, 18, 0, 0], spine: [10, 0, 0], chest: [6, 0, 0], head: [-14, 0, 0], aL: [-116, -6, 56, 4], aR: [-116, -6, 56, 4], hL: [0, 0, 0], hR: [0, 0, 0], gL: 1, gR: 1, shL: [4, 22], shR: [4, 22], fL: [0, 0, 0.6, 0, 0, 0], fR: [0.05, 0, -0.34, 44, 22, 0] };
const TP_COIL = { hips: [0, -0.32, -0.1, 6, -34, 0], spine: [2, -12, 0], chest: [0, -16, 0], head: [-4, 28, 0], aL: [-94, 58, 10, 20], hL: [0, 0, 62], gL: 0, aR: [34, 20, 30, 138], hR: [0, 0, 50], gR: 0, shR: [4, -14], fL: [0.14, 0, 0.14, 0, 8, 0], fR: [0.18, 0, -0.2, 0, 54, 0] };
const TP_HIT = { hips: [0, -0.3, 0.32, 10, 30, 0], spine: [6, 12, 0], chest: [4, 18, 0], head: [-8, -28, 0], aR: [-108, 56, 10, 2], hR: [0, 0, 74], gR: 0, shR: [6, 26], ...FIST_L, fL: [0.12, 0, 0.6, 0, -6, 0], fR: [0.16, 0, -0.36, 8, 44, 0] };
const SWAY = { hips: [0.1, -0.2, -0.3, -30, 26, -14], spine: [-22, 8, -10], chest: [-16, 8, -8], head: [16, -16, 10], stab: 0.6, aL: [-44, 30, 20, 104], gL: 0.6, aR: [-6, 36, 10, 84], gR: 0.6, fL: [0, 0, 0.18, -12, 0, 0], fR: [0.1, 0, -0.34, 0, 44, 0] };
const SNAP_KICK = { hips: [0, 0.02, 0.06, -16, 10, 0], spine: [-8, 4, 0], chest: [-4, 6, 0], head: [8, -8, 0], aL: [10, 40, 10, 60], gL: 1, aR: [-50, 24, 25, 120], gR: 1, kL: [-98, 0, 2, 4, 40], fR: [0.06, 0, -0.1, 0, 30, 0] };
const FURN = { hips: [0, -0.34, 0, 2, 0, 0], spine: [-6, 0, 0], chest: [-12, 0, 0], head: [-4, 0, 0], aL: [36, 30, 24, 104], aR: [36, 30, 24, 104], hL: [0, 0, 0], hR: [0, 0, 0], gL: 1, gR: 1, shL: [-4, -16], shR: [-4, -16], ...HORSE(0.26) };
const EB_UP = { hips: [0, 0.5, 0.06, -14, 0, 0], spine: [-14, 0, 0], chest: [-12, 0, 0], head: [8, 0, 0], stab: 0.3, aL: [-168, -8, 20, 34], aR: [-168, -8, 20, 34], hL: [0, 0, 0], hR: [0, 0, 0], gL: 1, gR: 1, shL: [16, 0], shR: [16, 0], kL: [-74, 0, 12, 116, 20], kR: [-36, 0, 12, 104, 24] };
const EB_SLAM = { hips: [0, -0.5, 0.2, 38, 0, 0], spine: [26, 0, 0], chest: [14, 0, 0], head: [-34, 0, 0], stab: 0.3, aL: [-84, -10, 30, 8], aR: [-84, -10, 30, 8], hL: [0, 0, 0], hR: [0, 0, 0], gL: 1, gR: 1, shL: [0, 18], shR: [0, 18], fL: [0.18, 0, 0.12, 0, 24, 0], fR: [0.18, 0, -0.2, 40, 26, 0] };
const MT_COIL = { hips: [0, -0.36, -0.14, 14, -40, 0], spine: [6, -14, 0], chest: [2, -20, 0], head: [-8, 34, 0], aR: [52, 30, 30, 142], hR: [0, 0, 0], gR: 1, aL: [-104, 66, 10, 14], hL: [0, 0, 56], gL: 0, shR: [6, -16], fL: [0.04, 0, 0.2, 0, 0, 0], fR: [0.08, 0, -0.34, 30, 46, 0] };
const MT_AIR = { hips: [0, 0.34, 0.2, 52, -30, 0], spine: [4, -12, 0], chest: [0, -16, 0], neck: [-20, 10, 0], head: [-34, 36, 0], stab: 0, aR: [30, 34, 30, 144], hR: [0, 0, 0], gR: 1, aL: [-150, 30, 20, 10], hL: [0, 0, 30], gL: 0, kL: [-80, 0, 6, 112, 30], kR: [26, 0, 6, 64, 40] };
const MT_HIT = { hips: [0, -0.3, 0.4, 34, 30, 0], spine: [12, 12, 0], chest: [8, 18, 0], head: [-24, -28, 0], aR: [-124, 52, 20, 2], hR: [0, 0, 0], gR: 1, shR: [6, 28], ...FIST_L, fL: [0, 0, 0.68, 0, -6, 0], fR: [0.04, 0, -0.52, 58, 24, 0] };
// ---- blade (sword / greatsword in the right hand)
const CRES_W = { hips: [-0.04, -0.22, -0.08, 6, -46, 0], spine: [0, -18, 0], chest: [-2, -26, 0], head: [0, 40, 0], aR: [-110, 84, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-80, 70, 10, 40], shR: [4, -16], fL: [0.04, 0, 0.16, 0, 0, 0], fR: [0.1, 0, -0.28, 0, 54, 0] };
const CRES_H = { hips: [0.04, -0.28, 0.2, 8, 14, 0], spine: [4, 6, 0], chest: [4, 10, 4], head: [-4, -14, 0], aR: [-76, 36, 9, 11], hR: [33, 70, 0], gR: 1, aL: [30, 40, 10, 50], shR: [0, 14], fL: [0.04, 0, 0.44, 0, -10, 0], fR: [0.08, 0, -0.32, 30, 30, 0] };
const CRES_F = ov(CRES_H, { hips: [0.06, -0.32, 0.22, 10, 36, 0], spine: [6, 16, 0], chest: [6, 22, 6], head: [-6, -34, 0], aR: [-63, -15, 1, 20], hR: [-26, 70, 0], aL: [44, 46, 10, 60] });
const OX = { hips: [0, -0.2, -0.14, 2, 26, 0], spine: [0, 6, 0], chest: [0, 8, 0], head: [0, -18, 0], aR: [-100, -50, -12, 140], hR: [-85, -1, 0], gR: 1, shR: [8, 0], aL: [10, 30, 20, 60], gL: 0.6, fR: [0.04, 0, 0.14, 0, 0, 0], fL: [0.06, 0, -0.26, 0, 56, 0] };
const FLECHE = { hips: [0, -0.36, 0.38, 10, 40, 0], spine: [2, 8, 0], chest: [2, 12, 0], head: [-6, -28, 0], aR: [-100, 58, -8, 2], hR: [-9, 71, 0], gR: 1, shR: [2, 22], aL: [56, 44, 0, 6], gL: 0.4, fR: [0.04, 0, 0.72, -12, 0, 0], fL: [0.06, 0, -0.46, 0, 64, 0] };
const HANG = { hips: [0, -0.16, -0.06, 2, 10, 0], spine: [0, 4, 0], chest: [-2, 4, 0], head: [2, -8, 0], aR: [-140, -34, 54, 52], hR: [85, -4, 0], gR: 1, shR: [10, 10], aL: [-30, 20, 30, 80], gL: 0.6, fL: [0.04, 0, 0.14, 0, 0, 0], fR: [0.08, 0, -0.18, 0, 30, 0] };
const SKY_LOW = { hips: [0, -0.4, -0.04, 18, -30, 0], spine: [10, -12, 0], chest: [6, -14, 0], head: [-14, 26, 0], aR: [46, 22, 59, 0], hR: [86, 49, 0], gR: 1, aL: [-60, 40, 20, 60], fL: [0.06, 0, 0.2, 0, 0, 0], fR: [0.1, 0, -0.22, 20, 44, 0] };
const SKY_HIT = { hips: [0, 0.1, 0.14, -4, 10, 0], spine: [-6, 4, 0], chest: [-8, 6, 0], head: [-4, -8, 0], aR: [-116, 8, -5, 20], hR: [-15, 65, 0], gR: 1, shR: [10, 10], aL: [30, 40, 0, 30], kL: [-10, 0, 6, 20, 40], kR: [10, 0, 6, 30, 40] };
const SKY_TOP = { hips: [0, 0.36, 0.2, -12, 24, 0], spine: [-12, 8, 0], chest: [-10, 10, 0], head: [6, -16, 0], stab: 0.4, aR: [-168, -6, -2, 25], hR: [-5, 64, 0], gR: 1, shR: [16, 0], aL: [40, 50, 0, 30], kL: [-50, 0, 8, 90, 30], kR: [14, 0, 8, 60, 40] };
const HEAD_UP = ov(GS_WIND, { hips: [0, 0.4, 0, -22, 0, 0], spine: [-20, 0, 0], chest: [-16, 0, 0], head: [16, 0, 0], stab: 0.3, shL: [18, 0], shR: [18, 0], kL: [14, 0, 8, 96, 30], kR: [4, 0, 8, 110, 30] });
const HEAD_DOWN = ov(GS_HIT, { hips: [0, -0.48, 0.2, 26, 0, 0], spine: [26, 0, 0], chest: [18, 0, 0], head: [-26, 0, 0], aR: [-50, -21, -13, 20], aL: [-30, -28, 0, 36], ...KNEEL });
// ---- guard (shield on the left arm)
const SHIELD_UP = { aL: [-66, 4, 72, 98], hL: [0, 0, 0], gL: 1, shL: [6, 10] };
const BASH_W = { hips: [0, -0.18, -0.1, 6, 24, 0], spine: [2, 8, 0], chest: [0, 10, 0], head: [0, -18, 0], aL: [14, 24, 10, 104], hL: [0, 0, 0], gL: 1, shL: [0, -12], aR: [20, 26, 10, 50], fL: [0.02, 0, 0.1, 0, 0, 0], fR: [0.08, 0, -0.18, 0, 30, 0] };
const BASH_H = { hips: [0, -0.22, 0.3, 14, -30, 0], spine: [6, -10, 0], chest: [4, -14, 0], head: [-8, 24, 0], aL: [-102, 50, 20, 22], hL: [0, 0, 0], gL: 1, shL: [6, 24], aR: [40, 30, 10, 40], fL: [0.02, 0, 0.56, 0, 0, 0], fR: [0.06, 0, -0.3, 42, 30, 0] };
const MIRROR = { hips: [0, -0.24, -0.06, 8, 10, 0], spine: [8, 4, 0], head: [2, -10, 0], aL: [-36, 22, 16, 100], hL: [0, 0, 0], gL: 1, shL: [8, 14], aR: [20, 30, 10, 70], fL: [0.04, 0, 0.2, 0, 0, 0], fR: [0.1, 0, -0.22, 0, 40, 0] };
const MIRROR_OUT = { hips: [0, -0.2, 0.22, 10, -26, 0], spine: [4, -10, 0], chest: [0, -14, 0], head: [-4, 22, 0], aL: [-116, 78, 0, 8], hL: [0, 0, 0], gL: 1, shL: [8, 10], aR: [10, 30, 10, 60], fL: [0.04, 0, 0.5, 0, 0, 0], fR: [0.08, 0, -0.3, 40, 30, 0] };
const BULWARK = { hips: [0, -0.2, 0.1, 30, 6, 0], spine: [10, 2, 0], chest: [4, 0, 0], neck: [-10, 0, 0], head: [-16, -6, 0], aL: [-58, 16, 10, 92], hL: [0, 0, 0], gL: 1, shL: [10, 18], aR: [40, 26, 10, 70] };
const RAMPART = { hips: [0, -0.3, 0, 8, 16, 0], spine: [8, 4, 0], head: [-4, -12, 0], aL: [-34, 20, 22, 98], hL: [0, 0, 0], gL: 1, shL: [4, 16], aR: [-20, 30, 10, 90], fL: [0.14, 0, 0.2, 0, -6, 0], fR: [0.2, 0, -0.22, 0, 40, 0] };
// ---- arcana (staff in the right hand; with a tome the right hand casts and the book stays in the left, see hands())
const DART_W = { hips: [0, -0.08, -0.04, 2, 28, 0], spine: [0, 10, 0], chest: [0, 14, 0], head: [0, -24, 0], aR: [-9, -38, 28, 72], hR: [37, 18, 0], aL: [10, 24, 10, 40], fL: [0.02, 0, 0.04, 0, 0, 0], fR: [0.04, 0, -0.06, 0, 16, 0] };
const DART_H = { hips: [0, -0.1, 0.12, 6, -16, 0], spine: [2, -6, 0], chest: [0, -10, 0], head: [-4, 14, 0], aR: [-98, -28, 10, 6], hR: [0, 70, 0], shR: [2, 14], aL: [30, 36, 0, 30], fL: [0.02, 0, -0.12, 14, 0, 0], fR: [0.04, 0, 0.3, 0, 0, 0] };
const SPEAR_W = { hips: [0, -0.16, -0.14, -4, -30, 0], spine: [-4, -8, 0], chest: [-4, -12, 0], head: [0, 22, 0], aR: [-113, 105, 15, 142], hR: [33, 46, 0], shR: [8, -14], aL: [-92, 50, 10, 8], hL: [0, 0, 40], gL: 0.2, fL: [0.02, 0, 0.2, 0, 0, 0], fR: [0.08, 0, -0.3, 0, 50, 0] };
const SPEAR_H = { hips: [0, -0.22, 0.3, 14, 30, 0], spine: [8, 8, 0], chest: [4, 12, 0], head: [-10, -22, 0], aR: [-112, 46, 0, 3], hR: [0, 76, 0], shR: [4, 22], aL: [40, 34, 10, 40], gL: 0.6, fL: [0.02, 0, 0.6, 0, -4, 0], fR: [0.06, 0, -0.36, 44, 28, 0] };
const BEAM = { hips: [0, -0.24, 0.04, 8, 16, 0], spine: [4, 4, 0], chest: [2, 6, 0], head: [-6, -12, 0], aR: [-64, 10, 4, 50], hR: [-85, 71, 0], shR: [2, 14], aL: [-76, -34, 50, 46], hL: [0, 0, 20], gL: 0.7, fL: [0.1, 0, 0.34, 0, -6, 0], fR: [0.14, 0, -0.34, 10, 44, 0] };
const BLOOM_G = { hips: [0, -0.32, -0.04, 14, 0, 0], spine: [12, 0, 0], chest: [8, 0, 0], head: [4, 0, 0], aR: [-5, -13, 11, 76], hR: [19, 10, 0], aL: [-10, -16, 20, 80], hL: [-40, 0, 0], gL: 0.3, shL: [0, 14], shR: [0, 14], fL: [0.1, 0, 0.06, 0, 8, 0], fR: [0.1, 0, -0.06, 0, 14, 0] };
const BLOOM_U = { hips: [0, 0.05, 0.04, -8, 0, 0], spine: [-10, 0, 0], chest: [-12, 0, 0], head: [-16, 0, 0], aR: [-157, 23, 7, 2], hR: [21, 68, 0], aL: [-157, 30, 7, 4], hL: [0, 0, 40], gL: 0, shL: [14, 0], shR: [14, 0], fL: [0.12, 0.05, 0.06, 30, 8, 0], fR: [0.12, 0.05, -0.06, 30, 14, 0] };
const WINT_HUG = { hips: [0, -0.22, 0, 10, 0, 0], spine: [12, 0, 0], chest: [10, 0, 0], head: [12, 0, 0], aR: [-55, -50, 30, 92], hR: [35, 56, 0], aL: [-60, -44, 40, 110], gL: 1, shL: [4, 18], shR: [4, 18], fL: [0.06, 0, 0, 0, 6, 0], fR: [0.06, 0, 0, 0, 10, 0] };
const WINT_OUT = { hips: [0, -0.32, 0, -2, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-2, 0, 0], aR: [-9, 43, -34, 54], hR: [-41, -21, 0], aL: [-6, 58, -30, 8], hL: [0, 0, 40], gL: 0, shL: [-2, -12], shR: [-2, -12], ...HORSE(0.24) };
const VERD_UP = { hips: [0, 0.02, -0.06, -8, -14, 0], spine: [-8, -6, 0], chest: [-8, -8, 0], head: [-4, 12, 0], aR: [-172, 0, 0, 1], hR: [0, 72, 0], shR: [16, 0], aL: [-84, 30, 30, 6], hL: [0, 0, 0], gL: 0.7, fL: [0.04, 0, 0.12, 0, 0, 0], fR: [0.08, 0, -0.16, 0, 30, 0] };
const VERD_DN = { hips: [0, -0.26, 0.2, 18, 14, 0], spine: [16, 6, 0], chest: [12, 10, 0], head: [-18, -12, 0], aR: [-100, 30, 10, 4], hR: [0, 66, 0], shR: [4, 20], aL: [44, 30, 10, 30], fL: [0.04, 0, 0.46, 0, -6, 0], fR: [0.06, 0, -0.28, 36, 26, 0] };
// ---- faith
const HEART_L = { aL: [-44, -8, 84, 128], hL: [0, 0, 0], gL: 0.4 };
const PRAY = { hips: [0, -0.08, 0, 4, 0, 0], spine: [6, 0, 0], chest: [4, 0, 0], head: [16, 0, 0], aR: [-44, -8, 84, 128], hR: [0, 0, 0], aL: [-44, -8, 84, 128], hL: [0, 0, 0], gL: 0.5 };
const PRAY_OPEN = { hips: [0, 0, 0, -4, 0, 0], spine: [-6, 0, 0], chest: [-10, 0, 0], head: [-16, 0, 0], aR: [-30, 44, -10, 50], hR: [-18, 0, 0], aL: [-40, 50, -40, 30], hL: [-60, 0, -10], gL: 0, shL: [-2, -10], shR: [-2, -10] };
const SUN_W = { hips: [0, -0.08, -0.12, -10, -26, 0], spine: [-8, -10, 0], chest: [-8, -14, 0], head: [-2, 22, 0], aR: [-150, 70, 0, 70], hR: [0, 40, 0], shR: [14, -10], aL: [-120, 50, 10, 8], hL: [0, 0, 20], gL: 0.3, fL: [0.02, 0, 0.16, 0, 0, 0], fR: [0.08, 0, -0.26, 0, 44, 0] };
const SUN_H = { hips: [0, -0.18, 0.22, 14, 24, 0], spine: [12, 8, 0], chest: [8, 12, 0], head: [-14, -20, 0], aR: [-124, 40, 10, 4], hR: [0, 60, 20], shR: [4, 20], aL: [36, 30, 10, 50], fL: [0.02, 0, 0.44, 0, -4, 0], fR: [0.06, 0, -0.26, 36, 26, 0] };
const PURGE_C = { hips: [0, -0.38, 0, 16, 0, 0], spine: [12, 0, 0], chest: [8, 0, 0], head: [10, 0, 0], aR: [-46, -34, 50, 70], aL: [-46, -34, 50, 70], gL: 1, fL: [0.06, 0, 0.02, 0, 6, 0], fR: [0.06, 0, -0.02, 0, 10, 0] };
const PURGE_Y = { hips: [0, 0.14, 0, -8, 0, 0], spine: [-12, 0, 0], chest: [-14, 0, 0], head: [-20, 0, 0], aR: [-10, 140, 0, 6], hR: [0, 40, 0], aL: [-10, 140, 0, 6], hL: [0, 0, 30], gL: 0, shL: [14, -6], shR: [14, -6], fL: [0.06, 0.12, 0, 44, 6, 0], fR: [0.06, 0.12, 0, 44, 6, 0] };
const CONS_K = { hips: [0, -0.46, 0.04, 10, 0, 0], spine: [8, 0, 0], chest: [6, 0, 0], head: [22, 0, 0], aR: [24, 105, 73, 88], hR: [86, 7, 0], aL: [-50, -30, 60, 100], gL: 0.8, ...KNEEL };
const CONS_U = { hips: [0, 0, 0, -4, 0, 0], spine: [-6, 0, 0], chest: [-8, 0, 0], head: [-16, 0, 0], aR: [-172, 0, 0, 1], hR: [0, 72, 0], shR: [16, 0], ...HEART_L };
const HALLOW_R = { hips: [0, 0.03, -0.04, -6, 0, 0], spine: [-8, 0, 0], chest: [-8, 0, 0], head: [-10, 0, 0], aR: [-136, -18, 0, 35], hR: [-48, 70, 0], aL: [-120, -24, 20, 60], hL: [0, 0, 0], gL: 1, shL: [12, 0], shR: [12, 0] };
const HALLOW_P = { hips: [0, -0.44, 0.06, 12, 0, 0], spine: [10, 0, 0], chest: [6, 0, 0], head: [14, 0, 0], aR: [-46, -25, 9, 92], hR: [16, 45, 0], aL: [-40, -30, 30, 80], hL: [0, 0, 0], gL: 1, ...KNEEL };
const DAWN = { hips: [0, -0.22, 0.06, 8, 0, 0], spine: [4, 0, 0], chest: [2, 0, 0], head: [-6, 0, 0], aR: [-100, -4, 40, 8], hR: [0, 30, 60], aL: [-100, -4, 40, 8], hL: [0, 0, 60], gL: 0, shL: [2, 18], shR: [2, 18], fL: [0.16, 0, 0.16, 0, 4, 0], fR: [0.18, 0, -0.22, 0, 34, 0] };
// ---- shadow (dagger in the left hand, sword in the right)
const GUT_W = { hips: [0, -0.34, -0.06, 16, 26, 0], spine: [8, 8, 0], chest: [4, 10, 0], head: [-8, -20, 0], aL: [51, 1, -18, 77], hL: [8, 12, 0], gL: 1, aR: [-50, -20, 50, 90], fL: [0.02, 0, 0.14, 0, 0, 0], fR: [0.08, 0, -0.2, 20, 30, 0] };
const GUT_H = { hips: [0, -0.32, 0.3, 18, -24, 0], spine: [8, -8, 0], chest: [4, -10, 0], head: [-12, 18, 0], aL: [-70, 30, 1, 47], hL: [-8, 60, 0], gL: 1, shL: [0, 20], aR: [50, 34, 10, 40], fL: [0.02, 0, 0.56, 0, 0, 0], fR: [0.06, 0, -0.34, 46, 30, 0] };
const KNIFE_W = { hips: [0, -0.26, -0.04, 10, -30, 0], spine: [4, -12, 0], chest: [2, -16, 0], head: [-4, 26, 0], aL: [-112, -51, 39, 92], hL: [42, 62, 0], gL: 1, aR: [10, 30, 10, 50], fL: [0.04, 0, 0.14, 0, 0, 0], fR: [0.08, 0, -0.2, 10, 40, 0] };
const KNIFE_H = { hips: [0, -0.3, 0.14, 12, 4, 0], spine: [6, 2, 0], chest: [4, 4, 0], head: [-8, -4, 0], aL: [-100, -8, 10, 3], hL: [0, 0, -10], gL: 0, shL: [2, 16], aR: [40, 40, 0, 30], fL: [0.04, 0, 0.4, 0, -4, 0], fR: [0.08, 0, -0.3, 30, 30, 0] };
const KNIFE_F = ov(KNIFE_H, { hips: [0, -0.3, 0.16, 12, 20, 0], spine: [6, 8, 0], chest: [4, 12, 0], head: [-8, -18, 0], aL: [-80, 56, 0, 6] });
const VEIL = { hips: [0, -0.34, -0.04, 16, -40, 0], spine: [12, -12, 0], chest: [6, -12, 0], head: [8, 30, 0], aL: [-96, -10, 84, 118], gL: 0.6, shL: [8, 14], aR: [20, 30, 10, 60], fL: [0.04, 0, 0.1, 0, 0, 0], fR: [0.08, 0, -0.2, 20, 50, 0] };
const DUST_W = { hips: [0, -0.22, -0.04, 10, -24, 0], chest: [4, -10, 0], head: [0, 16, 0], aL: [-14, -24, 70, 84], gL: 1, aR: [-10, 30, 10, 60], fL: [0.04, 0, 0.1, 0, 0, 0], fR: [0.08, 0, -0.14, 0, 30, 0] };
const DUST_H = { hips: [0, -0.16, 0.16, 2, 20, 0], spine: [-2, 8, 0], chest: [-4, 10, 0], head: [0, -64, 0], aL: [-112, -34, 0, 10], hL: [-60, 0, -30], gL: 0, shL: [10, 10], aR: [30, 40, 0, 40], fL: [0.02, 0, 0.34, 0, 0, 0], fR: [0.06, 0, -0.2, 30, 26, 0] };
const CRIP_W = { hips: [0, -0.46, 0.02, 24, -34, 0], spine: [14, -12, 0], chest: [8, -14, 0], head: [-20, 30, 0], aL: [-28, -36, 12, 34], hL: [19, 66, 0], gL: 1, aR: [30, 40, 0, 40], fL: [0.1, 0, 0.3, 0, 0, 0], fR: [0.1, 0, -0.3, 50, 30, 0] };
const CRIP_H = { hips: [0, -0.5, 0.12, 26, 30, 0], spine: [14, 12, 0], chest: [8, 16, 0], head: [-22, -24, 0], aL: [-40, 43, -23, 23], hL: [-58, 57, 0], gL: 1, aR: [-30, -20, 40, 80], fL: [0.1, 0, 0.4, 0, 0, 0], fR: [0.1, 0, -0.36, 54, 30, 0] };
const UMB_RUN = { hips: [0, -0.24, 0.06, 40, 0, 0], spine: [10, 0, 0], neck: [-14, 0, 0], head: [-24, 0, 0], stab: 0, aL: [74, 18, 0, 6], aR: [74, 18, 0, 6], gL: 1, gR: 1 };
const UMB_X = { hips: [0, -0.36, 0.14, 34, 0, 0], spine: [10, 0, 0], head: [-30, 0, 0], aR: [-98, -41, 26, 86], hR: [85, 42, 0], aL: [-98, -41, 26, 86], hL: [85, 42, 0], gL: 1, gR: 1, fL: [0.04, 0, 0.46, 0, 0, 0], fR: [0.08, 0, -0.46, 56, 20, 0] };
const UMB_OUT = { hips: [0, -0.42, 0.2, 30, 0, 0], spine: [6, 0, 0], chest: [-4, 0, 0], head: [-24, 0, 0], aR: [-90, 74, -36, 30], hR: [85, 71, 0], aL: [-90, 74, -36, 30], hL: [85, 71, 0], gL: 1, gR: 1, shL: [0, -10], shR: [0, -10], fL: [0.06, 0, 0.54, 0, 0, 0], fR: [0.08, 0, -0.52, 60, 20, 0] };
const NIGHT_UP = { hips: [0, 0.42, 0.06, -14, 0, 0], spine: [-14, 0, 0], chest: [-12, 0, 0], head: [10, 0, 0], stab: 0.3, aR: [-149, 29, 18, 45], hR: [-70, 70, 0], aL: [-149, 29, 18, 45], hL: [-70, 70, 0], gL: 1, gR: 1, shL: [14, 0], shR: [14, 0], kL: [-66, 0, 12, 112, 20], kR: [-24, 0, 12, 100, 30] };
const NIGHT_X = { hips: [0, -0.46, 0.2, 30, 0, 0], spine: [22, 0, 0], chest: [12, 0, 0], head: [-26, 0, 0], aR: [-110, -35, 6, 1], hR: [19, 72, 0], aL: [-110, -35, 6, 1], hL: [19, 72, 0], gL: 1, gR: 1, fL: [0.14, 0, 0.3, 0, 6, 0], fR: [0.14, 0, -0.26, 50, 24, 0] };
// ---- conjury (the left hand calls, the right keeps the weapon)
const WISP_A = { hips: [0, -0.04, 0, 2, 0, 0], chest: [2, 6, 0], head: [12, 12, 0], aL: [-40, 0, 40, 100], hL: [-80, 0, 0], gL: 0.2 };
const WISP_B = { hips: [0, 0.02, 0, -4, 0, 0], spine: [-4, 0, 0], chest: [-8, 4, 0], head: [-16, 12, 0], aL: [-136, 30, 0, 16], hL: [-60, 0, -20], gL: 0, shL: [12, 0] };
const RAISE_D = { hips: [0, -0.5, 0.1, 34, 0, 0], spine: [20, 0, 0], chest: [10, 0, 0], head: [-20, 0, 0], aL: [-74, 0, 10, 6], hL: [0, 0, 50], gL: 0, aR: [-64, 16, 0, 90], ...KNEEL };
const RAISE_U = { hips: [0, 0, -0.04, -6, 0, 0], spine: [-6, 0, 0], chest: [-10, 0, 0], head: [-8, 0, 0], aL: [-116, 20, 40, 76], hL: [-80, 0, 20], gL: 0.55, shL: [12, 0], aR: [10, 30, 10, 50] };
const MUST_D = { hips: [0, -0.34, 0, 14, 0, 0], spine: [12, 0, 0], chest: [6, 0, 0], head: [4, 0, 0], aL: [-20, 56, 0, 10], hL: [0, 0, 30], gL: 0, aR: [-20, 56, 0, 10], ...HORSE(0.2) };
const MUST_U = { hips: [0, 0.03, 0, -8, 0, 0], spine: [-10, 0, 0], chest: [-14, 0, 0], head: [-14, 0, 0], aL: [-120, 60, -30, 70], hL: [-70, 0, 20], gL: 0.5, aR: [-120, 60, -30, 70], hR: [0, 70, 0], shL: [14, 0], shR: [14, 0], ...HORSE(0.2) };
const TOTEM_U = { hips: [0, 0.03, -0.04, -8, 0, 0], spine: [-10, 0, 0], chest: [-8, 0, 0], head: [-6, 0, 0], aL: [-160, -4, 20, 40], aR: [-160, -4, 20, 40], gL: 1, shL: [14, 0], shR: [14, 0] };
const TOTEM_D = { hips: [0, -0.44, 0.12, 26, 0, 0], spine: [18, 0, 0], chest: [10, 0, 0], head: [-22, 0, 0], aL: [-74, -8, 20, 10], aR: [-74, -8, 20, 10], gL: 1, ...KNEEL };
const SIC = { hips: [0, -0.1, 0.1, 6, -24, 0], spine: [2, -6, 0], chest: [0, -10, 0], head: [-4, 18, 0], aL: [-98, 38, 20, 2], hL: [0, 0, 0], gL: 0.8, shL: [4, 20], fL: [0.02, 0, 0.3, 0, 0, 0], fR: [0.06, 0, -0.14, 20, 24, 0] };
const WOLF_H = { hips: [0, -0.06, -0.04, -6, 0, 0], spine: [-8, 0, 0], chest: [-14, 0, 0], head: [-30, 0, 0], aL: [20, 40, 0, 20], aR: [20, 40, 0, 20], gL: 0, shL: [0, -12], shR: [0, -12] };
const WOLF_GO = { hips: [0, -0.4, 0.24, 30, -24, 0], spine: [14, -8, 0], chest: [6, -10, 0], head: [-26, 18, 0], aL: [-120, 40, 0, 4], hL: [0, 0, -20], gL: 0, shL: [4, 20], aR: [-60, 24, 6, 80], fL: [0.02, 0, 0.56, 0, 0, 0], fR: [0.06, 0, -0.4, 56, 24, 0] };
const TIDE_D = { hips: [0, -0.2, -0.04, 14, 0, 0], spine: [10, 0, 0], head: [-4, 0, 0], aL: [40, 30, 0, 10], aR: [6, 30, 0, 44], gL: 0 };
const TIDE_U = { hips: [0, 0.02, 0.06, -8, 0, 0], spine: [-8, 0, 0], chest: [-12, 0, 0], head: [-12, 0, 0], aL: [-150, 34, 0, 10], hL: [0, 0, 30], gL: 0, aR: [-150, 34, 0, 10], shL: [12, 0], shR: [12, 0] };
// ---- battle / hunter / wanderer
const CRY_IN = { hips: [0, -0.28, 0, 12, -16, 0], spine: [10, -6, 0], chest: [6, -8, 0], head: [8, 12, 0], ...FIST_L, aR: [26, 22, 40, 134], gR: 1, fL: [0.1, 0, 0.06, 0, 6, 0], fR: [0.12, 0, -0.08, 0, 20, 0] };
const CRY = { hips: [0, -0.1, 0.06, -8, 10, 0], spine: [-12, 0, 0], chest: [-14, 6, 0], head: [-18, -6, 0], aR: [-172, 0, 0, 1], hR: [0, 72, 0], gR: 1, shR: [18, 0], aL: [10, 44, 20, 112], gL: 1, shL: [-2, -14], fL: [0.16, 0, 0.12, 0, 10, 0], fR: [0.16, 0, -0.12, 0, 30, 0] };
const TRAP_K = { hips: [0, -0.5, 0.08, 30, 0, 0], spine: [22, 0, 0], chest: [12, 0, 0], head: [-14, 0, 0], aL: [-76, 0, 20, 16], hL: [0, 0, 30], gL: 0.2, aR: [-76, 0, 20, 16], ...KNEEL };
const PITCH_W = { hips: [0, -0.24, -0.06, 14, 24, 0], spine: [8, 8, 0], chest: [4, 10, 0], head: [-8, -18, 0], aL: [56, 24, 0, 16], gL: 1, aR: [-30, 20, 30, 70], fL: [0.04, 0, 0.1, 0, 0, 0], fR: [0.08, 0, -0.16, 0, 30, 0] };
const PITCH_H = { hips: [0, -0.3, 0.2, 20, -24, 0], spine: [10, -8, 0], chest: [4, -10, 0], head: [-14, 18, 0], aL: [-90, 40, 0, 6], hL: [0, 0, -20], gL: 1, shL: [4, 18], aR: [30, 34, 0, 40], fL: [0.02, 0, 0.5, 0, 0, 0], fR: [0.06, 0, -0.3, 40, 30, 0] };
const SALT = { spine: [10, 0, 0], chest: [6, 0, 0], head: [-6, 30, 0], stab: 0, aL: [-10, 62, 0, 6], hL: [0, 0, -20], gL: 0.5, aR: [-30, 20, 40, 100] };
const MARK_P = { hips: [0, -0.1, 0.1, 6, -24, 0], spine: [2, -6, 0], chest: [0, -10, 0], head: [-4, 18, 0], aL: [-98, 38, 30, 4], hL: [0, 0, 60], gL: 0, shL: [4, 20], fL: [0.02, 0, 0.26, 0, 0, 0], fR: [0.06, 0, -0.14, 20, 24, 0] };
const BAND = { hips: [0, -0.48, 0, 12, 0, 0], spine: [10, 0, 0], chest: [8, 0, 0], head: [20, 10, 0], aL: [-50, 0, 70, 90], hL: [-40, 0, 0], gL: 0.6, aR: [-56, -4, 60, 100], ...KNEEL };
const RUSH_C = { hips: [0, -0.3, -0.1, 14, 20, 0], spine: [8, 6, 0], head: [-6, -14, 0], aL: [-30, 10, 60, 130], gL: 1, aR: [20, 26, 10, 60], fL: [0.04, 0, 0.1, 0, 0, 0], fR: [0.08, 0, -0.2, 20, 30, 0] };
const RUSH = { hips: [0, -0.2, 0.2, 34, -40, -8], spine: [10, -12, 0], chest: [6, -14, 0], neck: [-10, 10, 0], head: [-16, 30, 0], stab: 0.2, aL: [-20, 10, 70, 132], gL: 1, shL: [14, 20], aR: [40, 30, 10, 60] };
const THROW_W = { hips: [0, -0.12, -0.1, -6, 26, 0], spine: [-4, 8, 0], chest: [-4, 10, 0], head: [0, -20, 0], aL: [-120, 96, 0, 104], gL: 1, shL: [8, -14], aR: [-40, 40, 20, 50], fR: [0.04, 0, 0.14, 0, 0, 0], fL: [0.06, 0, -0.22, 0, 40, 0] };
const THROW_H = { hips: [0, -0.2, 0.2, 16, -26, 0], spine: [10, -8, 0], chest: [6, -12, 0], head: [-12, 20, 0], aL: [-116, 40, 10, 4], hL: [0, 0, -30], gL: 0, shL: [4, 20], aR: [30, 30, 10, 40], fR: [0.04, 0, 0.42, 0, 0, 0], fL: [0.06, 0, -0.3, 40, 24, 0] };

const SKILL_ACTIONS = {
  // martial
  ma_twin_jab: { dur: 0.52, ev: 0.3, evs: [0.3, 0.62], lower: 'full', keys: [
    [0.13, { hips: [0, -0.16, -0.04, 6, 16, 0], chest: [0, 10, 0], head: [0, -10, 0], aL: [-24, 18, 44, 132], hL: [0, 0, 0], gL: 1, ...FIST_R, fL: [0.02, 0, 0.1, 0, 0, 0], fR: [0.06, 0, -0.16, 10, 30, 0] }, 'out'],
    [0.29, { hips: [0, -0.14, 0.14, 8, -24, 0], spine: [4, -8, 0], chest: [2, -12, 0], head: [-4, 20, 0], aL: [-100, 44, 20, 3], hL: [0, 0, 0], gL: 1, shL: [4, 20], ...FIST_R, fL: [0, 0, 0.36, 0, 0, 0], fR: [0.05, 0, -0.14, 26, 30, 0] }, 'in'],
    [0.38, { hips: [0, -0.14, 0.15, 8, -26, 0], spine: [4, -8, 0], chest: [2, -12, 0], head: [-4, 20, 0], aL: [-100, 44, 20, 3], hL: [0, 0, 0], gL: 1, shL: [4, 20], ...FIST_R, fL: [0, 0, 0.36, 0, 0, 0], fR: [0.05, 0, -0.14, 26, 30, 0] }, 'lin'],
    [0.5, { hips: [0, -0.26, 0.12, 12, 0, 0], spine: [8, 0, 0], chest: [4, 0, 0], head: [-10, 0, 0], ...FIST_L, ...FIST_R, shL: [0, -10], shR: [0, -10], fL: [0, 0, 0.36, 0, 0, 0], fR: [0.05, 0, -0.14, 26, 30, 0] }, 'out'],
    [0.64, TWIN, 'in3'], [0.82, ov(TWIN, { hips: [0, -0.24, 0.36, 20, 0, 0] }), 'out'], [1, {}, 'io']] },
  ma_thunder_palm: { dur: 0.8, ev: 0.52, lower: 'full', keys: [
    [0.2, { hips: [0, -0.16, -0.02, 0, 0, 0], chest: [-4, 0, 0], aL: [-130, 34, 20, 44], hL: [0, 0, 40], gL: 0, aR: [-24, 36, 10, 64], hR: [0, 0, 30], gR: 0, ...HORSE(0.16) }, 'io'],
    [0.4, TP_COIL, 'io'], [0.46, ov(TP_COIL, { hips: [0, -0.34, -0.12, 6, -38, 0] }), 'lin'], [0.54, TP_HIT, 'in3'], [0.8, ov(TP_HIT, { hips: [0, -0.31, 0.34, 11, 33, 0] }), 'out'], [1, {}, 'io']],
    fn: shake(0.5, 0.82, 46, 1.6, [AR, AR + 1, CH + 1]) },
  ma_sway: { dur: 0.5, ev: 0.16, lower: 'full', keys: [[0.2, SWAY, 'snap'], [0.6, ov(SWAY, { hips: [0.12, -0.24, -0.34, -34, 30, -16] }), 'out'], [1, {}, 'io']] },
  ma_sway_counter: { dur: 0.42, ev: 0.4, lower: 'full', keys: [
    [0.2, { hips: [0.02, -0.14, -0.06, -6, 10, 0], aL: [-30, 30, 20, 100], gL: 1, aR: [-50, 24, 25, 120], gR: 1, kL: [-80, 0, 4, 116, 30], fR: [0.06, 0, -0.1, 0, 30, 0] }, 'out'],
    [0.4, SNAP_KICK, 'in'], [0.56, SNAP_KICK, 'lin'], [0.74, { hips: [0, -0.1, 0.04, 0, 10, 0], aL: [-40, 24, 25, 110], gL: 1, kL: [-60, 0, 4, 100, 20], fR: [0.06, 0, -0.1, 0, 30, 0] }, 'out'], [1, {}, 'io']] },
  ma_furnace: { dur: 1.1, ev: 0.62, lower: 'full', keys: [
    [0.3, { hips: [0, 0.02, 0, -4, 0, 0], spine: [-6, 0, 0], chest: [-8, 0, 0], head: [-12, 0, 0], aL: [-10, 136, 0, 16], aR: [-10, 136, 0, 16], hL: [0, 0, 20], hR: [0, 0, 20], gL: 0, shL: [10, 0], shR: [10, 0], ...HORSE(0.12) }, 'io'],
    [0.48, { hips: [0, -0.12, 0, 2, 0, 0], head: [6, 0, 0], aL: [-96, 0, 70, 96], aR: [-96, 0, 70, 96], hL: [0, 0, 30], hR: [0, 0, 30], gL: 0.2, ...HORSE(0.2) }, 'io'],
    [0.63, FURN, 'in3'], [0.88, ov(FURN, { hips: [0, -0.36, 0, 2, 0, 0], chest: [-14, 0, 0] }), 'lin'], [1, {}, 'io']],
    fn: shake(0.6, 0.9, 40, 1.8, [AL, AR, AL + 3, AR + 3, CH]) },
  ma_rising_heel: { dur: 0.72, ev: 0.5, lower: 'full', wrap: H + 4, keys: [
    [0.2, { hips: [0, -0.24, 0, 8, 34, 0], spine: [4, 14, 0], chest: [2, 18, 0], head: [0, -30, 0], aL: [-56, 20, 25, 112], aR: [-44, 26, 25, 122], gL: 1, gR: 1 }, 'out'],
    [0.38, { hips: [0, -0.1, 0, 10, -160, 0], spine: [0, -16, 0], chest: [0, -22, 0], head: [0, -50, 0], stab: 0, aL: [-36, 44, 20, 96], aR: [-14, 50, 0, 70], kL: [-10, 0, 6, 22, 0], kR: [-64, 0, 14, 112, 20] }, 'in'],
    [0.5, { hips: [0, 0.18, 0, 0, -282, -32], spine: [0, -8, -8], chest: [0, -10, -6], head: [0, -40, 10], stab: 0, aL: [-20, 76, 0, 40], aR: [16, 56, 0, 30], kL: [0, 0, 32, 8, 30], kR: [-6, 0, 110, 4, 30] }, 'lin'],
    [0.62, { hips: [0, 0.08, 0, 0, -350, -14], spine: [0, -8, -4], chest: [0, -10, 0], head: [0, 10, 0], stab: 0, aL: [-30, 60, 0, 50], aR: [0, 50, 0, 40], kL: [0, 0, 16, 12, 20], kR: [-20, 0, 56, 30, 20] }, 'lin'],
    [0.82, { hips: [0, -0.22, 0, 8, -372, 0], stab: 0, spine: [2, -8, 0], aL: [-50, 24, 25, 110], aR: [-36, 26, 25, 120], gL: 1, gR: 1 }, 'out'], [1, { hips: [0, 0, 0, 0, -360, 0], stab: 0 }, 'io']] },
  ma_earthbreaker: { dur: 1.0, ev: 0.6, lower: 'full', keys: [
    [0.2, { hips: [0, -0.36, 0, 16, 0, 0], spine: [10, 0, 0], head: [-10, 0, 0], aL: [44, 24, 10, 40], aR: [44, 24, 10, 40], gL: 1, gR: 1, fL: [0.1, 0, 0.04, 0, 8, 0], fR: [0.1, 0, -0.04, 0, 14, 0] }, 'out'],
    [0.42, EB_UP, 'out'], [0.5, ov(EB_UP, { hips: [0, 0.52, 0.1, -18, 0, 0] }), 'lin'], [0.61, EB_SLAM, 'in3'], [0.82, ov(EB_SLAM, { hips: [0, -0.52, 0.2, 40, 0, 0] }), 'lin'], [1, {}, 'io']] },
  ma_meteor: { dur: 0.86, ev: 0.62, lower: 'full', keys: [
    [0.2, MT_COIL, 'out'], [0.3, ov(MT_COIL, { hips: [0, -0.38, -0.16, 14, -42, 0] }), 'lin'], [0.48, MT_AIR, 'out'], [0.63, MT_HIT, 'in3'], [0.82, ov(MT_HIT, { hips: [0, -0.34, 0.44, 36, 34, 0] }), 'out'], [1, {}, 'io']],
    fn: shake(0.16, 0.34, 44, 1.6, [AR, AR + 3]) },
  // blade
  bl_crescent: { dur: 0.64, ev: 0.48, lower: 'full', keys: [[0.3, CRES_W, 'out'], [0.38, ov(CRES_W, { hips: [-0.04, -0.24, -0.1, 6, -50, 0] }), 'lin'], [0.5, CRES_H, 'in3'], [0.66, CRES_F, 'out3'], [0.8, CRES_F, 'lin'], [1, {}, 'io']] },
  bl_lunge: { dur: 0.7, ev: 0.5, lower: 'full', keys: [[0.28, OX, 'out'], [0.4, ov(OX, { hips: [0, -0.24, -0.18, 2, 28, 0] }), 'lin'], [0.52, FLECHE, 'in3'], [0.78, ov(FLECHE, { hips: [0, -0.38, 0.42, 12, 42, 0] }), 'out'], [1, {}, 'io']] },
  bl_parry: { dur: 0.5, ev: 0.16, lower: 'full', keys: [[0.2, HANG, 'snap'], [0.62, ov(HANG, { hips: [0, -0.18, -0.08, 2, 12, 0] }), 'lin'], [1, {}, 'io']] },
  bl_riposte: { dur: 0.45, ev: 0.44, lower: 'full', keys: [
    [0.22, ov(OVER_WIND, { hips: [0, -0.1, -0.04, -4, -14, 0] }), 'out'],
    [0.46, { hips: [0, -0.24, 0.24, 14, 16, 0], spine: [12, 6, 0], chest: [10, 8, 0], head: [-12, -14, 0], aR: [-90, 26, -4, 4], hR: [-15, 71, 0], gR: 1, aL: [30, 34, 10, 50], fR: [0.04, 0, 0.44, 0, 4, 0], fL: [0.04, 0, -0.2, 34, 10, 0] }, 'in3'],
    [0.72, { hips: [0, -0.28, 0.26, 16, 30, 0], spine: [14, 12, 0], chest: [10, 14, 0], head: [-12, -24, 0], aR: [-60, -14, 10, 10], hR: [-15, 71, 0], gR: 1, aL: [36, 36, 10, 50], fR: [0.04, 0, 0.44, 0, 4, 0], fL: [0.04, 0, -0.2, 34, 10, 0] }, 'out'], [1, {}, 'io']] },
  bl_whirl: { dur: 0.95, ev: 0.36, evs: [0.36, 0.62], lower: 'full', wrap: H + 4, keys: [
    [0.15, { hips: [0, -0.3, 0, 8, 60, 0], spine: [6, 20, 0], chest: [4, 26, 0], head: [0, -60, 0], stab: 0, aR: [-60, -38, 60, 96], hR: [20, 20, 0], gR: 1, aL: [-30, 40, 10, 60] }, 'out'],
    [0.4, { hips: [0, -0.32, 0, 10, -200, 0], spine: [4, -14, 0], chest: [0, -18, 0], head: [0, -20, 0], stab: 0, aR: [-110, 58, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-10, 70, 0, 50], kL: [-44, 14, 16, 76, 4], kR: [-12, 14, 22, 64, 16] }, 'in'],
    [0.52, { hips: [0, -0.1, 0, 2, -380, 0], spine: [0, -14, 0], chest: [0, -18, 0], head: [0, 0, 0], stab: 0, aR: [-110, 84, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-10, 80, 0, 40], kL: [-20, 10, 12, 40, 10], kR: [-6, 10, 14, 30, 16] }, 'lin'],
    [0.66, { hips: [0, 0.24, 0, -4, -570, 0], spine: [-4, -14, 0], chest: [-4, -18, 0], head: [0, 10, 0], stab: 0, aR: [-110, 108, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-10, 100, 0, 30], kL: [-76, 10, 14, 104, 20], kR: [-30, 10, 10, 84, 20] }, 'lin'],
    [0.82, { hips: [0, -0.24, 0, 8, -734, 0], stab: 0, spine: [4, -14, 0], chest: [0, -16, 0], aR: [-40, 96, 0, 30], hR: [0, 30, 0], gR: 1 }, 'out'], [1, { hips: [0, 0, 0, 0, -720, 0], stab: 0 }, 'io']] },
  bl_skyward: { dur: 0.78, ev: 0.5, lower: 'full', keys: [
    [0.28, SKY_LOW, 'out'], [0.38, ov(SKY_LOW, { hips: [0, -0.44, -0.06, 20, -34, 0] }), 'lin'], [0.5, SKY_HIT, 'in3'], [0.62, SKY_TOP, 'out'], [0.7, SKY_TOP, 'lin'],
    [0.88, { hips: [0, -0.3, 0.2, 12, 20, 0], spine: [8, 6, 0], aR: [-60, 20, 0, 40], hR: [-15, 65, 0], gR: 1, aL: [10, 40, 0, 40], fL: [0.06, 0, 0.3, 0, 0, 0], fR: [0.08, 0, -0.1, 20, 20, 0] }, 'in'], [1, {}, 'io']] },
  bl_headsman: { dur: 1.1, ev: 0.58, lower: 'full', keys: [
    [0.26, ov(GS_WIND, { hips: [0, -0.22, -0.06, 2, 0, 0], spine: [-6, 0, 0], chest: [-8, 0, 0], head: [6, 0, 0], fL: [0.08, 0, 0.04, 0, 6, 0], fR: [0.08, 0, -0.06, 0, 12, 0] }), 'out'],
    [0.44, HEAD_UP, 'out'], [0.5, ov(HEAD_UP, { hips: [0, 0.42, 0.04, -26, 0, 0] }), 'lin'], [0.59, HEAD_DOWN, 'in3'], [0.84, ov(HEAD_DOWN, { hips: [0, -0.5, 0.2, 28, 0, 0] }), 'lin'], [1, {}, 'io']] },
  // guard
  gd_bash: { dur: 0.55, ev: 0.46, lower: 'full', keys: [[0.28, BASH_W, 'out'], [0.47, BASH_H, 'in3'], [0.74, ov(BASH_H, { hips: [0, -0.22, 0.32, 14, -34, 0] }), 'out'], [1, {}, 'io']] },
  gd_challenge: { dur: 0.95, ev: 0.52, lower: 'still', keys: [
    [0.2, { hips: [0, -0.1, 0, 4, 10, 0], aL: [-44, -8, 84, 128], gL: 1, aR: [10, 30, 10, 50], head: [6, 0, 0] }, 'out'],
    [0.3, { hips: [0, -0.06, 0, 0, 10, 0], aL: [-50, 20, 60, 110], gL: 1, chest: [-4, 0, 0] }, 'io'],
    [0.38, { hips: [0, -0.1, 0, 4, 10, 0], aL: [-44, -8, 84, 128], gL: 1, aR: [10, 30, 10, 50], head: [2, 0, 0] }, 'in'],
    [0.54, { hips: [0, -0.08, 0.08, -6, 22, 0], spine: [-6, 6, 0], chest: [-10, 8, 0], head: [-12, -16, 0], aR: [-78, 34, -10, 3], hR: [-40, 71, 0], gR: 1, shR: [6, 18], aL: [0, 50, 10, 60], gL: 1, shL: [0, -14], fL: [0.1, 0, -0.08, 0, 20, 0], fR: [0.1, 0, 0.2, 0, 0, 0] }, 'back'],
    [0.84, { hips: [0, -0.08, 0.08, -6, 22, 0], spine: [-6, 6, 0], chest: [-10, 8, 0], head: [-12, -16, 0], aR: [-78, 34, -10, 3], hR: [-40, 71, 0], gR: 1, aL: [0, 50, 10, 60], gL: 1, fL: [0.1, 0, -0.08, 0, 20, 0], fR: [0.1, 0, 0.2, 0, 0, 0] }, 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.5, 0.86, 36, 1.2, [AR, CH, HD]), hands()) },
  gd_mirror: { dur: 0.5, ev: 0.14, lower: 'full', keys: [[0.18, MIRROR, 'snap'], [0.62, ov(MIRROR, { hips: [0, -0.26, -0.08, 8, 12, 0] }), 'lin'], [1, {}, 'io']] },
  gd_mirror_riposte: { dur: 0.4, ev: 0.4, lower: 'full', keys: [[0.16, ov(MIRROR, { hips: [0, -0.28, -0.1, 10, 24, 0], aL: [-10, 22, 20, 110] }), 'out'], [0.42, MIRROR_OUT, 'in3'], [0.72, MIRROR_OUT, 'lin'], [1, {}, 'io']] },
  gd_charge: { dur: 0.75, ev: 0.3, lower: 'full', keys: [
    [0.2, { hips: [0, -0.24, -0.08, 12, 10, 0], spine: [8, 4, 0], head: [-6, -10, 0], aL: [-36, 22, 16, 100], hL: [0, 0, 0], gL: 1, shL: [8, 14], aR: [30, 26, 10, 60], fL: [0.04, 0, 0.14, 0, 0, 0], fR: [0.1, 0, -0.2, 20, 30, 0] }, 'out'],
    [0.32, BULWARK, 'in'], [0.78, BULWARK, 'lin'],
    [0.9, { hips: [0, -0.26, 0.18, 16, -20, 0], spine: [8, -6, 0], head: [-8, 14, 0], aL: [-104, 30, 10, 30], hL: [0, 0, 0], gL: 1, shL: [8, 22], aR: [20, 26, 10, 60], fL: [0.02, 0, 0.5, 0, 0, 0], fR: [0.08, 0, -0.34, 40, 30, 0] }, 'out'], [1, {}, 'io']],
    fn: runLegs(0.22, 0.86, 30) },
  gd_rampart: { dur: 0.7, ev: 0.5, lower: 'full', keys: [
    [0.3, { hips: [0.04, 0.02, 0, -4, 14, 0], spine: [-4, 0, 0], head: [0, -12, 0], aL: [-110, 10, 66, 84], hL: [0, 0, 0], gL: 1, shL: [12, 6], aR: [-10, 30, 10, 70], kR: [-70, 0, 12, 92, 10] }, 'out'],
    [0.5, RAMPART, 'in3'], [0.56, ov(RAMPART, { hips: [0, -0.34, 0, 10, 16, 0] }), 'out'], [0.84, RAMPART, 'io'], [1, {}, 'io']] },
  gd_aegis: { dur: 0.9, ev: 0.55, lower: 'still', keys: [
    [0.3, { hips: [0, -0.2, 0, 8, -10, 0], spine: [8, 0, 0], head: [6, 0, 0], aL: [-30, -20, 60, 84], gL: 1, aR: [0, 30, 10, 40] }, 'io'],
    [0.56, { hips: [0, 0.02, 0, -6, 0, 0], spine: [-6, 0, 0], chest: [-10, 0, 0], head: [-18, 0, 0], aL: [-172, 8, 0, 6], hL: [0, 0, 30], gL: 1, shL: [16, 0], aR: [6, 44, 0, 20], shR: [0, -10] }, 'back'],
    [0.82, { hips: [0, 0.02, 0, -6, 0, 0], spine: [-6, 0, 0], chest: [-10, 0, 0], head: [-18, 0, 0], aL: [-168, 8, 0, 8], hL: [0, 0, 30], gL: 1, shL: [16, 0], aR: [6, 44, 0, 20] }, 'lin'], [1, {}, 'io']] },
  // shot (bow in the left hand)
  sh_marked: { dur: 0.6, ev: 0.63, lower: 'still', keys: [[0.2, bowTilt(36, { aR: [-4, 100, 0, 110] }), 'out'], [0.5, BOW_AIM, 'io'], [0.6, BOW_AIM, 'lin'], [0.67, LOOSE, 'snap'], [0.86, LOOSE, 'lin'], [1, {}, 'io']] },
  sh_fan: { dur: 0.7, ev: 0.6, lower: 'full', keys: [
    [0.22, ov(NOCK, { hips: [0, -0.22, 0, 8, -20, 0] }), 'out'],
    [0.5, ov(BOW_AIM, { hips: [0, -0.28, 0.04, 12, -22, 0], aL: [-10, 74, 0, 6], aR: [-10, 84, 10, 150], fL: [0.05, 0, 0.26, 0, -4, 0], fR: [0.08, 0, -0.24, 20, 62, 0] }), 'io'],
    [0.58, ov(BOW_AIM, { hips: [0, -0.3, 0.04, 12, -20, 0], aL: [-10, 74, 0, 6], aR: [-10, 84, 10, 152], fL: [0.05, 0, 0.26, 0, -4, 0], fR: [0.08, 0, -0.24, 20, 62, 0] }), 'lin'],
    [0.65, ov(LOOSE, { hips: [0, -0.28, 0.02, 10, -44, 0], aL: [-10, 78, 0, 2], aR: [10, 112, 0, 70], fL: [0.05, 0, 0.26, 0, -4, 0], fR: [0.08, 0, -0.24, 20, 62, 0] }), 'snap'],
    [0.84, ov(LOOSE, { hips: [0, -0.28, 0.02, 10, -50, 0], aL: [-10, 78, 0, 2], aR: [10, 116, 0, 60], fL: [0.05, 0, 0.26, 0, -4, 0], fR: [0.08, 0, -0.24, 20, 62, 0] }), 'out'], [1, {}, 'io']] },
  sh_pin: { dur: 0.6, ev: 0.63, lower: 'still', keys: [[0.24, NOCK, 'out'], [0.52, bowTilt(-44, { hips: [0, -0.16, 0.08, 4, -32, -8] }), 'io'], [0.6, bowTilt(-46, { hips: [0, -0.17, 0.08, 4, -32, -8] }), 'lin'], [0.67, bowLoose(-44, { hips: [0, -0.16, 0.06, 4, -32, -8] }), 'snap'], [0.86, bowLoose(-44, { hips: [0, -0.16, 0.06, 4, -32, -8] }), 'lin'], [1, {}, 'io']] },
  sh_vault: { dur: 0.62, ev: 0.2, lower: 'full', wrap: H + 3, keys: [
    [0.16, { hips: [0, -0.36, -0.04, 12, 0, 0], spine: [8, 0, 0], head: [-6, 0, 0], stab: 0, aL: [36, 20, 10, 30], aR: [36, 20, 10, 30], fL: [0.06, 0, 0.02, 0, 6, 0], fR: [0.06, 0, -0.02, 0, 10, 0] }, 'out'],
    [0.32, { hips: [0, 0.3, -0.1, -56, 0, 0], spine: [-16, 0, 0], chest: [-12, 0, 0], head: [14, 0, 0], stab: 0, aL: [-170, 20, 0, 10], aR: [-170, 20, 0, 10], kL: [6, 0, 6, 10, 34], kR: [0, 0, 6, 16, 34] }, 'in'],
    [0.5, { hips: [0, 0.56, -0.08, -180, 0, 0], spine: [24, 0, 0], chest: [20, 0, 0], head: [16, 0, 0], stab: 0, aL: [-60, 14, 50, 110], aR: [-60, 14, 50, 110], kL: [-118, 0, 8, 134, 20], kR: [-110, 0, 8, 130, 20] }, 'lin'],
    [0.68, { hips: [0, 0.34, -0.04, -300, 0, 0], spine: [14, 0, 0], chest: [8, 0, 0], head: [0, 0, 0], stab: 0, aL: [-50, 30, 20, 60], aR: [-50, 30, 20, 60], kL: [-84, 0, 8, 70, 0], kR: [-96, 0, 8, 86, 0] }, 'lin'],
    [0.86, { hips: [0, -0.34, 0, -346, 0, 0], spine: [10, 0, 0], head: [-8, 0, 0], stab: 0, aL: [-40, 40, 10, 40], aR: [-40, 40, 10, 40] }, 'lin'], [1, { hips: [0, -0.06, 0, -360, 0, 0], stab: 0 }, 'out']] },
  sh_arrowfall: { dur: 0.9, ev: 0.63, lower: 'full', keys: [
    [0.2, ov(NOCK, { hips: [0, -0.14, 0, 4, -20, 0] }), 'out'],
    [0.5, bowTilt(52, { hips: [0, -0.16, -0.1, 0, -32, 8], fL: [0.03, 0, 0.26, -10, -4, 0], fR: [0.08, 0, -0.26, 0, 62, 0] }), 'io'],
    [0.6, bowTilt(56, { hips: [0, -0.18, -0.12, 0, -32, 9], fL: [0.03, 0, 0.26, -10, -4, 0], fR: [0.08, 0, -0.26, 0, 62, 0] }), 'lin'],
    [0.67, bowLoose(52, { hips: [0, -0.16, -0.12, 0, -32, 8], fL: [0.03, 0, 0.26, -10, -4, 0], fR: [0.08, 0, -0.26, 0, 62, 0] }), 'snap'],
    [0.88, bowLoose(50, { hips: [0, -0.14, -0.1, 0, -32, 8], fL: [0.03, 0, 0.26, -10, -4, 0], fR: [0.08, 0, -0.26, 0, 62, 0] }), 'lin'], [1, {}, 'io']],
    fn: shake(0.46, 0.64, 34, 1.2, [AR + 1, AL + 1]) },
  sh_lance: { dur: 0.95, ev: 0.7, lower: 'full', keys: [
    [0.16, ov(NOCK, { hips: [0, -0.2, 0, 4, -20, 0] }), 'out'],
    [0.4, ov(BOW_AIM, { hips: [0, -0.46, 0, 0, -32, 0], fL: [0.05, 0, 0.3, 0, -4, 0], fR: [0.1, 0, -0.26, 62, 50, 0] }), 'io'],
    [0.6, ov(POWER_AIM, { hips: [0, -0.46, -0.04, -4, -34, 0], fL: [0.05, 0, 0.3, 0, -4, 0], fR: [0.1, 0, -0.26, 62, 50, 0] }), 'out'],
    [0.69, ov(POWER_AIM, { hips: [0, -0.46, -0.05, -5, -34, 0], fL: [0.05, 0, 0.3, 0, -4, 0], fR: [0.1, 0, -0.26, 62, 50, 0] }), 'lin'],
    [0.75, ov(POWER_LOOSE, { hips: [0, -0.44, -0.1, -8, -36, 0], fL: [0.05, 0, 0.3, 0, -4, 0], fR: [0.1, 0, -0.26, 62, 50, 0] }), 'snap'],
    [0.9, ov(POWER_LOOSE, { hips: [0, -0.44, -0.1, -8, -36, 0], fL: [0.05, 0, 0.3, 0, -4, 0], fR: [0.1, 0, -0.26, 62, 50, 0] }), 'lin'], [1, {}, 'io']],
    fn: shake(0.44, 0.7, 34, 1.6, [AR + 1, AL + 1, AR]) },
  sh_comet: { dur: 1.0, ev: 0.63, lower: 'full', keys: [
    [0.18, ov(NOCK, { hips: [0, -0.36, 0, 10, -20, 0] }), 'out'],
    [0.44, bowTilt(-46, { hips: [0, 0.46, 0, -8, -32, -12], aR: [-4, 104, 0, 152], kL: [-56, 0, 10, 96, 20], kR: [8, 0, 10, 84, 30] }), 'out'],
    [0.6, bowTilt(-48, { hips: [0, 0.52, 0, -10, -32, -12], aR: [-4, 106, 0, 152], kL: [-60, 0, 10, 100, 20], kR: [12, 0, 10, 88, 30] }), 'lin'],
    [0.67, bowLoose(-46, { hips: [0, 0.5, -0.06, -16, -34, -12], kL: [-50, 0, 10, 80, 20], kR: [16, 0, 10, 70, 30] }), 'snap'],
    [0.76, bowLoose(-46, { hips: [0, 0.3, -0.08, -12, -34, -4], kL: [-30, 0, 10, 50, 20], kR: [6, 0, 10, 40, 30] }), 'in'],
    [0.88, { hips: [0, -0.34, -0.04, 12, -24, 0], spine: [8, -10, 0], head: [-6, 16, 0], aL: [-60, 60, 0, 20], gL: 1, aR: [0, 60, 0, 60], fL: [0.06, 0, 0.14, 0, 0, 0], fR: [0.08, 0, -0.18, 20, 40, 0] }, 'lin'], [1, {}, 'io']],
    fn: shake(0.4, 0.64, 34, 1.4, [AR + 1, AL + 1]) },
  // arcana
  ar_dart: { dur: 0.45, ev: 0.46, lower: 'still', keys: [[0.28, DART_W, 'out'], [0.47, DART_H, 'in3'], [0.72, ov(DART_H, { aR: [-92, -10, 10, 10] }), 'out'], [1, {}, 'io']], fn: hands(50, BOOK) },
  ar_lance: { dur: 0.72, ev: 0.52, lower: 'full', keys: [[0.3, SPEAR_W, 'out'], [0.4, ov(SPEAR_W, { hips: [0, -0.18, -0.16, -6, -32, 0] }), 'lin'], [0.53, SPEAR_H, 'in3'], [0.78, ov(SPEAR_H, { hips: [0, -0.24, 0.32, 16, 32, 0] }), 'out'], [1, {}, 'io']], fn: hands(60, BOOK) },
  ar_fade: { dur: 0.42, ev: 0.3, lower: 'full', keys: [
    [0.28, { hips: [0, -0.3, -0.04, 12, -50, 0], spine: [10, -12, 0], chest: [6, -14, 0], head: [8, 30, 0], aL: [-100, -10, 80, 116], gL: 0.6, aR: [20, 26, 10, 50], fL: [0.04, 0, 0.12, 0, 0, 0], fR: [0.08, 0, -0.2, 10, 50, 0] }, 'out'],
    [0.5, { hips: [0, -0.4, 0.2, 30, -76, -10], spine: [8, -10, 0], chest: [4, -10, 0], head: [-10, 60, 0], stab: 0.3, aL: [-20, 80, 0, 10], gL: 0, aR: [30, 60, 0, 20], fL: [0.02, 0, 0.6, 0, -30, 0], fR: [0.06, 0, -0.5, 30, 60, 0] }, 'in'],
    [0.8, { hips: [0, -0.28, 0.1, 12, 30, 0], spine: [6, 10, 0], head: [-6, -14, 0], aL: [20, 40, 0, 30], aR: [-30, 40, 0, 50], fL: [0.08, 0, 0.3, 0, 0, 0], fR: [0.1, 0, -0.3, 20, 30, 0] }, 'out'], [1, {}, 'io']] },
  ar_brand: { dur: 0.8, ev: 0.6, lower: 'still', keys: [
    [0.28, { hips: [0, -0.06, 0, 2, 0, 0], chest: [2, 0, 0], head: [14, 6, 0], aR: [-26, -1, 10, 99], hR: [85, 21, 0], aL: [-50, -36, 40, 96], hL: [60, 0, 20], gL: 0 }, 'io'],
    [0.36, { hips: [0, -0.06, 0, 2, 0, 0], chest: [2, 0, 0], head: [14, 6, 0], aR: [-26, -1, 10, 99], hR: [85, 21, 0], aL: [-50, -36, 40, 96], hL: [60, 0, 20], gL: 0 }, 'lin'],
    [0.62, { hips: [0, -0.04, 0, 0, 0, 0], chest: [-4, 0, 0], head: [4, -10, 0], aR: [-30, -1, 10, 99], hR: [85, 21, 0], aL: [-42, 55, 7, 58], hL: [60, 0, 20], gL: 0 }, 'io3'],
    [0.82, { chest: [-6, 0, 0], head: [-8, 0, 0], aR: [-70, 6, 10, 96], hR: [40, 21, 0], aL: [-30, 50, 0, 40], gL: 0 }, 'io'], [1, {}, 'io']], fn: hands() },
  ar_beam: { dur: 1.7, ev: 0.2, lower: 'full', keys: [
    [0.1, { hips: [0, -0.12, -0.1, 0, -20, 0], chest: [0, -12, 0], head: [0, 14, 0], aR: [-34, 22, 30, 120], hR: [0, 40, 0], aL: [-74, 40, 30, 40], gL: 0.2 }, 'out'],
    [0.2, BEAM, 'in3'], [0.88, ov(BEAM, { hips: [0, -0.26, 0, 6, 16, 0], spine: [2, 4, 0] }), 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.2, 0.9, 38, 1.2, [AR, AL, CH]), hands(60, BOOK)) },
  ar_bloom: { dur: 0.86, ev: 0.6, lower: 'full', keys: [[0.3, BLOOM_G, 'io'], [0.46, ov(BLOOM_G, { hips: [0, -0.36, -0.04, 16, 0, 0] }), 'lin'], [0.61, BLOOM_U, 'back'], [0.84, BLOOM_U, 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.26, 0.5, 36, 1.4, [AR, AL]), hands(40, [BOOK, BOOK_UP, 0.46, 0.6])) },
  ar_winter: { dur: 0.9, ev: 0.58, lower: 'full', keys: [[0.3, WINT_HUG, 'io'], [0.46, ov(WINT_HUG, { hips: [0, -0.26, 0, 12, 0, 0] }), 'lin'], [0.59, WINT_OUT, 'in3'], [0.84, WINT_OUT, 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.28, 0.5, 40, 1.2, [AR, AL, CH]), hands(40, BOOK)) },
  ar_verdict: { dur: 1.0, ev: 0.62, lower: 'full', keys: [[0.3, VERD_UP, 'back'], [0.53, ov(VERD_UP, { hips: [0, 0.04, -0.08, -10, -16, 0] }), 'lin'], [0.63, VERD_DN, 'in3'], [0.86, VERD_DN, 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.3, 0.56, 42, 1.6, [AR + 1, AR, CH + 1]), hands(30, BOOK)) },
  // faith
  fa_mend: { dur: 0.9, ev: 0.55, lower: 'still', keys: [[0.3, PRAY, 'io'], [0.42, PRAY, 'lin'], [0.57, PRAY_OPEN, 'out3'], [0.82, PRAY_OPEN, 'lin'], [1, {}, 'io']], fn: hands() },
  fa_sunlance: { dur: 0.7, ev: 0.55, lower: 'full', keys: [[0.32, SUN_W, 'out'], [0.42, ov(SUN_W, { hips: [0, -0.1, -0.14, -12, -28, 0] }), 'lin'], [0.56, SUN_H, 'in3'], [0.8, SUN_H, 'lin'], [1, {}, 'io']], fn: hands(40, BOOK) },
  fa_bless: { dur: 0.9, ev: 0.5, lower: 'still', keys: [
    [0.28, { hips: [0, -0.02, 0, -2, 0, 0], chest: [-4, 16, 0], head: [-8, -4, 0], aR: [-140, -16, 20, 30], hR: [0, 40, 0], shR: [10, 0], ...HEART_L }, 'io'],
    [0.52, { chest: [-6, -16, 0], head: [-10, 6, 0], aR: [-150, 56, 0, 10], hR: [0, 40, 0], shR: [12, 0], ...HEART_L }, 'io3'],
    [0.78, { chest: [-6, -16, 0], head: [-10, 6, 0], aR: [-130, 60, 0, 20], hR: [0, 40, 0], shR: [12, 0], ...HEART_L }, 'lin'], [1, {}, 'io']], fn: hands(30) },
  fa_purge: { dur: 0.8, ev: 0.55, lower: 'full', keys: [[0.3, PURGE_C, 'io'], [0.43, ov(PURGE_C, { hips: [0, -0.42, 0, 18, 0, 0] }), 'lin'], [0.56, PURGE_Y, 'snap'], [0.8, ov(PURGE_Y, { hips: [0, 0.1, 0, -8, 0, 0] }), 'lin'], [1, {}, 'io']], fn: hands() },
  fa_consecrate: { dur: 1.0, ev: 0.62, lower: 'full', keys: [[0.3, CONS_K, 'io'], [0.48, CONS_K, 'lin'], [0.63, CONS_U, 'back'], [0.86, CONS_U, 'lin'], [1, {}, 'io']], fn: hands() },
  fa_hallow: { dur: 0.95, ev: 0.58, lower: 'full', keys: [[0.3, HALLOW_R, 'back'], [0.44, HALLOW_R, 'lin'], [0.58, HALLOW_P, 'in3'], [0.84, HALLOW_P, 'lin'], [1, {}, 'io']], fn: hands(0, BOOK) },
  fa_dawn: { dur: 2.0, ev: 0.22, lower: 'full', keys: [
    [0.1, { hips: [0, 0.03, -0.04, -8, 0, 0], chest: [-10, 0, 0], head: [-12, 0, 0], aR: [-165, 10, 0, 20], hR: [0, 60, 0], aL: [-165, 10, 0, 20], hL: [0, 0, 30], gL: 0, shL: [14, 0], shR: [14, 0] }, 'out'],
    [0.22, DAWN, 'in3'], [0.88, ov(DAWN, { hips: [0, -0.26, 0, 8, 0, 0] }), 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.22, 0.9, 36, 1.0, [AR, AL, CH]), hands(60)) },
  // shadow
  sd_gut: { dur: 0.44, ev: 0.46, lower: 'full', keys: [[0.26, GUT_W, 'out'], [0.47, GUT_H, 'in3'], [0.74, ov(GUT_H, { hips: [0, -0.32, 0.32, 18, -28, 0] }), 'out'], [1, {}, 'io']] },
  sd_knives: { dur: 0.5, ev: 0.5, lower: 'full', keys: [[0.3, KNIFE_W, 'out'], [0.5, KNIFE_H, 'in3'], [0.68, KNIFE_F, 'out'], [0.8, KNIFE_F, 'lin'], [1, {}, 'io']] },
  sd_veil: { dur: 0.5, ev: 0.4, lower: 'full', keys: [[0.4, VEIL, 'out3'], [0.72, ov(VEIL, { hips: [0, -0.38, -0.04, 18, -44, 0] }), 'lin'], [1, {}, 'io']] },
  sd_dust: { dur: 0.5, ev: 0.5, lower: 'full', keys: [[0.3, DUST_W, 'out'], [0.51, DUST_H, 'in3'], [0.76, DUST_H, 'lin'], [1, {}, 'io']] },
  sd_cripple: { dur: 0.52, ev: 0.48, lower: 'full', keys: [[0.3, CRIP_W, 'out'], [0.5, CRIP_H, 'in3'], [0.72, ov(CRIP_H, { hips: [0, -0.5, 0.12, 26, 40, 0] }), 'out'], [1, {}, 'io']] },
  sd_umbral: { dur: 0.56, ev: 0.52, lower: 'full', keys: [[0.16, UMB_RUN, 'out'], [0.38, UMB_RUN, 'lin'], [0.46, UMB_X, 'out'], [0.56, UMB_OUT, 'in3'], [0.84, UMB_OUT, 'lin'], [1, {}, 'io']], fn: runLegs(0.06, 0.44, 40) },
  sd_nightfall: { dur: 0.9, ev: 0.58, lower: 'full', keys: [
    [0.22, { hips: [0, -0.38, 0, 16, 0, 0], spine: [10, 0, 0], head: [-8, 0, 0], aR: [-46, -35, 6, 30], hR: [19, 72, 0], aL: [-46, -35, 6, 30], hL: [19, 72, 0], gL: 1, gR: 1, fL: [0.08, 0, 0.04, 0, 6, 0], fR: [0.08, 0, -0.04, 0, 12, 0] }, 'out'],
    [0.44, NIGHT_UP, 'out'], [0.5, ov(NIGHT_UP, { hips: [0, 0.44, 0.1, -18, 0, 0] }), 'lin'], [0.59, NIGHT_X, 'in3'], [0.84, ov(NIGHT_X, { hips: [0, -0.48, 0.2, 32, 0, 0] }), 'lin'], [1, {}, 'io']] },
  // conjury
  cj_wisp: { dur: 0.7, ev: 0.6, lower: 'still', keys: [[0.3, WISP_A, 'io'], [0.42, WISP_A, 'lin'], [0.61, WISP_B, 'back'], [0.82, WISP_B, 'lin'], [1, {}, 'io']] },
  cj_raise: { dur: 1.0, ev: 0.62, lower: 'full', keys: [[0.28, RAISE_D, 'io'], [0.42, RAISE_D, 'lin'], [0.63, RAISE_U, 'io'], [0.86, ov(RAISE_U, { aL: [-124, 20, 40, 70] }), 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.26, 0.44, 40, 1.4, [AL, AL + 1]), shake(0.5, 0.88, 44, 1.8, [AL, AL + 3])) },
  cj_muster: { dur: 1.2, ev: 0.6, lower: 'full', keys: [[0.24, MUST_D, 'io'], [0.44, ov(MUST_D, { hips: [0, -0.38, 0, 16, 0, 0] }), 'lin'], [0.61, MUST_U, 'out3'], [0.86, MUST_U, 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.22, 0.9, 42, 1.8, [AL, AR, AL + 3, AR + 3]), hands()) },
  cj_totem: { dur: 0.9, ev: 0.6, lower: 'full', keys: [[0.3, TOTEM_U, 'back'], [0.44, TOTEM_U, 'lin'], [0.6, TOTEM_D, 'in3'], [0.82, TOTEM_D, 'lin'], [1, {}, 'io']] },
  cj_sic: { dur: 0.45, ev: 0.45, lower: 'still', keys: [[0.26, { hips: [0, -0.06, -0.04, 0, 10, 0], aL: [-60, 30, 20, 140], gL: 1, head: [0, -6, 0] }, 'out'], [0.46, SIC, 'in3'], [0.78, SIC, 'lin'], [1, {}, 'io']] },
  cj_wolf: { dur: 0.9, ev: 0.6, lower: 'full', keys: [[0.3, WOLF_H, 'io'], [0.44, ov(WOLF_H, { head: [-34, 0, 0] }), 'lin'], [0.6, WOLF_GO, 'in3'], [0.84, WOLF_GO, 'lin'], [1, {}, 'io']] },
  cj_tide: { dur: 1.0, ev: 0.6, lower: 'still', keys: [[0.3, TIDE_D, 'io'], [0.61, TIDE_U, 'out3'], [0.86, TIDE_U, 'lin'], [1, {}, 'io']],
    fn: fns(function (r, t, T, w) { const k = w * sstep(0.56, 0.66, t) * (1 - sstep(0.84, 0.94, t)), a = Math.sin(r.t * 9) * 10 * k; T[AL] += a; T[AR] -= a; T[AL + 1] += a * 0.6; T[AR + 1] += a * 0.6; }, hands()) },
  // battle
  bt_war_cry: { dur: 1.0, ev: 0.5, lower: 'full', keys: [[0.24, CRY_IN, 'io'], [0.32, ov(CRY_IN, { hips: [0, -0.3, 0, 14, -18, 0] }), 'lin'], [0.5, CRY, 'back'], [0.86, ov(CRY, { hips: [0, -0.12, 0.08, -10, 10, 0] }), 'lin'], [1, {}, 'io']],
    fn: fns(shake(0.46, 0.88, 38, 1.6, [AR + 1, AL + 3, HD, CH]), hands()) },
  // hunter
  hu_set: { dur: 0.9, ev: 0.6, lower: 'full', keys: [
    [0.32, TRAP_K, 'io'], [0.48, ov(TRAP_K, { aL: [-70, 28, 20, 20], aR: [-70, 28, 20, 20] }), 'io'],
    [0.6, ov(TRAP_K, { hips: [0, -0.54, 0.1, 34, 0, 0], aL: [-80, -6, 20, 6], aR: [-80, -6, 20, 6] }), 'in3'], [0.8, ov(TRAP_K, { hips: [0, -0.52, 0.1, 32, 0, 0], aL: [-80, -6, 20, 6], aR: [-80, -6, 20, 6] }), 'lin'], [1, {}, 'io']] },
  hu_pitch: { dur: 0.7, ev: 0.5, lower: 'full', keys: [[0.3, PITCH_W, 'out'], [0.5, PITCH_H, 'in3'], [0.74, ov(PITCH_H, { aL: [-120, 50, 0, 10], hips: [0, -0.28, 0.22, 16, -30, 0] }), 'out'], [1, {}, 'io']] },
  hu_salt: { dur: 1.0, ev: 0.6, lower: 'full', wrap: H + 4, keys: [
    [0.18, { hips: [0, -0.26, 0, 10, 30, 0], ...SALT, head: [-6, -10, 0] }, 'out'],
    [0.5, { hips: [0, -0.3, 0, 12, -150, 0], ...SALT, kL: [-40, 12, 14, 70, 4], kR: [-16, 12, 18, 60, 14] }, 'io'],
    [0.78, { hips: [0, -0.3, 0, 12, -336, 0], ...SALT, kL: [-36, 12, 16, 66, 6], kR: [-18, 12, 16, 62, 12] }, 'lin'],
    [0.9, { hips: [0, -0.18, 0, 6, -366, 0], stab: 0, aL: [-20, 50, 0, 20] }, 'out'], [1, { hips: [0, 0, 0, 0, -360, 0], stab: 0 }, 'io']] },
  hu_mark: { dur: 0.6, ev: 0.6, lower: 'still', keys: [
    [0.2, { chest: [-2, -6, 0], head: [-6, 10, 0], aL: [-130, 40, 20, 40], hL: [0, 0, 20], gL: 0.6 }, 'out'],
    [0.36, { chest: [2, 8, 0], head: [2, 0, 0], aL: [-70, -24, 40, 50], hL: [0, 0, 20], gL: 0.6 }, 'in'],
    [0.47, { hips: [0, -0.06, -0.04, 0, 10, 0], aL: [-50, 20, 30, 134], hL: [0, 0, 40], gL: 0.3, head: [0, -6, 0] }, 'out'],
    [0.61, MARK_P, 'in3'], [0.84, MARK_P, 'lin'], [1, {}, 'io']] },
  // wanderer
  wd_bandage: { dur: 1.5, ev: 0.75, lower: 'full', keys: [[0.2, BAND, 'io'], [0.72, BAND, 'lin'], [0.8, ov(BAND, { aR: [-30, 24, 40, 124], head: [6, 0, 0], chest: [0, -8, 0] }), 'in3'], [0.88, ov(BAND, { aR: [-30, 24, 40, 124], head: [6, 0, 0], chest: [0, -8, 0] }), 'lin'], [1, {}, 'io']],
    fn(r, t, T, w) { const k = w * sstep(0.2, 0.3, t) * (1 - sstep(0.68, 0.74, t)), a = r.t * 13; T[AR] += Math.sin(a) * 9 * k; T[AR + 3] += Math.cos(a) * 16 * k; T[AR + 1] += Math.cos(a) * 6 * k; T[HD + 1] += Math.sin(a * 0.5) * 3 * k; } },
  wd_rush: { dur: 0.6, ev: 0.45, lower: 'full', keys: [[0.24, RUSH_C, 'out'], [0.36, RUSH, 'in'], [0.62, RUSH, 'lin'],
    [0.76, { hips: [0, -0.26, 0.3, 24, -50, 0], spine: [8, -12, 0], chest: [4, -14, 0], head: [-12, 34, 0], aL: [-20, 10, 70, 132], gL: 1, shL: [14, 24], aR: [40, 30, 10, 60], fL: [0.02, 0, 0.56, 0, 0, 0], fR: [0.06, 0, -0.36, 50, 30, 0] }, 'out'], [1, {}, 'io']], fn: runLegs(0.26, 0.72, 34) },
  wd_throw: { dur: 0.56, ev: 0.5, lower: 'full', keys: [[0.3, THROW_W, 'out'], [0.38, THROW_W, 'lin'], [0.51, THROW_H, 'in3'], [0.74, ov(THROW_H, { aL: [-70, 10, 20, 10], hips: [0, -0.22, 0.22, 18, -34, 0] }), 'out'], [1, {}, 'io']] },
  wd_breath: { dur: 1.1, ev: 0.55, lower: 'still', keys: [
    [0.3, { hips: [0, -0.16, -0.06, 22, 0, 0], spine: [16, 0, 0], chest: [8, 0, 0], head: [10, 0, 0], aL: [-34, 10, 20, 16], aR: [-34, 10, 20, 16], shL: [6, 10], shR: [6, 10] }, 'io'],
    [0.56, { hips: [0, 0.01, 0, -4, 0, 0], spine: [-8, 0, 0], chest: [-12, 0, 0], head: [-12, 0, 0], aL: [10, 26, -10, 20], aR: [10, 26, -10, 20], shL: [-2, -12], shR: [-2, -12] }, 'io3'],
    [0.82, { hips: [0, 0.01, 0, -4, 0, 0], spine: [-6, 0, 0], chest: [-8, 0, 0], head: [-8, 0, 0], aL: [8, 22, -6, 20], aR: [8, 22, -6, 20] }, 'lin'], [1, {}, 'io']] },
  wd_lantern: { dur: 0.8, ev: 0.5, lower: 'still', keys: [
    [0.22, { hips: [0, -0.08, 0, 6, 0, 0], aL: [-30, 10, 40, 100], gL: 1 }, 'out'],
    [0.5, { hips: [0, -0.06, 0.04, 4, -12, 0], spine: [2, -4, 0], head: [4, 4, 0], aL: [-128, 30, 10, 28], hL: [0, 0, 0], gL: 1, shL: [12, 8], aR: [-10, 24, 20, 50] }, 'back'],
    [0.82, { hips: [0, -0.06, 0.04, 4, -12, 0], spine: [2, -4, 0], head: [4, 4, 0], aL: [-124, 30, 10, 30], hL: [0, 0, 0], gL: 1, shL: [12, 8], aR: [-10, 24, 20, 50] }, 'lin'], [1, {}, 'io']] },
};
// ---- off-weapon skill moves (see SKILL_ANIMS_BY_WEAPON): the same kind of skill done with whatever is in hand
const mirKeys = (keys) => keys.map(([t, p, e]) => [t, mir(p), e]);
const WAVE_W = { hips: [0.02, -0.16, -0.04, 4, 40, 0], spine: [2, 14, 0], chest: [2, 20, 0], head: [0, -32, 0], aR: [-63, -15, 1, 60], hR: [-26, 70, 0], gR: 1, aL: [20, 40, 10, 50], fL: [0.04, 0, 0.2, 0, -6, 0], fR: [0.06, 0, -0.2, 10, 30, 0] };
const WAVE_H = { hips: [0, -0.2, 0.14, 6, -6, 0], spine: [2, -2, 0], chest: [2, -4, 0], head: [-2, 6, 0], aR: [-84, -6, 0, 6], hR: [33, 70, 0], gR: 1, shR: [0, 14], aL: [10, 50, 0, 40], fL: [0.04, 0, 0.3, 0, -6, 0], fR: [0.06, 0, -0.24, 20, 30, 0] };
const WAVE_F = { hips: [-0.02, -0.2, 0.16, 6, -36, 0], spine: [2, -12, 0], chest: [0, -18, 0], head: [0, 30, 0], aR: [-90, 12, 0, 4], hR: [33, 70, 0], gR: 1, aL: [-30, 60, 0, 40], fL: [0.04, 0, 0.3, 0, -6, 0], fR: [0.06, 0, -0.24, 20, 30, 0] };
const GR_UP = { hips: [0, 0.04, -0.04, -8, 0, 0], spine: [-8, 0, 0], chest: [-8, 0, 0], head: [-4, 0, 0], aR: [-107, 2, 51, 65], hR: [85, -42, 0], gR: 1, shR: [12, 0], aL: [-110, -20, 50, 80], gL: 1, shL: [12, 0], fL: [0.06, 0.04, 0.02, 30, 6, 0], fR: [0.06, 0.04, -0.02, 30, 10, 0] };
const GR_DN = { hips: [0, -0.48, 0.1, 16, 0, 0], spine: [12, 0, 0], chest: [8, 0, 0], head: [-6, 0, 0], aR: [24, 105, 73, 88], hR: [86, 7, 0], gR: 1, aL: [-50, -30, 60, 100], gL: 1, ...KNEEL };
const BLADE_PT = { hips: [0, -0.22, 0.06, 6, 22, 0], spine: [2, 6, 0], chest: [0, 8, 0], head: [-4, -16, 0], aR: [-80, 34, -10, 3], hR: [-40, 71, 0], gR: 1, shR: [2, 18], aL: [-70, -30, 50, 50], gL: 0.6, fR: [0.1, 0, 0.34, 0, 0, 0], fL: [0.12, 0, -0.3, 0, 44, 0] };
const BLADE_RUN = { hips: [0, -0.24, 0.06, 38, -20, 0], spine: [8, -8, 0], neck: [-12, 0, 0], head: [-22, 14, 0], stab: 0.2, aR: [46, 22, 59, 0], hR: [86, 49, 0], gR: 1, aL: [-40, 20, 30, 90] };
const KI_CUP = { hips: [0, -0.3, -0.08, 8, -40, 0], spine: [4, -14, 0], chest: [2, -18, 0], head: [-4, 32, 0], aR: [20, 10, 50, 110], hR: [0, 0, 40], gR: 0.2, aL: [-30, -30, 60, 96], hL: [0, 0, 40], gL: 0.2, fL: [0.12, 0, 0.14, 0, 6, 0], fR: [0.16, 0, -0.2, 0, 50, 0] };
const KI_PUSH = { hips: [0, -0.28, 0.24, 10, 0, 0], spine: [6, 0, 0], chest: [4, 0, 0], head: [-8, 0, 0], aR: [-106, -8, 40, 6], hR: [0, 0, 66], gR: 0, aL: [-106, -8, 40, 6], hL: [0, 0, 66], gL: 0, shL: [4, 22], shR: [4, 22], fL: [0.12, 0, 0.5, 0, -4, 0], fR: [0.16, 0, -0.34, 10, 40, 0] };
const FG_UP = { hips: [0, 0.04, -0.06, -10, -30, 0], spine: [-8, -10, 0], chest: [-8, -14, 0], head: [0, 24, 0], aR: [-160, 30, 0, 60], hR: [0, 0, 0], gR: 1, shR: [14, 0], aL: [-80, 54, 10, 10], hL: [0, 0, 40], gL: 0, fL: [0.04, 0, 0.16, 0, 0, 0], fR: [0.08, 0, -0.2, 20, 40, 0] };
const FG_DN = { hips: [0, -0.5, 0.2, 34, 20, 0], spine: [22, 8, 0], chest: [12, 10, 0], head: [-28, -14, 0], aR: [-90, 10, 20, 6], hR: [0, 0, 0], gR: 1, shR: [4, 20], aL: [40, 30, 10, 60], gL: 1, fL: [0.06, 0, 0.3, 0, -4, 0], fR: [0.08, 0, -0.3, 62, 14, 0] };
const SWAT_W = { hips: [0, -0.14, -0.04, 4, -30, 0], spine: [2, -12, 0], chest: [0, -16, 0], head: [0, 26, 0], aL: [-90, -40, 40, 80], hL: [0, 35, 0], gL: 1, aR: [10, 30, 10, 50], fL: [0.04, 0, 0.1, 0, 0, 0], fR: [0.08, 0, -0.16, 0, 30, 0] };
const SWAT_H = { hips: [0, -0.2, 0.18, 8, 16, 0], spine: [4, 6, 0], chest: [2, 10, 0], head: [-4, -14, 0], aL: [-92, -20, 0, 6], hL: [0, 35, 0], gL: 1, shL: [2, 16], aR: [30, 40, 0, 40], fL: [0.02, 0, 0.42, 0, -4, 0], fR: [0.06, 0, -0.26, 34, 26, 0] };
const SWAT_F = ov(SWAT_H, { hips: [0, -0.2, 0.2, 8, 30, 0], spine: [4, 12, 0], chest: [2, 18, 0], head: [-4, -26, 0], aL: [-84, 50, 0, 8] });
const BOW_RUN = { hips: [0, -0.22, 0.06, 36, 0, 0], spine: [8, 0, 0], neck: [-12, 0, 0], head: [-20, 0, 0], stab: 0.2, aL: [-60, 20, 20, 70], gL: 1, aR: [50, 24, 10, 50] };
const WARD = { hips: [0, -0.2, -0.06, 6, 0, 0], spine: [4, 0, 0], head: [2, 0, 0], aR: [-60, -1, 10, 99], hR: [85, 21, 0], shR: [6, 10], aL: [-64, 30, 20, 96], hL: [0, 0, 30], gL: 1, shL: [6, 10], fL: [0.08, 0, 0.14, 0, 4, 0], fR: [0.1, 0, -0.18, 0, 30, 0] };
const WEAPON_ACTIONS = {
  // blade
  bw_wave: { dur: 0.6, ev: 0.5, lower: 'full', keys: [[0.3, WAVE_W, 'out'], [0.4, ov(WAVE_W, { hips: [0.02, -0.18, -0.06, 4, 44, 0] }), 'lin'], [0.5, WAVE_H, 'in3'], [0.64, WAVE_F, 'out3'], [0.84, WAVE_F, 'lin'], [1, {}, 'io']] },
  bw_ground: { dur: 0.9, ev: 0.58, lower: 'full', keys: [[0.3, GR_UP, 'back'], [0.44, GR_UP, 'lin'], [0.58, GR_DN, 'in3'], [0.84, ov(GR_DN, { hips: [0, -0.5, 0.1, 18, 0, 0] }), 'lin'], [1, {}, 'io']] },
  bw_beam: { dur: 1.7, ev: 0.2, lower: 'full', keys: [[0.1, OX, 'out'], [0.2, BLADE_PT, 'in3'], [0.88, ov(BLADE_PT, { hips: [0, -0.24, 0.02, 4, 22, 0] }), 'lin'], [1, {}, 'io']], fn: shake(0.2, 0.9, 38, 1.2, [AR, AR + 1, CH]) },
  bw_dash: { dur: 0.6, ev: 0.56, lower: 'full', keys: [[0.16, BLADE_RUN, 'out'], [0.42, BLADE_RUN, 'lin'], [0.56, CRES_H, 'in3'], [0.72, CRES_F, 'out3'], [0.86, CRES_F, 'lin'], [1, {}, 'io']], fn: runLegs(0.06, 0.48, 38) },
  // dagger in the right hand: the shadow moves mirrored
  dg_cut: { dur: 0.52, ev: 0.48, lower: 'full', keys: mirKeys(SKILL_ACTIONS.sd_cripple.keys) },
  dg_stab: { dur: 0.44, ev: 0.46, lower: 'full', keys: mirKeys(SKILL_ACTIONS.sd_gut.keys) },
  dg_throw: { dur: 0.5, ev: 0.5, lower: 'full', keys: mirKeys(SKILL_ACTIONS.sd_knives.keys) },
  dg_lob: { dur: 0.5, ev: 0.5, lower: 'full', keys: mirKeys(SKILL_ACTIONS.sd_dust.keys) },
  dg_slip: { dur: 0.5, ev: 0.14, lower: 'full', keys: mirKeys([[0.2, VEIL, 'snap'], [0.62, ov(VEIL, { hips: [0, -0.38, -0.04, 18, -44, 0] }), 'lin'], [1, {}, 'io']]) },
  dg_beam: { dur: 1.7, ev: 0.2, lower: 'full', keys: mirKeys([[0.1, GUT_W, 'out'], [0.2, GUT_H, 'in3'], [0.88, ov(GUT_H, { hips: [0, -0.32, 0.26, 16, -24, 0] }), 'lin'], [1, {}, 'io']]), fn: shake(0.2, 0.9, 40, 1.2, [AR, AR + 3, CH]) },
  dg_spin: { dur: 0.6, ev: 0.45, lower: 'full', wrap: H + 4, keys: [
    [0.2, { hips: [0, -0.3, 0, 8, 50, 0], spine: [6, 16, 0], chest: [4, 20, 0], head: [0, -40, 0], stab: 0, aR: [-60, -38, 60, 96], hR: [20, 20, 0], gR: 1, aL: [-30, 40, 10, 60] }, 'out'],
    [0.5, { hips: [0, -0.34, 0, 10, -160, 0], spine: [4, -14, 0], chest: [0, -18, 0], head: [0, -20, 0], stab: 0, aR: [-110, 62, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-10, 70, 0, 50], kL: [-44, 14, 16, 76, 4], kR: [-12, 14, 22, 64, 16] }, 'in'],
    [0.72, { hips: [0, -0.34, 0, 10, -330, 0], spine: [4, -16, 0], chest: [0, -20, 0], head: [0, 20, 0], stab: 0, aR: [-110, 62, -12, 1], hR: [-9, 71, 0], gR: 1, aL: [-10, 70, 0, 50], kL: [-40, 14, 16, 72, 6], kR: [-14, 14, 20, 64, 12] }, 'lin'],
    [0.88, { hips: [0, -0.2, 0, 6, -372, 0], stab: 0, spine: [0, -12, 0], aR: [-40, 90, 0, 30], hR: [0, 30, 0], gR: 1 }, 'out'], [1, { hips: [0, 0, 0, 0, -360, 0], stab: 0 }, 'io']] },
  // fist
  fs_ki: { dur: 0.7, ev: 0.55, lower: 'full', keys: [[0.3, KI_CUP, 'io'], [0.44, ov(KI_CUP, { hips: [0, -0.32, -0.1, 8, -44, 0] }), 'lin'], [0.56, KI_PUSH, 'in3'], [0.82, KI_PUSH, 'lin'], [1, {}, 'io']], fn: shake(0.26, 0.48, 42, 1.4, [AR, AL, AR + 3]) },
  fs_ki_beam: { dur: 1.8, ev: 0.22, lower: 'full', keys: [[0.12, KI_CUP, 'out'], [0.22, KI_PUSH, 'in3'], [0.88, ov(KI_PUSH, { hips: [0, -0.3, 0.18, 8, 0, 0] }), 'lin'], [1, {}, 'io']], fn: shake(0.22, 0.9, 40, 1.2, [AR, AL, CH]) },
  fs_ground: { dur: 0.8, ev: 0.56, lower: 'full', keys: [[0.3, FG_UP, 'out'], [0.42, FG_UP, 'lin'], [0.56, FG_DN, 'in3'], [0.82, FG_DN, 'lin'], [1, {}, 'io']] },
  // bow
  bo_beam: { dur: 1.7, ev: 0.24, lower: 'still', keys: [[0.1, NOCK, 'out'], [0.2, BOW_AIM, 'io'], [0.26, LOOSE, 'snap'], [0.88, LOOSE, 'lin'], [1, {}, 'io']], fn: shake(0.26, 0.9, 36, 1.0, [AL + 1, AL, CH]) },
  bo_swat: { dur: 0.55, ev: 0.48, lower: 'full', keys: [[0.3, SWAT_W, 'out'], [0.5, SWAT_H, 'in3'], [0.66, SWAT_F, 'out3'], [0.82, SWAT_F, 'lin'], [1, {}, 'io']] },
  bo_kick: { dur: 0.5, ev: 0.4, lower: 'full', keys: [
    [0.22, { hips: [0.02, -0.14, -0.06, -6, 10, 0], aL: [-30, 30, 20, 100], gL: 1, aR: [-50, 24, 25, 120], kL: [-80, 0, 4, 116, 30], fR: [0.06, 0, -0.1, 0, 30, 0] }, 'out'],
    [0.42, SNAP_KICK, 'in'], [0.58, SNAP_KICK, 'lin'], [0.76, { hips: [0, -0.1, 0.04, 0, 10, 0], aL: [-40, 24, 25, 110], gL: 1, kL: [-60, 0, 4, 100, 20], fR: [0.06, 0, -0.1, 0, 30, 0] }, 'out'], [1, {}, 'io']] },
  bo_spinshot: { dur: 0.9, ev: 0.66, lower: 'full', wrap: H + 4, keys: [
    [0.16, ov(NOCK, { hips: [0, -0.26, 0, 8, 24, 0], stab: 0 }), 'out'],
    [0.44, ov(BOW_AIM, { hips: [0, -0.2, 0, 4, -200, 0], kL: [-30, 12, 14, 56, 4], kR: [-10, 12, 18, 50, 14] }), 'in'],
    [0.62, ov(BOW_AIM, { hips: [0, -0.12, 0, 0, -392, 0] }), 'out'], [0.68, ov(LOOSE, { hips: [0, -0.12, 0, 0, -392, 0] }), 'snap'], [0.88, ov(LOOSE, { hips: [0, -0.1, 0, 0, -392, 0] }), 'lin'], [1, { hips: [0, 0, 0, 0, -360, 0], stab: 0 }, 'io']] },
  bo_dash: { dur: 0.55, ev: 0.5, lower: 'full', keys: [[0.16, BOW_RUN, 'out'], [0.56, BOW_RUN, 'lin'], [0.76, ov(NOCK, { hips: [0, -0.26, 0.04, 10, -20, 0] }), 'out'], [1, {}, 'io']], fn: runLegs(0.06, 0.66, 36) },
  // caster
  cs_sweep: { dur: 0.62, ev: 0.48, lower: 'full', keys: [[0.3, CRES_W, 'out'], [0.38, ov(CRES_W, { hips: [-0.04, -0.24, -0.1, 6, -50, 0] }), 'lin'], [0.5, CRES_H, 'in3'], [0.66, CRES_F, 'out3'], [0.8, CRES_F, 'lin'], [1, {}, 'io']], fn: hands(40, BOOK) },
  cs_ward: { dur: 0.5, ev: 0.16, lower: 'full', keys: [[0.2, WARD, 'snap'], [0.62, ov(WARD, { hips: [0, -0.22, -0.08, 6, 0, 0] }), 'lin'], [1, {}, 'io']], fn: hands(50, BOOK) },
};
// `ev` is authored on the strike key; the springs land the pose ~35 ms later, so the release is shifted to the frame where the hit is really on screen
for (const a of [...Object.values(SKILL_ACTIONS), ...Object.values(WEAPON_ACTIONS)]) { const d = 0.035 / a.dur, f = (x) => +Math.min(0.96, x + d).toFixed(2); a.ev = f(a.ev); if (a.evs) a.evs = a.evs.map(f); }
Object.assign(ACTIONS, SKILL_ACTIONS, WEAPON_ACTIONS);
for (const [name, a] of Object.entries(ACTIONS)) {
  a.name = name; let k = a.keys.map(([t, p, e]) => ({ t, p: compilePose(p), e: EASE[e] || EASE.io }));
  if (k[0].t > 0) k = [{ t: 0, p: compilePose({}), e: EASE.lin }, ...k];
  a.k = k;
}
// ---------------------------------------------------------------- combat data (consumed by the game)
// dur: seconds at 1.0 attack speed | hit: fraction of dur (= ACTIONS[anim].ev) | lunge: metres forward, starting at lungeAt for lungeLen (fractions)
// shape: arc (arc degrees) | circle | line | projectile | range: weapon-range multiplier | mult: damage multiplier | shake: 0..1 | fx
const step = (anim, lunge, lungeAt, lungeLen, shape, arc, range, mult, shake, fx) => ({ anim, dur: ACTIONS[anim].dur, hit: ACTIONS[anim].ev, lunge, lungeAt, lungeLen, shape, arc, range, mult, shake, fx });
export const COMBOS = {
  sword: [
    step('sword_a1', 0.35, 0.22, 0.2, 'arc', 130, 1, 1, 0.12, 'slash'),
    step('sword_a2', 0.4, 0.2, 0.22, 'arc', 130, 1, 1.05, 0.14, 'slash'),
    step('sword_a3', 0.5, 0.3, 0.18, 'arc', 70, 1.1, 1.25, 0.3, 'slam'),
    step('sword_a4', 1.8, 0.38, 0.16, 'line', 0, 1.5, 1.8, 0.5, 'thrust'),
  ],
  greatsword: [
    step('gs_a1', 0.45, 0.32, 0.18, 'arc', 170, 1.1, 1, 0.3, 'slash'),
    step('gs_a2', 0.6, 0.24, 0.3, 'circle', 360, 1.15, 1.2, 0.4, 'spin'),
    step('gs_a3', 1.3, 0.3, 0.26, 'circle', 360, 1, 2, 0.9, 'slam'),
  ],
  gauntlet: [
    step('fist_a1', 0.3, 0.14, 0.26, 'arc', 70, 1, 0.8, 0.08, 'punch'),
    step('fist_a2', 0.3, 0.18, 0.26, 'arc', 70, 1, 1, 0.14, 'punch'),
    step('fist_a3', 0.35, 0.3, 0.2, 'arc', 80, 1, 1.3, 0.3, 'punch'),
    step('fist_a4', 2.4, 0.38, 0.16, 'line', 0, 1.4, 2, 0.6, 'punch'),
  ],
  unarmed: [
    step('fist_a1', 0.3, 0.14, 0.26, 'arc', 70, 1, 0.8, 0.06, 'punch'),
    step('fist_a2', 0.3, 0.18, 0.26, 'arc', 70, 1, 1, 0.1, 'punch'),
    step('fist_hook', 0.25, 0.24, 0.22, 'arc', 110, 1, 1.1, 0.16, 'punch'),
    step('fist_a3', 0.4, 0.3, 0.2, 'arc', 80, 1, 1.7, 0.4, 'punch'),
  ],
  staff: [
    step('staff_a1', 0.3, 0.24, 0.2, 'arc', 140, 1, 1, 0.12, 'slash'),
    step('staff_a2', 0.4, 0.3, 0.18, 'projectile', 0, 1, 1.1, 0.14, 'bolt'),
    step('staff_a3', 0, 0, 0, 'circle', 360, 1.3, 1.9, 0.7, 'slam'),
  ],
  tome: [
    step('tome_a1', 0, 0, 0, 'projectile', 0, 1, 1, 0.06, 'bolt'),
    step('tome_a2', 0.2, 0.26, 0.22, 'projectile', 0, 1, 1.1, 0.08, 'bolt'),
    step('tome_a3', 0.3, 0.6, 0.12, 'projectile', 0, 1, 1.8, 0.4, 'bolt'),
  ],
  bow: [
    step('bow_quick', 0, 0, 0, 'projectile', 0, 1, 0.8, 0.05, 'arrow'),
    step('bow_power', 0, 0, 0, 'projectile', 0, 1.3, 2, 0.35, 'arrow'),
  ],
};
// windup: seconds before the first hit (red telegraph) | hits: fractions of dur | circle: radius (+ offset metres ahead of the boss) | cone: radius + arc | line: length x width
const boss = (anim, hits, geo) => ({ anim, dur: ACTIONS[anim].dur, windup: +(hits[0] * ACTIONS[anim].dur).toFixed(2), hits, ...geo });
export const BOSS_MOVES = {
  slam: boss('boss_slam', [ACTIONS.boss_slam.ev], { shape: 'circle', radius: 3, offset: 1.8 }),
  sweep: boss('boss_sweep', [ACTIONS.boss_sweep.ev], { shape: 'circle', radius: 4.2, offset: 0 }),
  charge: boss('boss_charge', [ACTIONS.boss_charge.ev], { shape: 'line', length: 9, width: 2.4 }),
  combo: boss('boss_combo', ACTIONS.boss_combo.evs, { shape: 'cone', radius: 3.6, arc: 150 }),
  roar: boss('boss_roar', [ACTIONS.boss_roar.ev], { shape: 'none', radius: 0 }),
};
// ---------------------------------------------------------------- skill animation table (consumed by game/skills.js)
// anim: ACTIONS name | dur: seconds at 1.0 cast speed | release: fraction of dur when the effect fires (counter: guard is up, dash: the body starts moving,
// beam: beam starts and lasts until `end`) | hits: fractions for multi-hit | lunge: metres forward (negative = backward) from lungeAt for lungeLen (fractions)
// lift: the hips leave the ground (the rig does the hop; keep the root grounded) | counter: follow-up to play when the counter succeeds
const sk = (anim, o) => { const a = ACTIONS[anim]; return { anim, dur: a.dur, release: a.ev, ...(a.evs ? { hits: a.evs } : null), ...o }; };
export const SKILL_ANIMS = {
  wd_first_aid: sk('wd_bandage'), wd_shoulder_rush: sk('wd_rush', { lunge: 4, lungeAt: 0.3, lungeLen: 0.4 }), wd_flung_stone: sk('wd_throw'), wd_steady_breath: sk('wd_breath'), wd_lantern_vigil: sk('wd_lantern'),
  bl_crescent_cut: sk('bl_crescent', { lunge: 0.5, lungeAt: 0.36, lungeLen: 0.16 }), bl_piercing_lunge: sk('bl_lunge', { lunge: 1.6, lungeAt: 0.4, lungeLen: 0.14 }),
  bl_blade_parry: sk('bl_parry', { counter: sk('bl_riposte', { lunge: 0.5, lungeAt: 0.2, lungeLen: 0.24 }) }), bl_iron_whirl: sk('bl_whirl', { lift: true }),
  bl_skyward_sever: sk('bl_skyward', { lunge: 0.6, lungeAt: 0.38, lungeLen: 0.2, lift: true }), bl_headsmans_fall: sk('bl_headsman', { lunge: 1.0, lungeAt: 0.3, lungeLen: 0.28, lift: true }),
  gd_shield_bash: sk('gd_bash', { lunge: 0.9, lungeAt: 0.3, lungeLen: 0.18 }), gd_challenge: sk('gd_challenge'), gd_mirror_guard: sk('gd_mirror', { counter: sk('gd_mirror_riposte', { lunge: 0.4, lungeAt: 0.2, lungeLen: 0.2 }) }),
  gd_bulwark_charge: sk('gd_charge', { lunge: 6, lungeAt: 0.28, lungeLen: 0.56 }), gd_rampart_stance: sk('gd_rampart'), gd_lantern_aegis: sk('gd_aegis'),
  sh_marked_shot: sk('sh_marked'), sh_fan_volley: sk('sh_fan'), sh_pinning_arrow: sk('sh_pin'), sh_vault: sk('sh_vault', { lunge: -4.5, lungeAt: 0.2, lungeLen: 0.62, lift: true }),
  sh_arrowfall: sk('sh_arrowfall'), sh_lancing_bolt: sk('sh_lance'), sh_comet_arrow: sk('sh_comet', { lift: true }),
  ar_ember_dart: sk('ar_dart'), ar_rime_lance: sk('ar_lance', { lunge: 0.5, lungeAt: 0.4, lungeLen: 0.14 }), ar_fade_step: sk('ar_fade', { lunge: 6, lungeAt: 0.28, lungeLen: 0.3 }), ar_spellbrand: sk('ar_brand'),
  ar_storm_lash: sk('ar_beam', { end: 0.9 }), ar_pyre_bloom: sk('ar_bloom'), ar_winters_grasp: sk('ar_winter'), ar_thunder_verdict: sk('ar_verdict'),
  fa_mending_light: sk('fa_mend'), fa_sunlance: sk('fa_sunlance'), fa_benediction: sk('fa_bless'), fa_purge: sk('fa_purge', { lift: true }), fa_consecrate_arms: sk('fa_consecrate'), fa_hallowed_ground: sk('fa_hallow'), fa_dawn_verdict: sk('fa_dawn', { end: 0.9 }),
  ma_twin_jab: sk('ma_twin_jab', { lunge: 0.7, lungeAt: 0.14, lungeLen: 0.46 }), ma_thunder_palm: sk('ma_thunder_palm', { lunge: 1.2, lungeAt: 0.44, lungeLen: 0.1 }),
  ma_sway: sk('ma_sway', { lunge: -0.4, lungeAt: 0.02, lungeLen: 0.2, counter: sk('ma_sway_counter', { lunge: 0.9, lungeAt: 0.16, lungeLen: 0.26 }) }), ma_inner_furnace: sk('ma_furnace'),
  ma_rising_heel: sk('ma_rising_heel', { lunge: 0.5, lungeAt: 0.3, lungeLen: 0.2, lift: true }), ma_earthbreaker: sk('ma_earthbreaker', { lunge: 0.8, lungeAt: 0.22, lungeLen: 0.38, lift: true }),
  ma_meteor_fist: sk('ma_meteor', { lunge: 5, lungeAt: 0.3, lungeLen: 0.32, lift: true }),
  sd_gutting_strike: sk('sd_gut', { lunge: 0.8, lungeAt: 0.26, lungeLen: 0.2 }), sd_throwing_knives: sk('sd_knives'), sd_veilstep: sk('sd_veil'), sd_pocket_dust: sk('sd_dust'),
  sd_crippling_cut: sk('sd_cripple', { lunge: 0.5, lungeAt: 0.3, lungeLen: 0.2 }), sd_umbral_lunge: sk('sd_umbral', { lunge: 7, lungeAt: 0.1, lungeLen: 0.42 }), sd_nightfall: sk('sd_nightfall', { lunge: 1.0, lungeAt: 0.24, lungeLen: 0.34, lift: true }),
  cj_call_wisp: sk('cj_wisp'), cj_raise_squire: sk('cj_raise'), cj_ward_totem: sk('cj_totem'), cj_sic: sk('cj_sic'), cj_spirit_wolf: sk('cj_wolf'), cj_spirit_tide: sk('cj_tide'), cj_graveyard_muster: sk('cj_muster'),
  bt_war_cry: sk('bt_war_cry'),
  hu_iron_snare: sk('hu_set'), hu_pitch_trap: sk('hu_pitch'), hu_quarry_mark: sk('hu_mark'), hu_cinder_mine: sk('hu_set'), hu_salt_circle: sk('hu_salt'),
};
// off-weapon skills: SKILL_ANIMS_BY_WEAPON[weaponClass][shapeType] = same entry shape as SKILL_ANIMS (no counter follow-up)
export const SKILL_ANIMS_BY_WEAPON = {
  blade: { melee_arc: sk('bl_crescent', { lunge: 0.5, lungeAt: 0.36, lungeLen: 0.16 }), thrust: sk('bl_lunge', { lunge: 1.6, lungeAt: 0.4, lungeLen: 0.14 }), aoe_self: sk('bl_whirl', { lift: true }), aoe_target: sk('bw_ground'),
    projectile: sk('bw_wave'), beam: sk('bw_beam', { end: 0.9 }), dash: sk('bw_dash', { lunge: 5, lungeAt: 0.1, lungeLen: 0.46 }), counter: sk('bl_parry') },
  dagger: { melee_arc: sk('dg_cut', { lunge: 0.5, lungeAt: 0.3, lungeLen: 0.2 }), thrust: sk('dg_stab', { lunge: 0.8, lungeAt: 0.26, lungeLen: 0.2 }), aoe_self: sk('dg_spin'), aoe_target: sk('dg_lob'),
    projectile: sk('dg_throw'), beam: sk('dg_beam', { end: 0.9 }), dash: sk('sd_umbral', { lunge: 7, lungeAt: 0.1, lungeLen: 0.42 }), counter: sk('dg_slip') },
  fist: { melee_arc: sk('ma_rising_heel', { lunge: 0.5, lungeAt: 0.3, lungeLen: 0.2, lift: true }), thrust: sk('ma_thunder_palm', { lunge: 1.2, lungeAt: 0.44, lungeLen: 0.1 }), aoe_self: sk('ma_earthbreaker', { lunge: 0.8, lungeAt: 0.22, lungeLen: 0.38, lift: true }), aoe_target: sk('fs_ground'),
    projectile: sk('fs_ki'), beam: sk('fs_ki_beam', { end: 0.9 }), dash: sk('ma_meteor', { lunge: 5, lungeAt: 0.3, lungeLen: 0.32, lift: true }), counter: sk('ma_sway', { lunge: -0.4, lungeAt: 0.02, lungeLen: 0.2 }) },
  bow: { melee_arc: sk('bo_swat', { lunge: 0.4, lungeAt: 0.3, lungeLen: 0.2 }), thrust: sk('bo_kick', { lunge: 0.5, lungeAt: 0.2, lungeLen: 0.2 }), aoe_self: sk('bo_spinshot'), aoe_target: sk('sh_arrowfall'),
    projectile: sk('sh_marked'), beam: sk('bo_beam', { end: 0.9 }), dash: sk('bo_dash', { lunge: 5, lungeAt: 0.1, lungeLen: 0.5 }), counter: sk('ma_sway', { lunge: -0.4, lungeAt: 0.02, lungeLen: 0.2 }) },
  caster: { melee_arc: sk('cs_sweep', { lunge: 0.4, lungeAt: 0.36, lungeLen: 0.16 }), thrust: sk('ar_lance', { lunge: 0.5, lungeAt: 0.4, lungeLen: 0.14 }), aoe_self: sk('ar_winter'), aoe_target: sk('ar_bloom'),
    projectile: sk('ar_dart'), beam: sk('ar_beam', { end: 0.9 }), dash: sk('ar_fade', { lunge: 6, lungeAt: 0.28, lungeLen: 0.3 }), counter: sk('cs_ward') },
};
const AIMC = Object.fromEntries(Object.entries(AIM).map(([k, v]) => [k, compilePose(v)]));
const RIDEC = compilePose(RIDE);
const LOWER = new Uint8Array(N); for (let i = 0; i < 6; i++) LOWER[i] = 1; for (let i = LL; i < N; i++) LOWER[i] = 1;

// spring tuning per channel: [omega (rad/s), damping ratio]
const OM = new Float32Array(N), ZE = new Float32Array(N);
const tune = (a, b, w, z) => { for (let i = a; i < b; i++) { OM[i] = w; ZE[i] = z; } };
tune(0, 3, 32, 1); tune(3, 6, 32, 1); tune(SP, NK, 30, 0.9); tune(NK, STAB, 22, 0.85); tune(STAB, SHL, 10, 1); tune(SHL, AL, 24, 0.9);
for (const o of [AL, AR]) { tune(o, o + 3, 36, 0.8); tune(o + 3, o + 4, 40, 0.75); tune(o + 4, o + 7, 30, 0.72); tune(o + 7, o + 8, 18, 1); }
for (const o of [LL, LR]) { tune(o, o + 6, 55, 1); tune(o + 6, o + 7, 38, 1); tune(o + 7, o + 12, 32, 1); }

const GAIT = {
  player: { freq: 1, lean: 1, drop: 0, width: 0, lift: 1, arm: 1, bob: 1, hunch: 0 },
  ghoul: { freq: 1.4, lean: 1, drop: 0.11, width: 0.06, lift: 1.5, arm: 1.2, bob: 1.5, hunch: 1 },
  revenant: { freq: 0.8, lean: 0.3, drop: 0.01, width: 0.05, lift: 0.8, arm: 0.35, bob: 1.6, hunch: 0 },
  wraith: { freq: 0.6, lean: 1, drop: 0, width: 0, lift: 0, arm: 0, bob: 0, hunch: 0 },
};
const FREQ = [[0, 0.8], [0.8, 1.0], [1.6, 1.3], [3.6, 1.62], [5.5, 1.9], [9, 2.3]];
function stepFreq(v) { for (let i = 1; i < FREQ.length; i++) if (v <= FREQ[i][0]) return lerp(FREQ[i - 1][1], FREQ[i][1], (v - FREQ[i - 1][0]) / (FREQ[i][0] - FREQ[i - 1][0])); return FREQ[FREQ.length - 1][1]; }

const FINGERS = ['Index', 'Middle', 'Ring', 'Little'], SEG = ['Proximal', 'Intermediate', 'Distal'], CURL = [70, 85, 60];
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), qh = new THREE.Quaternion(), qi = new THREE.Quaternion(), qf = new THREE.Quaternion(), qt = new THREE.Quaternion();
const eu = new THREE.Euler(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
const qE = (q, x, y, z) => q.setFromEuler(eu.set(x * RAD, y * RAD, z * RAD, 'XYZ'));

export class Rig {
  static EVENTS = Object.fromEntries(Object.entries(ACTIONS).filter(([, a]) => a.ev != null).map(([k, a]) => [k, a.ev]));
  static DURATIONS = Object.fromEntries(Object.entries(ACTIONS).filter(([k]) => k !== 'block_shield').map(([k, a]) => [k, a.dur]));
  static STANCES = Object.keys(STANCES);

  constructor(root, boneNames, opts = {}) {
    this.kind = opts.kind || 'player';
    this.b = {}; this.rest = {};
    for (const [h, n] of Object.entries(boneNames)) {
      const o = root.getObjectByName(n); if (!o) continue;
      this.b[h] = o; this.rest[h] = o.quaternion.clone();
    }
    const hips = this.b.hips;
    this.hipsY = hips.position.y; this.hipsRest = hips.position.clone();
    // leg metrics in hips-parent space
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(hips.parent.matrixWorld).invert();
    const P = (h) => (this.b[h] ? new THREE.Vector3().setFromMatrixPosition(this.b[h].matrixWorld).applyMatrix4(inv) : null);
    const hp = P('hips'), rq = this.rest.hips.clone().invert();
    this.leg = {};
    for (const [s, side] of [['left', 1], ['right', -1]]) {
      const u = P(s + 'UpperLeg'), l = P(s + 'LowerLeg'), f = P(s + 'Foot');
      this.leg[side] = { off: u.clone().sub(hp).applyQuaternion(rq), l1: u.distanceTo(l), l2: l.distanceTo(f), ankle: f, hipY: u.y };
    }
    this.scale = (this.leg[1].l1 + this.leg[1].l2) / 0.79;
    this.fingers = { 1: [], [-1]: [] };
    for (const [s, side] of [['left', 1], ['right', -1]]) {
      for (const f of FINGERS) SEG.forEach((g, i) => { const h = s + f + g; if (this.b[h]) this.fingers[side].push([h, 0, 0, -side * CURL[i]]); });
      [['Metacarpal', 0, -side * 20, 0], ['Proximal', 0, -side * 30, 0], ['Distal', 0, -side * 50, 0]].forEach(([g, x, y, z]) => { const h = s + 'Thumb' + g; if (this.b[h]) this.fingers[side].push([h, x, y, z]); });
    }
    this.gripDone = { 1: -1, [-1]: -1 };

    this.PK = new Float32Array(N); this.B = new Float32Array(N); this.T = new Float32Array(N); this.X = new Float32Array(N); this.V = new Float32Array(N);
    this.ST = new Float32Array(NST); this.ST.set(stanceVec(STANCES.unarmed)); this._st0 = false;
    this.t = Math.random() * 20; this.phase = Math.random(); this.seed = Math.random() * 100; this.lurch = Math.random();
    this.vS = 0; this.acc = 0; this.turnS = 0; this.runK = 0; this.sprK = 0; this.aimS = 0; this.rideS = 0; this.useS = 0; this.airS = 0; this.legW = 0;
    // public state
    this.stance = 'unarmed'; this.aim = 0; this.riding = false;
    this.action = null; this.actionT = 0; this._def = null; this._w = 0; this._time = 0; this._dur = 1; this._out = null; this._wOut = 0; this._outK = 1 / 0.16; this._hold = false;
    // legacy fields (still honoured)
    this.speed = 0; this.run = 0; this.crouch = 0; this.attack = -1; this.hit = 0; this.use = -1; this.dead = 0;
    this._first = true;
  }

  get zombie() { return this.kind !== 'player'; }
  set zombie(v) { if (v && this.kind === 'player') this.kind = 'ghoul'; else if (!v && this.kind === 'ghoul') this.kind = 'player'; }

  // legacy helper (raw euler degrees on a bone)
  set(h, x = 0, y = 0, z = 0, pre = null) {
    const o = this.b[h]; if (!o) return;
    o.quaternion.copy(this.rest[h]).multiply(qE(q1, x, y, z));
    if (pre) o.quaternion.multiply(pre);
  }

  play(name, dur, opts = {}) {
    if (this.action === 'die' && name !== 'z_rise' && !opts.force) return;
    let def = ACTIONS[name]; if (!def) return;
    if (name === 'block' && this.stance === 'sword_shield') def = ACTIONS.block_shield;
    const cur = this.action ? this._def : null;
    this._finish();
    if (def.snap || opts.snap) { this._out = null; this._wOut = 0; this._w = 1; this._snap = true; }
    else if (cur) { // chain: the interrupted action fades out underneath while the new one fades in (no dip to neutral, no snap)
      if (cur.wrap == null) { this._out = cur; this._outT = this._evalT(); this._wOut = this._w; this._outK = 1 / 0.16; } else { this._out = null; this._wOut = 0; }
      this._w = 0;
    } // else: a finished action may still be fading out; keep it so the next step starts from its follow-through
    this.action = name; this._def = def; this._dur = dur || def.dur; this._time = 0; this.actionT = 0; this._hold = opts.hold ?? !!def.hold;
  }
  stop() { if (this.action) { this._finish(); this._out = this._def; this._wOut = this._w; this._outT = this._evalT(); this._outK = 1 / 0.16; this.action = null; this._w = 0; } }
  _evalT() { return this._hold ? this.actionT : Math.min(1, (this._time + LEAD) / this._dur); } // lead compensates spring lag
  _finish() { // unwind full turns (roll / spin) so the springs don't spin back
    const d = this._def; if (!d || d.wrap == null || !this.action) return;
    const i = d.wrap, turns = Math.round(this.X[i] / 360) * 360; this.X[i] -= turns; this.T[i] -= turns;
  }
  snap() { this._snap = true; }

  update(dt, ctx) {
    if (typeof ctx === 'number') ctx = { speed: ctx }; else if (!ctx) ctx = {};
    dt = Math.min(dt, 0.1); this.t += dt;
    const sp = ctx.speed || 0;
    const k = (r) => 1 - Math.exp(-dt * r);
    const v0 = this.vS; this.vS += (sp - this.vS) * k(9);
    if (dt > 0) this.acc += ((this.vS - v0) / dt - this.acc) * k(8);
    this.turnS += ((ctx.turn || 0) - this.turnS) * k(7);
    const v = this.vS;
    this.runK += (sstep(2.3, 3.3, v) - this.runK) * k(8);
    this.sprK += ((ctx.sprint && v > 3 ? 1 : sstep(4.4, 5.3, v)) - this.sprK) * k(6);
    this.aimS += (clamp(this.aim, 0, 1) - this.aimS) * k(11);
    this.rideS += ((this.riding ? 1 : 0) - this.rideS) * k(7);
    this.useS += ((this.use >= 0 ? 1 : 0) - this.useS) * k(10);
    this.airS += ((ctx.grounded === false ? 1 : 0) - this.airS) * k(10);
    this.speed = Math.min(1, v / 1.6); this.run = this.runK;
    const sv = stanceVec(STANCES[this.stance] || STANCES.unarmed), ks = this._first ? 1 : k(8);
    for (let i = 0; i < NST; i++) this.ST[i] += (sv[i] - this.ST[i]) * ks;

    this._base(dt, ctx);
    this._actions(dt);
    this._spring(dt);
    this._apply();
    this._first = false;
  }

  // ------------------------------------------------------------ base layer
  _base(dt, ctx) {
    const B = this.B, t = this.t, v = this.vS, G = GAIT[this.kind] || GAIT.player, S = this.ST, kind = this.kind;
    B.fill(0); B[STAB] = 0.7;
    for (const o of [LL, LR]) for (let i = 7; i < 12; i++) B[o + i] = this.PK[o + i];
    const riding = this.rideS;
    const moveK = sstep(0.04, 0.5, v) * (1 - riding), runK = this.runK, sprK = this.sprK;
    const f = stepFreq(v) * G.freq * (kind === 'ghoul' ? 1 + 0.12 * vnoise(t * 2.3, this.seed) : 1);
    this.phase += f * dt;
    const ph = this.phase, stride = v / f;
    const duty = kind === 'revenant' ? 0.66 : lerp(lerp(0.62, 0.4, runK), 0.33, sprK);
    const half = stride * duty * 0.5, bias = lerp(-0.07, -0.06, runK) * moveK;
    const toeOff = lerp(34, 56, runK), heel = lerp(-17, -3, runK) * (kind === 'ghoul' ? 0.3 : 1);
    const liftH = (lerp(0.075, 0.24, runK) + 0.1 * sprK) * G.lift * clamp(stride / 0.9, 0.3, 1);
    const sway = Math.sin(t * 0.43 + this.seed), sway2 = Math.sin(t * 0.31 + this.seed * 2);
    const idle = 1 - moveK;

    // ---- legs (foot targets; IK happens in _apply)
    if (kind === 'wraith') {
      for (const [o, s] of [[LL, 1], [LR, -1]]) {
        const d = Math.sin(t * 1.3 + s) * 5;
        B[o + 6] = 1; B[o + 7] = 8 + d + v * 2; B[o + 8] = 4; B[o + 9] = 3; B[o + 10] = 24 + d * 1.5 + s * 6 + v * 2; B[o + 11] = 56;
      }
    } else {
      for (const [o, s] of [[LL, 1], [LR, -1]]) {
        const p = frac(ph + (s > 0 ? 0 : 0.5));
        let z, y = 0, pitch;
        if (p < duty) {
          const u = p / duty; z = bias + half - 2 * half * u;
          pitch = heel * Math.max(0, 1 - u / 0.2) + toeOff * sstep(0.55, 1, u);
        } else {
          const u = (p - duty) / (1 - duty), e = u * u * (3 - 2 * u);
          z = lerp(bias - half, bias + half, lerp(e, u, 0.25)) + 0.05 * stride * Math.sin(Math.PI * u) * runK;
          y = liftH * Math.sin(Math.PI * Math.pow(u, 0.72));
          pitch = toeOff * (1 - sstep(0, 0.5, u)) + runK * 22 * Math.sin(Math.PI * u) * (1 - u) + heel * sstep(0.62, 1, u);
        }
        // roll over ball (toe-off) or heel (strike): ankle moves with the pivot
        const th = pitch * RAD;
        if (pitch > 0) { z += 0.11 * (1 - Math.cos(th)) + 0.06 * Math.sin(th); y += 0.11 * Math.sin(th) - 0.06 * (1 - Math.cos(th)); }
        else { z -= 0.06 * Math.sin(-th); y += 0.045 * Math.sin(-th); }
        B[o] = (G.width - 0.03 * runK) * moveK + idle * 0.012 + Math.abs(S[19]) * 0.25;
        B[o + 1] = y * moveK; B[o + 2] = z * moveK;
        B[o + 3] = pitch * moveK; B[o + 4] = lerp(9, 5, moveK) + (s < 0 ? Math.max(0, S[19]) * 160 : Math.max(0, -S[19]) * 160) * idle;
        B[o + 5] = kind === 'ghoul' ? 14 : 2;
      }
      // stagger: right foot back (stag>0) or left foot back (stag<0), other foot forward a little
      { const sg = S[19] * (0.35 + 0.65 * idle); B[LR + 2] -= sg * 0.6; B[LL + 2] += sg * 0.4; }
    }

    // ---- hips
    const reach = Math.abs(bias + half) * moveK, L = 0.79;
    const need = clamp(L - Math.sqrt(Math.max(0.05, 0.985 * 0.985 * L * L - reach * reach)) - 0.012, 0, 0.3);
    const bobW = clamp((need - 0.015) * 0.5, 0.004 * moveK, 0.036) * G.bob, bobA = lerp(bobW, 0.045 * G.bob * moveK * clamp(stride / 1.1, 0.2, 1), runK);
    const c2 = Math.cos(2 * TAU * (ph - runK * duty * 0.5));
    let py = -need * lerp(1, 0.85, runK) - G.drop + lerp(bobW * (1 - c2), -bobA * c2, runK) - S[20];
    if (kind === 'revenant') py -= 0.03 * moveK * Math.exp(-frac(ph * 2) * 7);
    const s1 = Math.sin(TAU * ph), c1 = Math.cos(TAU * ph);
    const lat = lerp(0.028, 0.012, runK) * (kind === 'revenant' ? 1.8 : 1);
    B[H] = lat * Math.sin(TAU * (ph - 0.03)) * moveK + idle * 0.022 * sway;
    B[H + 1] = py + idle * (-0.012 - 0.004 * Math.abs(sway));
    const leanAcc = clamp(this.acc * 1.7, -9, 11) * (kind === 'revenant' ? 0.3 : 1);
    let lean = (lerp(3, 10, runK) + 9 * sprK) * moveK * G.lean + leanAcc;
    B[H + 2] = idle * 0.006 * sway2 - 0.004 * leanAcc;
    const bank = clamp(-this.turnS * (1.6 + v * 1.5), -15, 15);
    const pelY = -lerp(6, 9, runK) * c1 * moveK, pelZ = lerp(3.5, 2, runK) * s1 * moveK * (kind === 'revenant' ? 1.6 : 1);
    B[H + 3] = lean * 0.4; B[H + 4] = pelY + S[18]; B[H + 5] = pelZ + bank * 0.35 + idle * 1.6 * sway;
    // ---- spine: counter-rotate shoulders against pelvis, breathe
    const br = Math.sin(t * (1.7 + runK * 2.4 + (kind === 'revenant' ? -0.6 : 0))), brA = 1 + runK * 1.4 + (kind === 'revenant' ? 1.2 : 0);
    const cnt = kind === 'revenant' ? 0.35 : 1;
    B[SP] = lean * 0.3 + br * 0.5 * brA; B[SP + 1] = -pelY * 0.75 * cnt - S[18] * 0.35; B[SP + 2] = -pelZ * 0.9 * cnt + bank * 0.3 - idle * 1.2 * sway;
    B[CH] = lean * 0.2 + br * 0.9 * brA; B[CH + 1] = -pelY * 0.85 * cnt - S[18] * 0.25; B[CH + 2] = -pelZ * 0.3 * cnt + bank * 0.2;
    B[UC] = lean * 0.1 + br * 0.5 * brA; B[UC + 1] = -pelY * 0.4 * cnt;
    B[SHL] = B[SHR] = 1.5 + br * 1.2 * brA;
    // ---- head: glance around when idle, look into turns
    const gi = Math.floor(t / 4.3 + this.seed), gp = frac(t / 4.3 + this.seed);
    const glance = (hash(gi) > 0.45 ? (hash(gi + 9) * 2 - 1) * 34 : 0) * sstep(0, 0.12, gp) * (1 - sstep(0.4, 0.55, gp)) * idle;
    const lookT = clamp(this.turnS * 9, -28, 28);
    B[NK + 1] = glance * 0.4 + lookT * 0.4 - S[18] * 0.2; B[HD + 1] = glance * 0.6 + lookT * 0.6 - S[18] * 0.2;
    B[HD] = -2 + idle * 1.5 * sway2 + Math.abs(glance) * 0.08 - sprK * 4; B[NK] = bobA * 60 * c2 * (1 - runK);

    // ---- arms: stance pose + gait swing with lagging forearm
    const armA = (lerp(20, 34, runK) + 12 * sprK) * moveK * G.arm * clamp(stride / 1.0, 0.35, 1.1);
    for (const [o, s, so, sw] of [[AL, 1, 0, S[16]], [AR, -1, 8, S[17]]]) {
      const k = sw * (1 - this.aimS * 0.85);
      const c = Math.cos(TAU * (ph - 0.035)) * s, cl = Math.cos(TAU * (ph - 0.1)) * s;
      const runBend = (runK * 62 + sprK * 14) * moveK * k;
      B[o] = S[so] + armA * c * k * (1 + 0.25 * sprK) - runK * 6 * k * moveK + idle * 0.8 * sway * s;
      B[o + 1] = S[so + 1] + br * 0.5 + runK * 3 * k; B[o + 2] = S[so + 2] + runBend * 0.25;
      B[o + 3] = S[so + 3] + runBend + (-cl * armA * 0.5 + armA * 0.35) * k + idle * 1.2 * sway2;
      B[o + 4] = S[so + 4]; B[o + 5] = S[so + 5]; B[o + 6] = S[so + 6] + cl * armA * 0.25 * k;
      B[o + 7] = lerp(S[so + 7], Math.max(S[so + 7], 0.75), runK * moveK);
    }

    // ---- creature flavours
    if (kind === 'ghoul') {
      const n1 = vnoise(t * 7, this.seed + 1), n2 = vnoise(t * 9, this.seed + 2), n3 = vnoise(t * 5, this.seed + 3);
      const tw = Math.pow(Math.max(0, vnoise(t * 3.1, this.seed + 4)), 3) * 4; // sparse hard twitches
      B[H + 3] += 16; B[SP] += 16 + n1 * 3; B[CH] += 12; B[UC] += 6; B[NK] += -16; B[HD] += -20 + n2 * 6 + tw * 14; B[STAB] = 0.15;
      B[HD + 1] += n3 * 14 + tw * 30 * (hash(Math.floor(t)) - 0.5); B[HD + 2] += 14 * Math.sin(t * 0.9 + this.seed) + tw * 20;
      B[SP + 2] += 5 * Math.sin(t * 0.7 + this.lurch * 6) + n1 * 3; B[SHL] += 10 + tw * 8; B[SHR] += 8;
      for (const [o, s] of [[AL, 1], [AR, -1]]) {
        const c = Math.cos(TAU * (ph - 0.05)) * s, n = vnoise(t * 8, this.seed + 5 + s);
        B[o] = -34 + 26 * c * moveK + n * 8 + tw * -20 * (s > 0 ? 1 : 0); B[o + 1] = 20 + n * 4; B[o + 2] = 30; B[o + 3] = 62 - 20 * c * moveK + n * 12 + tw * 20;
        B[o + 6] = -34 + n * 10; B[o + 7] = 0.5 + 0.2 * n;
      }
    } else if (kind === 'revenant') {
      B[SP] -= 3; B[CH] -= 4; B[SP + 2] += pelZ * 1.6; B[HD] += 6; B[STAB] = 0.35;
      for (const [o, s] of [[AL, 1], [AR, -1]]) { B[o + 1] += 12; B[o + 3] += 12; B[o + 7] = Math.max(B[o + 7], 0.8); B[o + 2] -= 6; void s; }
      B[SHL] += 4; B[SHR] += 4;
    } else if (kind === 'wraith') {
      const hov = Math.sin(t * 1.6 + this.seed);
      B[H + 1] = 0.14 + 0.05 * hov; B[H] = 0.03 * Math.sin(t * 0.7 + this.seed); B[H + 3] = 4 + v * 3 + leanAcc; B[H + 5] = bank * 0.5 + 2 * Math.sin(t * 0.8);
      B[SP] = 4 + v; B[CH] = 3 + 2 * hov; B[HD] = -8 - v * 3; B[STAB] = 0.2; B[HD + 2] = 6 * Math.sin(t * 0.6);
      for (const [o, s] of [[AL, 1], [AR, -1]]) {
        const d = Math.sin(t * 1.1 + s * 1.3 + this.seed), d2 = Math.sin(t * 0.77 + s);
        B[o] = -16 + 12 * d + v * 6; B[o + 1] = 34 + 10 * d2; B[o + 2] = 10; B[o + 3] = 28 + 12 * d2; B[o + 6] = -24 + 10 * d; B[o + 7] = 0.15;
      }
    }

    // ---- legacy crouch / use / hit / airborne
    const cr = this.crouch;
    if (cr > 0.001) { B[H + 1] -= 0.3 * cr; B[H + 3] += 12 * cr; B[SP] += 10 * cr; B[CH] += 6 * cr; B[HD] -= 4 * cr; B[AL + 3] += 26 * cr; B[AR + 3] += 26 * cr; B[AL] -= 14 * cr; B[AR] -= 14 * cr; }
    if (this.useS > 0.001) { const u = this.useS, w = Math.sin(t * 9) * 5; this._mixArm(AR, [-52 + w, 4, 44, 96, 0, 0, 0, 0.5], u); this._mixArm(AL, [-40 - w, 6, 40, 84, 0, 0, 0, 0.5], u); B[HD] += 12 * u; }
    if (this.hit > 0) { this.hit = Math.max(0, this.hit - dt * 4); const h = this.hit * this.hit; B[SP] -= 16 * h; B[CH] -= 6 * h; B[HD] -= 10 * h; B[H + 2] -= 0.05 * h; B[SHL] += 8 * h; B[SHR] += 8 * h; }
    if (this.airS > 0.001) { const a = this.airS; B[LL + 1] += 0.1 * a; B[LR + 1] += 0.16 * a; B[LL + 3] += 26 * a; B[LR + 3] += 30 * a; B[AL + 1] += 26 * a; B[AR + 1] += 26 * a; B[AL + 3] += 20 * a; B[AR + 3] += 20 * a; }

    // ---- aim blend (stance specific)
    if (this.aimS > 0.001) this._mix(AIMC[this.stance] || AIMC.unarmed, this.aimS, 1 - moveK * 0.8);
    // ---- riding
    if (riding > 0.001) {
      this._mix(RIDEC, riding, 1);
      const gf = 1.3 + 0.28 * v, gp2 = this.t * gf * TAU, amp = clamp(v / 6, 0, 1), g1 = Math.sin(gp2), g2 = Math.sin(gp2 - 0.9);
      const idleB = (1 - amp) * Math.sin(t * 1.8);
      B[H + 1] += (0.045 * amp * g1 + 0.004 * idleB) * riding; B[H + 3] += (-7 * amp * g2 + 8 * amp) * riding; B[SP] += (6 * amp * g2 + 4 * amp) * riding; B[CH] += 3 * amp * Math.sin(gp2 - 1.6) * riding;
      for (const o of [AL, AR]) { B[o] += 9 * amp * g2 * riding; B[o + 3] += -12 * amp * g2 * riding; }
      for (const o of [LL, LR]) { B[o + 10] += 8 * amp * g1 * riding; B[o + 7] += 4 * amp * g1 * riding; }
      B[HD] += -4 * amp;
    }
  }
  _mixArm(o, a, w) { const B = this.B; for (let i = 0; i < 8; i++) B[o + i] += (a[i] - B[o + i]) * w; }
  _mix(P, w, lowerW) { const B = this.B; for (let i = 0; i < N; i++) { const p = P[i]; if (p === p) B[i] += (p - B[i]) * w * (LOWER[i] ? lowerW : 1); } }

  // ------------------------------------------------------------ action layer
  _eval(def, t, w, lowerW) {
    const K = def.k, T = this.T; let i = 0;
    while (i < K.length - 2 && t >= K[i + 1].t) i++;
    const a = K[i], b = K[Math.min(i + 1, K.length - 1)];
    const u = b.t > a.t ? b.e(clamp((t - a.t) / (b.t - a.t), 0, 1)) : 1;
    for (let c = 0; c < N; c++) {
      let x = a.p[c], y = b.p[c]; const xn = x !== x, yn = y !== y;
      if (xn && yn) continue;
      const base = T[c]; if (xn) x = base; if (yn) y = base;
      T[c] = base + (x + (y - x) * u - base) * w * (LOWER[c] ? lowerW : 1);
    }
    if (def.fn) def.fn(this, t, T, w);
  }
  _actions(dt) {
    const T = this.T; T.set(this.B);
    const still = 1 - sstep(0.15, 0.9, this.vS);
    const lw = (d) => (d.lower === 'full' ? 1 : d.lower === 'none' ? 0 : still);
    // fading-out previous action
    if (this._out) { this._wOut -= dt * this._outK; if (this._wOut <= 0) this._out = null; else this._eval(this._out, this._outT, sstep(0, 1, this._wOut), lw(this._out)); }
    if (this.action) {
      const d = this._def;
      this._time += dt; this.actionT = Math.min(1, this._time / this._dur);
      this._w = Math.min(1, this._w + dt / 0.07);
      this._eval(d, this._evalT(), this._w, lw(d));
      if (this.actionT >= 1 && !this._hold) {
        this._finish();
        if (d.wrap == null) { this._out = d; this._outT = 1; this._wOut = 1; this._outK = 1 / (d.out || 0.16); } else this._out = null;
        this.action = null; this._w = 0;
      }
    } else if (this.attack >= 0) { // legacy externally-driven attack 0..1
      const d = this.kind === 'player' ? ACTIONS.slash1 : ACTIONS.z_attack;
      this._eval(d, clamp(this.attack, 0, 1), 1, lw(d));
    }
  }

  _spring(dt) {
    const X = this.X, V = this.V, T = this.T;
    if (this._first || this._snap) { X.set(T); V.fill(0); this._snap = false; return; }
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, boost = 1 + 0.5 * this._w;
    for (let s = 0; s < n; s++) for (let i = 0; i < N; i++) {
      const w = OM[i] * boost; V[i] += (w * w * (T[i] - X[i]) - 2 * ZE[i] * w * V[i]) * h; X[i] += V[i] * h;
    }
  }

  // ------------------------------------------------------------ bones
  _apply() {
    const X = this.X, b = this.b, R = this.rest, sc = this.scale;
    const hips = b.hips;
    hips.position.set(this.hipsRest.x + X[H] * sc, this.hipsY + X[H + 1] * sc, this.hipsRest.z + X[H + 2] * sc);
    qE(qh, X[H + 3], X[H + 4], X[H + 5]); hips.quaternion.copy(R.hips).multiply(qh);
    this.set('spine', X[SP], X[SP + 1], X[SP + 2]);
    if (b.upperChest) { this.set('chest', X[CH], X[CH + 1], X[CH + 2]); this.set('upperChest', X[UC], X[UC + 1], X[UC + 2]); }
    else this.set('chest', X[CH] + X[UC], X[CH + 1] + X[UC + 1], X[CH + 2] + X[UC + 2]);
    // head stabilisation: cancel part of the torso pitch / yaw / roll
    const st = X[STAB];
    const w180 = (a) => a - Math.round(a / 360) * 360;
    const px = w180(X[H + 3]) + X[SP] + X[CH] + X[UC], pyw = w180(X[H + 4]) + X[SP + 1] + X[CH + 1] + X[UC + 1], pz = X[H + 5] + X[SP + 2] + X[CH + 2] + X[UC + 2];
    this.set('neck', X[NK] - st * 0.4 * px, X[NK + 1] - st * 0.4 * pyw, X[NK + 2] - st * 0.45 * pz);
    this.set('head', X[HD] - st * 0.5 * px, X[HD + 1] - st * 0.5 * pyw, X[HD + 2] - st * 0.45 * pz);
    this.set('leftShoulder', 0, -X[SHL + 1], X[SHL]); this.set('rightShoulder', 0, X[SHR + 1], -X[SHR]);
    this._arm(1, AL, 'left'); this._arm(-1, AR, 'right');
    this._leg(1, LL, 'left'); this._leg(-1, LR, 'right');
  }

  _arm(s, o, n) {
    const X = this.X, b = this.b, R = this.rest;
    const ua = b[n + 'UpperArm']; if (!ua) return;
    q1.setFromAxisAngle(AX, X[o] * RAD); q2.setFromAxisAngle(AY, -s * X[o + 2] * RAD); q3.setFromAxisAngle(AZ, -s * (90 - X[o + 1]) * RAD);
    ua.quaternion.copy(R[n + 'UpperArm']).multiply(q1).multiply(q2).multiply(q3);
    const la = b[n + 'LowerArm']; if (la) { q1.setFromAxisAngle(AY, -s * Math.max(0, X[o + 3]) * RAD); la.quaternion.copy(R[n + 'LowerArm']).multiply(q1); }
    const hd = b[n + 'Hand']; if (hd) { qE(q1, X[o + 4], s * X[o + 5], s * X[o + 6]); hd.quaternion.copy(R[n + 'Hand']).multiply(q1); }
    const g = clamp(X[o + 7], 0, 1);
    if (Math.abs(g - this.gripDone[s]) > 0.01) {
      this.gripDone[s] = g;
      for (const [h, x, y, z] of this.fingers[s]) { qE(q1, x * g, y * g, z * g); b[h].quaternion.copy(R[h]).multiply(q1); }
    }
  }

  _leg(s, o, n) {
    const X = this.X, b = this.b, R = this.rest, sc = this.scale, m = this.leg[s];
    const ul = b[n + 'UpperLeg'], ll = b[n + 'LowerLeg'], ft = b[n + 'Foot']; if (!ul || !ll) return;
    const fk = clamp(X[o + 6], 0, 1), hips = b.hips;
    let ikx = 0, ikz = 0, ika = 0, ikk = 0;
    if (fk < 0.999) {
      // ankle target relative to the hip joint, in pelvis space
      v1.copy(m.off).applyQuaternion(hips.quaternion).add(hips.position);
      v2.set(m.ankle.x + s * X[o] * sc, m.ankle.y + Math.max(0, X[o + 1]) * sc, m.ankle.z + X[o + 2] * sc).sub(v1);
      qi.copy(hips.quaternion).invert(); v2.applyQuaternion(qi);
      const Lm = m.l1 + m.l2; let d = v2.length(); const d0 = d;
      const soft = 0.975 * Lm, top = Lm * 0.9995; if (d > soft) d = soft + (top - soft) * (1 - Math.exp(-(d - soft) / (top - soft)));
      d = Math.max(d, Lm * 0.12);
      ikk = Math.PI - Math.acos(clamp((m.l1 * m.l1 + m.l2 * m.l2 - d * d) / (2 * m.l1 * m.l2), -1, 1));
      ika = Math.acos(clamp((m.l1 * m.l1 + d * d - m.l2 * m.l2) / (2 * m.l1 * d), -1, 1));
      ikx = Math.atan2(-v2.z, -v2.y); ikz = Math.asin(clamp(v2.x / Math.max(d0, 1e-4), -1, 1));
      q1.setFromAxisAngle(AX, ikx); q2.setFromAxisAngle(AZ, ikz); q1.multiply(q2);
      q2.setFromAxisAngle(AY, s * X[o + 5] * RAD); q1.multiply(q2); q2.setFromAxisAngle(AX, -ika); q1.multiply(q2);
      q2.setFromAxisAngle(AX, ikk);
      // foot: world-space pitch / yaw
      qf.setFromAxisAngle(AY, s * X[o + 4] * RAD); q3.setFromAxisAngle(AX, X[o + 3] * RAD); qf.multiply(q3);
      qt.copy(hips.quaternion).multiply(q1).multiply(q2).invert(); q3.copy(qt).multiply(qf);
    }
    if (fk > 0.001) {
      qE(qt, X[o + 7], s * X[o + 8], s * X[o + 9]); if (fk < 0.999) q1.slerp(qt, fk); else q1.copy(qt);
      qt.setFromAxisAngle(AX, Math.max(0, X[o + 10]) * RAD); if (fk < 0.999) q2.slerp(qt, fk); else q2.copy(qt);
      qt.setFromAxisAngle(AX, X[o + 11] * RAD); if (fk < 0.999) q3.slerp(qt, fk); else q3.copy(qt);
    } else if (this.T[o + 6] < 0.001) {
      // keep the FK channels parked on the IK solution so IK->FK blends start from the current pose
      const V = this.V; X[o + 7] = (ikx - ika) * DEG; X[o + 8] = X[o + 5]; X[o + 9] = s * ikz * DEG; X[o + 10] = ikk * DEG;
      X[o + 11] = X[o + 3] - X[o + 7] - X[o + 10] - X[H + 3]; for (let i = 7; i < 12; i++) { V[o + i] = 0; this.PK[o + i] = X[o + i]; }
    }
    ul.quaternion.copy(R[n + 'UpperLeg']).multiply(q1); ll.quaternion.copy(R[n + 'LowerLeg']).multiply(q2);
    if (ft) ft.quaternion.copy(R[n + 'Foot']).multiply(q3);
  }
}

export const RigLib = { ACTIONS, STANCES, AIM, COMBOS, BOSS_MOVES, SKILL_ANIMS, SKILL_ANIMS_BY_WEAPON, compilePose, EASE };
