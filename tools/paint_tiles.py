# Painted-village tile pipeline (Google Flow / Nano Banana Pro).
#   compose I J        -> art_src/paint/guide_I_J_comp.jpg : guide with already-painted neighbours pasted into the overlap
#   process I J RAW    -> public/assets/paint/tile_I_J.png  : aligned to the guide, colour-matched to painted neighbours
# Tiles are padded by MARGIN on every side, so neighbouring images share a 2*MARGIN strip (no cut edges).
import sys, os, json, numpy as np
from PIL import Image, ImageOps, ImageEnhance, ImageFilter

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
GUIDES = os.environ.get('GUIDES', os.path.join(ROOT, 'art_src', 'guides'))
OUT = os.path.join(ROOT, 'public', 'assets', 'paint')
COMP = os.environ.get('COMP', os.path.join(ROOT, 'art_src', 'paint'))
S, MARGIN = 1024, 0.15
UNIT = S / (1 + 2 * MARGIN)  # pixels per tile step

def load(p): return np.asarray(Image.open(p).convert('RGB').resize((S, S), Image.LANCZOS), dtype=np.float32)

def guide(i, j):
    im = Image.open(os.path.join(GUIDES, f'guide_{i}_{j}.png')).convert('RGB')
    if np.asarray(im.convert('L')).mean() < 90:  # old night-lit guides need lifting; daylight guides are used as-is
        im = ImageOps.autocontrast(im, cutoff=0.5); im = ImageEnhance.Brightness(im).enhance(1.25); im = ImageEnhance.Color(im).enhance(0.9)
    return np.asarray(im.resize((S, S)), dtype=np.float32)

def painted():
    out = {}
    for f in os.listdir(OUT) if os.path.isdir(OUT) else []:
        if f.startswith('tile_') and f.endswith('.png'): a, b = map(int, f[5:-4].split('_')); out[(a, b)] = os.path.join(OUT, f)
    return out

def neighbour_region(i, j, a, b):
    """Slices mapping neighbour (a,b) pixels into tile (i,j) pixel space (x' = x + (i-a)*UNIT, y' = y - (j-b)*UNIT)."""
    ox, oy = int(round((i - a) * UNIT)), int(round(-(j - b) * UNIT))
    x0, x1 = max(0, -ox), min(S, S - ox); y0, y1 = max(0, -oy), min(S, S - oy)
    if x0 >= x1 or y0 >= y1: return None
    return (slice(y0, y1), slice(x0, x1)), (slice(y0 + oy, y1 + oy), slice(x0 + ox, x1 + ox))

ROAD_LIMIT = 0.25  # calibrated on accepted tiles
RAMP = 70  # px over which a neighbour strip fades out at its inner edge

def border_dist(src):
    """Distance (px) of each pixel of a neighbour slice to that neighbour image's own border."""
    ys = np.arange(src[0].start, src[0].stop)[:, None]; xs = np.arange(src[1].start, src[1].stop)[None, :]
    return np.minimum(np.minimum(ys, S - 1 - ys), np.minimum(xs, S - 1 - xs)).astype(np.float32)

def blend_neighbours(img, i, j, ramp, mask=None):
    """Blend painted neighbours into img over the shared strips; weight fades to 0 at the strip's inner edge."""
    for (a, b), path in painted().items():
        if (a, b) == (i, j) or max(abs(a - i), abs(b - j)) != 1: continue
        r = neighbour_region(i, j, a, b)
        if not r: continue
        dst, src = r; w = np.clip(border_dist(src) / ramp, 0, 1)[..., None]
        img[dst] = img[dst] * (1 - w) + load(path)[src] * w
        if mask is not None: mask[dst] |= w[..., 0] > 0.5
    return img

def compose(i, j):
    g = guide(i, j); mask = np.zeros((S, S), bool); g = blend_neighbours(g, i, j, RAMP, mask)
    os.makedirs(COMP, exist_ok=True); p = os.path.join(COMP, f'guide_{i}_{j}_comp.jpg')
    Image.fromarray(g.clip(0, 255).astype(np.uint8)).save(p, quality=93); print('composite', p, 'painted share', round(mask.mean(), 3)); return p

def edges(a):
    gray = Image.fromarray(a.astype(np.uint8)).convert('L').resize((512, 512)).filter(ImageFilter.FIND_EDGES)
    e = np.asarray(gray, np.float32); return (e - e.mean()) / (e.std() + 1e-6)

def align(raw, ref):
    A, B = np.fft.fft2(edges(ref)), np.fft.fft2(edges(raw)); R = A * np.conj(B); R /= np.abs(R) + 1e-9
    c = np.real(np.fft.ifft2(R)); y, x = np.unravel_index(np.argmax(c), c.shape)
    if y > 256: y -= 512
    if x > 256: x -= 512
    dy, dx = y * 2, x * 2; peak = float(c.max() / (c.std() + 1e-9))
    if abs(dx) > 40 or abs(dy) > 40: return raw, (0, 0), peak
    out = np.roll(raw, (dy, dx), (0, 1))  # then repair the wrapped strips by edge-extending
    if dy > 0: out[:dy] = out[dy]
    if dy < 0: out[dy:] = out[dy - 1]
    if dx > 0: out[:, :dx] = out[:, dx:dx + 1]
    if dx < 0: out[:, dx:] = out[:, dx - 1:dx]
    return out, (dx, dy), peak

def false_water(a, i, j):
    """Water the painter invented where the map has none (guides draw the stream flat cyan)."""
    g = np.asarray(Image.open(os.path.join(GUIDES, f'guide_{i}_{j}.png')).convert('RGB').resize((S, S)), np.float32)
    gw = (np.abs(g[..., 0] - 90) < 40) & (np.abs(g[..., 1] - 184) < 45) & (np.abs(g[..., 2] - 200) < 45)
    near = np.asarray(Image.fromarray((gw * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(41))) > 0
    r, gg, b = a[..., 0], a[..., 1], a[..., 2]
    return ((b > r + 25) & (gg > r + 15) & (b > 110)) & ~near

def invented_structures(a, i, j):
    """Solid non-grass patches painted where the map is open grass (invented houses, paths, fields)."""
    g = np.asarray(Image.open(os.path.join(GUIDES, f'guide_{i}_{j}.png')).convert('RGB').resize((S, S)).filter(ImageFilter.GaussianBlur(5)), np.float32)
    grass = (g[..., 1] > g[..., 0] + 25) & (g[..., 1] > g[..., 2] + 15)
    grass = np.asarray(Image.fromarray((grass * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(21))) > 0
    r, gg, b = a[..., 0], a[..., 1], a[..., 2]; nongreen = ~((gg > r + 2) & (gg > b - 10))
    return np.asarray(Image.fromarray((nongreen & grass).astype(np.uint8) * 255).filter(ImageFilter.MinFilter(9))) > 0

def semantic(i, j):
    """Class masks from the flat-colour render: road (cobble), dirt, water, ground (grass), other (buildings, props, trees)."""
    a = np.asarray(Image.open(os.path.join(GUIDES, 'sem', f'sem_{i}_{j}.png')).convert('RGB').resize((S, S), Image.NEAREST)).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return {'road': (r > 200) & (g > 110) & (g < 210) & (b < 60), 'dirt': (r > 200) & (g > 12) & (g < 90) & (b < 60),
            'water': (b > 200) & (r < 60), 'ground': (g > 70) & (r < 60) & (b < 60), 'other': (r > 200) & (g <= 12)}

def road_mismatch(a, i, j, own=None):
    """Share of the road network that the painting moved: paths painted on grass, or real paths painted over as grass."""
    m = semantic(i, j); path = m['road'] | m['dirt']
    grow = lambda x, k: np.asarray(Image.fromarray(x.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(k))) > 0
    shrink = lambda x, k: np.asarray(Image.fromarray(x.astype(np.uint8) * 255).filter(ImageFilter.MinFilter(k))) > 0
    r, g, b = a[..., 0], a[..., 1], a[..., 2]; grassy = (g > r + 2) & (g > b - 10)
    far_from_things = ~grow(m['other'] | m['water'], 25)  # ignore shadows/edges around buildings, trees, banks
    extra = shrink(m['ground'], 15) & far_from_things & shrink(~grassy, 9)
    missing = shrink(path, 9) & far_from_things & shrink(grassy, 9)
    if own is not None: extra &= own; missing &= own
    return (extra.sum() + missing.sum()) / max(path.sum(), 0.04 * S * S)  # floor so tiles with little road are not over-penalised

def process(i, j, raw_path):
    raw = load(raw_path); g = guide(i, j)
    raw, shift, peak = align(raw, g)
    rm = road_mismatch(raw, i, j)
    if rm > ROAD_LIMIT and not os.environ.get("FORCE"): print(f'tile {i},{j}: REJECTED - roads/paths differ from the map ({rm:.0%} of the path area)'); return False
    inv = float(invented_structures(raw, i, j).mean())
    if inv > 0.06: print(f'tile {i},{j}: REJECTED - invented buildings/paths on {inv:.1%} of the grass'); return False
    own = np.ones((S, S), bool)  # only judge the part this tile owns; shared strips come from painted neighbours
    for (a, b) in painted():
        if (a, b) != (i, j) and max(abs(a - i), abs(b - j)) == 1:
            r = neighbour_region(i, j, a, b)
            if r: own[r[0]] = False
    fw = false_water(raw, i, j) & own; share = float(fw.mean())
    if share > 0.006: print(f'tile {i},{j}: REJECTED - invented water on {share:.1%} of the image'); return False
    if share > 0.0005:  # small invented puddles: paint them over from the surroundings
        import cv2
        m = cv2.dilate(fw.astype(np.uint8) * 255, np.ones((9, 9), np.uint8))
        raw = cv2.inpaint(raw.clip(0, 255).astype(np.uint8), m, 12, cv2.INPAINT_TELEA).astype(np.float32); print(f'  patched invented water {share:.2%}')
    # colour-match against painted neighbours in the shared strips
    P = painted(); xs, ys = [], []
    for (a, b), path in P.items():
        if (a, b) == (i, j) or max(abs(a - i), abs(b - j)) != 1: continue
        r = neighbour_region(i, j, a, b)
        if r: (dst, src) = r; xs.append(raw[dst].reshape(-1, 3)); ys.append(load(path)[src].reshape(-1, 3))
    fit = None
    if xs:
        X, Y = np.concatenate(xs), np.concatenate(ys); fit = []
        for k in range(3):
            gain = np.clip(Y[:, k].std() / (X[:, k].std() + 1e-6), 0.8, 1.25); off = Y[:, k].mean() - gain * X[:, k].mean()
            raw[..., k] = raw[..., k] * gain + off; fit.append((round(float(gain), 3), round(float(off), 1)))
    raw = blend_neighbours(raw, i, j, 160)  # guarantee continuity with painted neighbours
    os.makedirs(OUT, exist_ok=True)
    Image.fromarray(raw.clip(0, 255).astype(np.uint8)).save(os.path.join(OUT, f'tile_{i}_{j}.png'), optimize=True)
    man = sorted([{'i': a, 'j': b, 'file': f'tile_{a}_{b}.png'} for (a, b) in painted()], key=lambda t: (t['j'], t['i']))
    json.dump(man, open(os.path.join(OUT, 'manifest.json'), 'w'))
    print(f'tile {i},{j}: shift {shift} peak {peak:.1f} colour {fit} -> {len(man)} tiles in manifest'); return True

if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'compose': compose(int(sys.argv[2]), int(sys.argv[3]))
    elif cmd == 'process': process(int(sys.argv[2]), int(sys.argv[3]), sys.argv[4])

def match(raws, tiles):
    """Assign downloaded paintings to tiles by best layout alignment (order of Flow results can vary)."""
    import itertools
    imgs = [load(r) for r in raws]
    raws = [r for r, a in zip(raws, imgs) if min(np.abs(a - guide(i, j)).mean() for (i, j) in tiles) > 18] or raws  # skip re-downloaded guides
    if len(raws) < len(imgs): print('skipped', len(imgs) - len(raws), 'download(s) that are guides, not paintings')
    raws = raws[:len(tiles)]
    score = [[align(load(r), guide(i, j))[2] for (i, j) in tiles] for r in raws]
    best = max(itertools.permutations(range(len(tiles)), len(raws)), key=lambda p: sum(score[a][p[a]] for a in range(len(raws))))
    for a, k in enumerate(best):
        print('match', os.path.basename(raws[a]), '->', tiles[k], 'peak', round(score[a][k], 1))
        import glob as _g
        comps = _g.glob(os.path.join(COMP, f'wk_{tiles[k][0]}_{tiles[k][1]}_*.jpg'))
        if comps and min(np.abs(load(raws[a]) - load(c)).mean() for c in comps) < 10: print('  that is an uploaded guide, not a painting - skipped'); continue
        if score[a][k] < 12: print('  LOW PEAK: layout drifted, regenerate', tiles[k]); continue
        process(*tiles[k], raws[a])

if __name__ == '__main__' and sys.argv[1] == 'match':
    k = sys.argv.index('--'); match(sys.argv[2:k], [tuple(map(int, t.split(','))) for t in sys.argv[k + 1:]])

def mosaic(out='/tmp/mosaic.png', scale=0.25):
    """Preview: blend all painted tiles in projector space with the same feathering the game uses."""
    P = painted(); g = 8; u = UNIT * scale; size = int(g * u) + 1
    acc = np.zeros((size, size, 3)); wsum = np.zeros((size, size))
    n = int(S * scale); l = (np.arange(n) + 0.5) / n; e = MARGIN / (1 + 2 * MARGIN)
    w1 = np.clip(np.minimum(l, 1 - l) / e, 0, 1); w1 = w1 * w1 * (3 - 2 * w1); W = np.outer(w1, w1)
    for (a, b), path in P.items():
        im = np.asarray(Image.open(path).convert('RGB').resize((n, n)), np.float32)
        x0 = int(round((a - MARGIN) * u)); y0 = int(round((g - 1 - b - MARGIN) * u))
        xs, ys = slice(max(0, x0), min(size, x0 + n)), slice(max(0, y0), min(size, y0 + n))
        sx, sy = slice(xs.start - x0, xs.stop - x0), slice(ys.start - y0, ys.stop - y0)
        acc[ys, xs] += im[sy, sx] * W[sy, sx][..., None]; wsum[ys, xs] += W[sy, sx]
    img = acc / np.maximum(wsum, 1e-6)[..., None]; img[wsum < 1e-3] = 20
    Image.fromarray(img.clip(0, 255).astype(np.uint8)).save(out); print('mosaic', out, len(P), 'tiles')

if __name__ == '__main__' and sys.argv[1] == 'mosaic': mosaic()

def next_batch(tag, n=3):
    """Pick up to n unpainted tiles touching painted ones, not touching each other; write their composites."""
    tiles = [tuple(t) for t in json.load(open(os.path.join(GUIDES, 'tiles.json')))['tiles']]
    done = set(painted()); near = lambda a, b: max(abs(a[0] - b[0]), abs(a[1] - b[1])) == 1
    front = [t for t in tiles if t not in done and any(near(t, d) for d in done)]
    core = {(2, 2), (2, 3), (2, 4), (2, 5), (3, 1), (3, 2), (3, 4), (3, 5), (4, 1), (4, 5), (5, 1), (5, 5), (6, 2), (6, 3), (6, 4)}
    front = [t for t in front if t in core] or front
    front.sort(key=lambda t: -sum(near(t, d) for d in done)); pick = []
    for t in front:
        if all(not near(t, p) for p in pick): pick.append(t)
        if len(pick) == n: break
    for (i, j) in pick:
        p = compose(i, j); dst = os.path.join(os.path.dirname(p), f'wk_{i}_{j}_{tag}.jpg'); os.replace(p, dst)
    print('BATCH', ' '.join(f'{i},{j}' for i, j in pick), '| remaining', len([t for t in tiles if t not in done]))

if __name__ == '__main__' and sys.argv[1] == 'next': next_batch(sys.argv[2])

def grass_swatch(out=os.path.join(ROOT, 'public', 'assets', 'tex', 'grass_paint.png'), size=256):
    """Seamless painted-grass texture cut from the accepted paintings (for ground outside painted tiles)."""
    best = None
    for (i, j), p in painted().items():
        g = np.asarray(Image.open(os.path.join(GUIDES, f'guide_{i}_{j}.png')).convert('RGB').resize((S, S)).filter(ImageFilter.GaussianBlur(5)), np.float32)
        grass = (g[..., 1] > g[..., 0] + 25) & (g[..., 1] > g[..., 2] + 15)
        a = load(p); h = int(size * 0.79)
        for y in range(160, S - 160 - h, 32):
            for x in range(160, S - 160 - size, 32):
                cov = grass[y:y + h, x:x + size].mean()
                if cov > 0.995:
                    v = a[y:y + h, x:x + size].std()
                    if best is None or v < best[0]: best = (v, a[y:y + h, x:x + size].copy(), (i, j, x, y))
    if best is None: print('no clean grass area yet'); return
    crop = np.asarray(Image.fromarray(best[1].astype(np.uint8)).resize((size, size), Image.LANCZOS), np.float32)
    w1 = np.sin(np.linspace(0, np.pi, size)) ** 2; W = np.outer(w1, w1)[..., None]
    out_img = crop * W + np.roll(crop, (size // 2, size // 2), (0, 1)) * (1 - W)
    Image.fromarray(out_img.clip(0, 255).astype(np.uint8)).save(out); print('grass swatch from', best[2], '->', out)

if __name__ == '__main__' and sys.argv[1] == 'grass': grass_swatch()

BASE_PROMPT = ("Repaint this exact image as a hand-painted anime storybook game background, like a Ghibli-style European medieval "
    "village seen from an isometric game camera. Keep EVERY building, roof, road, path, stream, lamp post, tree and prop in exactly the "
    "same position, size, shape and perspective; same framing and camera angle, no zoom, nothing moved, nothing cropped. Do not add "
    "any water, buildings, roads, paths, fences or trees that are not already in the image. Colour key of the image: bright cyan = stream "
    "water, warm sandy stones = cobblestone road, brown = dirt path, green = grass meadow. {roads}The painted parts near the edges must "
    "stay exactly as they are; continue their colours and brush style seamlessly over the whole image. Painterly cobblestones, warm "
    "half-timbered walls, mossy clay roof tiles with soft brush detail, lush painted grass with tiny flowers, packed dirt paths, soft "
    "painted trees. Soft even overcast daylight, gentle colours, no strong cast shadows, no people, no text.")

def describe(i, j):
    """Plain-words road layout of a tile (where each road type meets the image edges), to pin the painter to the map."""
    m = semantic(i, j); parts = []
    def spots(mask):
        out = []
        for name, line in (('top', mask[2, :]), ('bottom', mask[-3, :]), ('left', mask[:, 2]), ('right', mask[:, -3])):
            idx = np.where(line)[0]
            if not len(idx): continue
            runs = np.split(idx, np.where(np.diff(idx) > 8)[0] + 1)
            for r in runs:
                if len(r) < 12: continue
                c = r.mean() / S; pos = 'near the start' if c < 0.33 else 'in the middle' if c < 0.66 else 'near the end'
                side = {'top': 'top edge', 'bottom': 'bottom edge', 'left': 'left edge', 'right': 'right edge'}[name]
                where = {('top', 'near the start'): 'top-left', ('top', 'near the end'): 'top-right', ('bottom', 'near the start'): 'bottom-left',
                         ('bottom', 'near the end'): 'bottom-right', ('left', 'near the start'): 'upper left', ('left', 'near the end'): 'lower left',
                         ('right', 'near the start'): 'upper right', ('right', 'near the end'): 'lower right'}.get((name, pos), f'middle of the {side}')
                out.append(where)
        return out
    for key, label in (('road', 'cobblestone road'), ('dirt', 'dirt path')):
        sp = spots(m[key]); share = m[key].mean()
        if share < 0.004: parts.append(f'There is no {label} in this image. '); continue
        parts.append(f'The {label}s only touch the image border at: {", ".join(sp)}; keep their exact routes. ' if sp else f'The {label} stays inside the image; keep its exact route. ')
    if m['road'].mean() >= 0.004 and m['dirt'].mean() >= 0.004:
        near = np.asarray(Image.fromarray(m['dirt'].astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(9))) > 0
        if not (near & m['road']).any(): parts.append('The dirt path does NOT connect to the cobblestone road. ')
    if m['water'].mean() < 0.002: parts.append('There is NO water in this image. ')
    return BASE_PROMPT.format(roads=''.join(parts))

if __name__ == '__main__' and sys.argv[1] == 'prompt': print(describe(int(sys.argv[2]), int(sys.argv[3])))

def plaza_fix(cu=0.5, cv=0.48021, au=0.04821, av=0.03799, grid=8):
    """The round plaza sits on a tile seam and got painted two ways. A ground circle seen from this camera is mirror
    symmetric left-right on screen, so copy the right (anchor) half onto the left half, skipping props."""
    P = painted(); span = (1 + 2 * MARGIN)
    def uv_of(i, j):  # projector uv of every pixel of tile (i,j)
        x = (np.arange(S) + 0.5) / S; y = (np.arange(S) + 0.5) / S
        u = ((i - MARGIN) + x * span) / grid; v = ((j - MARGIN) + (1 - y) * span) / grid
        return np.meshgrid(u, v)
    def px_of(i, j, u, v):
        x = ((u * grid) - (i - MARGIN)) / span * S; y = (1 - ((v * grid) - (j - MARGIN)) / span) * S
        return x, y
    sources = {k: load(p) for k, p in P.items() if k[0] == 4}
    sems = {}
    for (i, j) in [(3, 3), (3, 4), (3, 2)]:
        if (i, j) not in P: continue
        img = load(P[(i, j)]); U, Vv = uv_of(i, j)
        e = ((U - cu) / au) ** 2 + ((Vv - cv) / av) ** 2
        sel = (e < 1.0) & (U < cu)
        if not sel.any(): continue
        dst_other = semantic(i, j)['other']; filled = np.zeros((S, S), bool)
        for (a, b), src in sources.items():
            sx, sy = px_of(a, b, 2 * cu - U, Vv); ok = sel & ~filled & (sx >= 1) & (sx < S - 1) & (sy >= 1) & (sy < S - 1)
            if not ok.any(): continue
            so = sems.setdefault((a, b), semantic(a, b)['other'])
            xi, yi = sx[ok].astype(int), sy[ok].astype(int); good = ~so[yi, xi]
            ys, xs = np.where(ok); ys, xs = ys[good], xs[good]; keep = ~dst_other[ys, xs]; ys, xs = ys[keep], xs[keep]
            w = np.clip((1.0 - e[ys, xs]) / 0.18, 0, 1)[:, None]  # feather at the plaza rim
            img[ys, xs] = img[ys, xs] * (1 - w) + src[sy[ys, xs].astype(int), sx[ys, xs].astype(int)] * w
            filled[ys, xs] = True
        Image.fromarray(img.clip(0, 255).astype(np.uint8)).save(P[(i, j)]); print('plaza mirrored into', (i, j), int(filled.sum()), 'px')

if __name__ == '__main__' and sys.argv[1] == 'plaza': plaza_fix()
