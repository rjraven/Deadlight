# Code-only painted pixel textures for Wickhollow. Seamless 128px, one shared palette style.
# Usage: python tools/gen_textures.py   -> writes public/assets/tex/*.png
import numpy as np, os, sys
from PIL import Image

N = 128
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'tex')
BAYER = (np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) + 0.5) / 16 - 0.5
YY, XX = np.mgrid[0:N, 0:N].astype(float)

def hx(s): s = s.lstrip('#'); return np.array([int(s[i:i + 2], 16) for i in (0, 2, 4)], float)

def ramp(*cols): return np.stack([hx(c) for c in cols])

def noise(period, seed, n=N):
    """Tileable value noise, smooth (cosine) interpolation."""
    r = np.random.default_rng(seed).random((period, period))
    f = np.arange(n) * period / n; i0 = np.floor(f).astype(int); t = f - i0; t = (1 - np.cos(t * np.pi)) / 2; i1 = (i0 + 1) % period
    a = r[i0][:, i0] * (1 - t)[None, :] + r[i0][:, i1] * t[None, :]
    b = r[i1][:, i0] * (1 - t)[None, :] + r[i1][:, i1] * t[None, :]
    return a * (1 - t)[:, None] + b * t[:, None]

def fbm(seed, base=4, oct=4, n=N):
    v = np.zeros((n, n)); amp = 1; tot = 0
    for o in range(oct): v += noise(base * 2 ** o, seed + o * 17, n) * amp; tot += amp; amp *= 0.5
    return v / tot

def voronoi(pts, n=N):
    """Wrapped voronoi: returns nearest index, F1, F2, offset vectors to nearest centre."""
    best = np.full((n, n), 1e9); second = np.full((n, n), 1e9); idx = np.zeros((n, n), int); dxs = np.zeros((n, n)); dys = np.zeros((n, n))
    for k, (px, py, sx, sy) in enumerate(pts):
        dx = (XX - px + n / 2) % n - n / 2; dy = (YY - py + n / 2) % n - n / 2
        d = np.sqrt((dx / sx) ** 2 + (dy / sy) ** 2)
        closer = d < best
        second = np.where(closer, best, np.minimum(second, d)); idx = np.where(closer, k, idx)
        dxs = np.where(closer, dx, dxs); dys = np.where(closer, dy, dys); best = np.minimum(best, d)
    return idx, best, second, dxs, dys

def paint(t, pal, dither=1.0):
    """Map a value field 0..1 onto a palette ramp with ordered dithering -> RGB uint8."""
    k = len(pal); b = np.tile(BAYER, (N // 4, N // 4))
    i = np.clip(np.floor(np.clip(t, 0, 0.999) * k + b * dither), 0, k - 1).astype(int)
    return pal[i]

def save(name, rgb): Image.fromarray(rgb.astype(np.uint8)).save(os.path.join(OUT, name + '.png')); print('wrote', name)

def strokes(t, rng, count, length, val, angle=None, width=1, jitter=0.4):
    """Short painterly strokes added onto a value field (wrapping)."""
    for _ in range(count):
        x, y = rng.random() * N, rng.random() * N; a = angle if angle is not None else rng.random() * np.pi
        a += (rng.random() - 0.5) * jitter; L = length * (0.6 + rng.random() * 0.8); v = val + (rng.random() - 0.5) * 0.1
        for s in np.linspace(0, L, int(L * 2) + 1):
            for w in range(width):
                xi = int(x + np.cos(a) * s + w * np.sin(a)) % N; yi = int(y + np.sin(a) * s) % N; t[yi, xi] = v
    return t

# Shared palette style: shadows lean violet, lights lean warm (matches the night grade).
PAL = {
    'grass': ramp('#1f3330', '#27443a', '#2f5640', '#3c6a44', '#4f7f48', '#6a9450', '#8aaa5c'),
    'dirt': ramp('#3a2a2c', '#4d3833', '#62483a', '#775a44', '#8c6d52', '#a48463'),
    'cobble': ramp('#2a2433', '#3b3542', '#4f4954', '#655e66', '#7c757a', '#958d8c', '#aea597'),
    'stone': ramp('#2e2b38', '#423e4b', '#58535e', '#6f6a72', '#878187', '#a19a9b', '#bab2ab'),
    'roof': ramp('#2b1a26', '#45222a', '#5f2d2e', '#7a3b33', '#93503b', '#ab6747', '#c08258'),
    'thatch': ramp('#3b2c2a', '#57412f', '#735634', '#8f6d3c', '#a88648', '#c2a05a', '#d8bb72'),
    'planks': ramp('#2e1f22', '#432d29', '#5a3c30', '#714c38', '#895f42', '#a1744f'),
    'plaster': ramp('#6f6670', '#8a8183', '#a49b95', '#bcb2a6', '#d2c7b5', '#e3d8c2'),
    'beam': ramp('#231a1e', '#33252a', '#453232', '#58403b'),
}

def grass(seed=1):
    rng = np.random.default_rng(seed)
    t = 0.25 + fbm(seed, 4, 4) * 0.45 + (fbm(seed + 5, 2, 2) - 0.5) * 0.25
    t = strokes(t, rng, 520, 3, 0.78, angle=-np.pi / 2 - 0.25, jitter=0.7)   # light blades
    t = strokes(t, rng, 380, 3, 0.18, angle=-np.pi / 2 - 0.25, jitter=0.7)   # dark blades
    rgb = paint(t, PAL['grass'])
    for _ in range(18):  # tiny flowers
        x, y = rng.integers(0, N, 2); c = hx(['#e8d878', '#d8e0f0', '#c890d8', '#e8a0a0'][rng.integers(0, 4)])
        rgb[y, x] = c; rgb[(y + 1) % N, x] = PAL['grass'][1]
    return rgb

def dirt(seed=2):
    rng = np.random.default_rng(seed)
    t = 0.3 + fbm(seed, 4, 4) * 0.45
    ruts = np.sin(XX / N * 2 * np.pi * 2 + fbm(seed + 3, 3, 2) * 3) ; t -= np.clip(ruts - 0.85, 0, 1) * 1.6 * fbm(seed + 8, 3, 2)  # cart ruts
    t = strokes(t, rng, 160, 4, 0.75, angle=np.pi / 2, jitter=0.5)
    for _ in range(70):  # pebbles: light top, dark bottom
        x, y = rng.integers(0, N, 2); t[y % N, x % N] = 0.95; t[(y + 1) % N, x % N] = 0.08
    return paint(t, PAL['dirt'])

def cells(seed, nx, ny, jit, squash=1.0, rows=False):
    rng = np.random.default_rng(seed); pts = []
    for j in range(ny):
        for i in range(nx):
            ox = 0.5 if rows and j % 2 else 0
            pts.append((((i + ox + 0.5 + (rng.random() - 0.5) * jit) * N / nx) % N, ((j + 0.5 + (rng.random() - 0.5) * jit) * N / ny) % N, squash * (0.85 + rng.random() * 0.3), 1.0))
    return pts, rng

def stoneish(seed, nx, ny, jit, pal, gap=1.4, rows=False, squash=1.0, moss=0.0):
    pts, rng = cells(seed, nx, ny, jit, squash, rows)
    idx, f1, f2, dx, dy = voronoi(pts)
    edge = f2 - f1; r = N / max(nx, ny) * 0.5
    shade = np.array([rng.random() for _ in pts])[idx] * 0.25
    bevel = np.clip(-(dx + dy) / (r * 1.6), -1, 1) * 0.22           # light from upper-left
    t = 0.42 + shade + bevel + (fbm(seed + 9, 8, 3) - 0.5) * 0.25
    t = np.where(edge < gap, 0.02, t)                                  # mortar gap
    t = np.where((edge >= gap) & (edge < gap + 1.2) & (dx + dy > 0), t - 0.18, t)   # lower-right rim shadow
    rgb = paint(t, pal)
    if moss:
        m = (fbm(seed + 21, 4, 3) > 1 - moss) & (edge < gap + 2.5)
        rgb[m] = paint(0.45 + fbm(seed + 4, 16, 2) * 0.4, PAL['grass'])[m]
    return rgb

def roof(seed=5):
    rng = np.random.default_rng(seed); rows = 8; h = N // rows; t = np.zeros((N, N))
    for j in range(rows):
        cols = 8; w = N // cols; off = (w // 2) * (j % 2)
        for i in range(cols):
            v = 0.4 + rng.random() * 0.25
            for y in range(h):
                for x in range(w):
                    X = (i * w + x + off) % N; Y = j * h + y
                    fy = y / h; fx = abs(x / w - 0.5) * 2
                    val = v + 0.25 * (1 - fy) - 0.35 * max(0, fy - 0.75) * 4 * (fx < 0.92)   # top light, bottom lip shadow
                    if x == 0 or fx > 0.94: val = 0.05
                    t[Y, X] = val
    t += (fbm(seed, 8, 3) - 0.5) * 0.2
    rgb = paint(t, PAL['roof'])
    m = (fbm(seed + 3, 4, 3) > 0.68)
    rgb[m] = paint(0.3 + fbm(seed + 7, 16, 2) * 0.5, PAL['grass'])[m]   # moss patches
    return rgb

def thatch(seed=6):
    rng = np.random.default_rng(seed); rows = 4; h = N // rows; t = np.zeros((N, N))
    strand = noise(64, seed, N)[0]  # per-column variation
    for y in range(N):
        fy = (y % h) / h
        t[y] = 0.35 + 0.45 * (1 - fy) ** 0.8 - 0.3 * (fy > 0.86)
    t += (np.tile(np.random.default_rng(seed).random(N), (N, 1)) - 0.5) * 0.35 * (0.5 + strand)
    t += (noise(8, seed + 2)[:, :] - 0.5) * 0.2
    t = strokes(t, rng, 260, 6, 0.95, angle=np.pi / 2, jitter=0.15)
    t = strokes(t, rng, 200, 5, 0.1, angle=np.pi / 2, jitter=0.15)
    return paint(t, PAL['thatch'])

def planks(seed=7):
    rng = np.random.default_rng(seed); rows = 8; h = N // rows; t = np.zeros((N, N))
    grain = noise(4, seed, N)
    for j in range(rows):
        x = int(rng.random() * N); v = 0.35 + rng.random() * 0.3
        while x < N + N:
            L = int(N * (0.4 + rng.random() * 0.6))
            for k in range(L):
                X = (x + k) % N
                for y in range(h):
                    g = np.sin((y + grain[j * h + y, X] * 9) * 1.9) * 0.08
                    val = v + g + (0.1 if y == 1 else 0) - (0.25 if y == h - 2 else 0)
                    if y == h - 1: val = 0.03
                    t[j * h + y, X] = val
            t[j * h:(j + 1) * h - 1, x % N] = 0.05  # butt joint
            t[j * h + 3, (x + 3) % N] = 0.02; t[j * h + 3, (x + L - 4) % N] = 0.02  # nails
            v = 0.35 + rng.random() * 0.3; x += L
    t += (fbm(seed + 1, 8, 2) - 0.5) * 0.15
    return paint(t, PAL['planks'])

def timber(seed=8):
    """Half-timbered wall: plaster panels framed by dark beams with braces (tiles horizontally and vertically)."""
    t = 0.45 + fbm(seed, 4, 4) * 0.35 + (fbm(seed + 3, 16, 2) - 0.5) * 0.15
    stain = fbm(seed + 5, 2, 3); t -= np.clip(stain - 0.6, 0, 1) * 0.8
    rgb = paint(t, PAL['plaster'])
    bt = 0.35 + fbm(seed + 9, 8, 2) * 0.5 + np.sin(YY * 0.9 + noise(4, seed)[:, :] * 6) * 0.08
    beam = paint(bt, PAL['beam'])
    w = 9; m = np.zeros((N, N), bool)
    m |= (XX < w / 2) | (XX >= N - w / 2)        # posts (wrap = one shared post)
    m |= (YY < w / 2) | (YY >= N - w / 2)        # sill/top rail
    m |= (np.abs(YY - N / 2) < w / 2 - 1)        # mid rail
    for s in (1, -1):                            # braces in the lower half
        d = np.abs((YY - N / 2) - s * (XX - N / 2) * 1.0 - (0 if s == 1 else 0)) / np.sqrt(2)
        m |= (d < w / 2 - 1) & (YY > N / 2) & (np.abs(XX - N / 2) < N / 2 - w)
    edge = m & ~np.roll(m, 1, 0); rgb[m] = beam[m]; rgb[edge] = PAL['beam'][3]          # top highlight
    sh = ~m & np.roll(m, 1, 0); rgb[sh] = (rgb[sh] * 0.72)                               # shadow under beams
    return rgb

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    save('grass', grass()); save('dirt', dirt())
    save('cobble', stoneish(3, 6, 6, 0.7, PAL['cobble'], gap=1.3, moss=0.12))
    save('stone', stoneish(4, 4, 8, 0.25, PAL['stone'], gap=1.5, rows=True, squash=2.2, moss=0.08))
    save('roof', roof()); save('thatch', thatch()); save('planks', planks()); save('timber', timber())
