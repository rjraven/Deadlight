# Slice Flow 4x4 icon sheets into per-item PNGs with transparent background.
import json, sys, numpy as np
from PIL import Image, ImageFilter
S = json.load(open('/home/claude/icons/sheets.json'))
OUT = '/home/claude/icons/out'; SIZE = 96
done = []
for sh in S:
    p = f"/home/claude/icons/raw/wkicon_s{sh['sheet']}.jpg"
    try: im = Image.open(p).convert('RGB')
    except FileNotFoundError: print('missing', p); continue
    W, H = im.size; a = np.asarray(im).astype(np.float32)
    # background colour = median of the outer frame
    border = np.concatenate([a[:6].reshape(-1, 3), a[-6:].reshape(-1, 3), a[:, :6].reshape(-1, 3), a[:, -6:].reshape(-1, 3)])
    bg = np.median(border, 0)
    cw, ch = W / 4, H / 4
    for k, iid in enumerate(sh['ids']):
        r, c = divmod(k, 4); x0, y0 = int(c * cw), int(r * ch); cell = a[y0:y0 + int(ch), x0:x0 + int(cw)]
        e = 22; corners = np.concatenate([cell[e:e+10, e:e+10].reshape(-1, 3), cell[e:e+10, -e-10:-e].reshape(-1, 3), cell[-e-10:-e, e:e+10].reshape(-1, 3), cell[-e-10:-e, -e-10:-e].reshape(-1, 3)])
        cbg = np.median(corners, 0)
        d = np.sqrt(((cell - cbg) ** 2).sum(-1)); m = d > 28
        # ignore thin grid lines at the cell edge
        m[:14] = m[-14:] = False; m[:, :14] = m[:, -14:] = False
        ys, xs = np.where(m)
        if len(xs) < 50: print('empty cell', iid); continue
        bx0, bx1, by0, by1 = xs.min(), xs.max(), ys.min(), ys.max(); s = max(bx1 - bx0, by1 - by0) * 1.12 + 6
        cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
        crop = Image.fromarray(cell.astype(np.uint8)).crop((int(cx - s / 2), int(cy - s / 2), int(cx + s / 2), int(cy + s / 2)))
        alpha = np.clip((np.sqrt(((np.asarray(crop).astype(np.float32) - cbg) ** 2).sum(-1)) - 14) / 26, 0, 1)
        h_, w_ = alpha.shape; yy, xx = np.mgrid[0:h_, 0:w_]; edge = np.minimum(np.minimum(xx, w_ - 1 - xx), np.minimum(yy, h_ - 1 - yy)); fade = np.clip((edge - 0.04 * w_) / (0.05 * w_), 0, 1)
        alpha = alpha * fade
        A = Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6))
        rgba = crop.convert('RGBA'); rgba.putalpha(A)
        rgba.resize((SIZE, SIZE), Image.LANCZOS).save(f'{OUT}/{iid}.png'); done.append(iid)
json.dump(sorted(done), open(f'{OUT}/_list.json', 'w'))
print(len(done), 'icons')
