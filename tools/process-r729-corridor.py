#!/usr/bin/env python3
"""R729: pictures of the corridor stages (6, 9, 19) and the first-person stages (16, 23).

    python -I tools/process-r729-corridor.py [part ...]     from the repository root
    parts: back bonzi runners turrets items panels floor lift guns spindler defeats   (default: all)
    after `lift`: npm run art:encode

Paintings come from _reference/ and _staging/ (not in git). Pictures without a
surviving original are repaired from the shipped file of R728, which git keeps:
the script reads those with `git show 3c46152:<path>`, so it can run again and again.
"""
import io, os, subprocess, sys
sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import numpy as np
from PIL import Image
from scipy import ndimage as nd
import r729_cut as cut

OUT, BASE = 'assets/sprites', '3c46152'
GEN = '_reference/genai/'
EIGHT = np.ones((3, 3), int)
CROSS = nd.generate_binary_structure(2, 1)
LUM = np.array([.299, .587, .114], np.float32)


def shipped(name):
    """a picture as it was in R728"""
    data = subprocess.run(['git', 'show', f'{BASE}:{OUT}/{name}'], check=True, capture_output=True).stdout
    return Image.open(io.BytesIO(data)).convert('RGBA')


def save(img, name):
    path = f'{OUT}/{name}'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    a = np.asarray(img).copy()
    if a.shape[2] == 4:
        a[a[..., 3] == 0] = 0
    Image.fromarray(a, 'RGBA' if a.shape[2] == 4 else 'RGB').save(path, optimize=True)      # pixels only, no hidden data
    print(f'{name:44s} {a.shape[1]}x{a.shape[0]}  {os.path.getsize(path)} bytes')


def pieces(mask, least=60):
    lab, n = nd.label(mask, EIGHT)
    size = nd.sum(mask, lab, range(1, n + 1))
    return lab, [i + 1 for i, s in enumerate(size) if s >= least]


def biggest(mask, structure=EIGHT):
    lab, n = nd.label(mask, structure)
    return lab == 1 + int(np.argmax(nd.sum(mask, lab, range(1, n + 1))))


def close(mask, times):
    p = times + 4
    return nd.binary_closing(np.pad(mask, p), iterations=times)[p:-p, p:-p]


def average(x, w, h):
    return np.asarray(Image.fromarray(x.astype(np.float32)).resize((w, h), Image.BOX))


# ------------------------------------------------------------------ Clippy from behind
# The sheet is on black, and so are his outline and his rifle. Body and rifle are
# therefore lifted out separately and get one new closed outline.
HEAD = {0: 173.5, 1: 503.5, 2: 849.5, 3: 174.5, 4: 509, 5: 860.5, 6: 176, 7: 513, 8: 847}   # middle of the head loop
RIFLE = {0: (222, 45, 262, 200), 1: (556, 38, 585, 96), 2: (904, 70, 930, 134), 3: (221, 385, 256, 528), 4: (550, 385, 584, 528),
         5: (908, 390, 944, 512), 6: (255, 695, 309, 835), 7: (550, 768, 600, 822), 8: (914, 830, 1006, 912)}


def back():
    a = np.asarray(Image.open(GEN + 'r729_clippy_back.png').convert('RGB')).astype(np.float32)
    H, W = a.shape[:2]
    lum, sat = (a * LUM).sum(-1), a.max(-1) - a.min(-1)
    lab, ids = pieces(nd.binary_opening(a.max(-1) > 30))
    cell = [np.zeros((H, W), bool) for _ in range(9)]
    for i, (y, x) in zip(ids, nd.center_of_mass(lab > 0, lab, ids)):
        cell[min(2, int(y * 3 / H)) * 3 + min(2, int(x * 3 / W))] |= lab == i
    ys = np.where(cell[0])[0]
    sc = 38 / (ys.max() - ys.min() + 1)                     # standing: 38 rows of him and the outline make 40

    def one(k):
        ys, xs = np.where(cell[k])
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        w = 2 * int(np.ceil(max(HEAD[k] - x0, x1 - HEAD[k]) * sc))   # the body stays in the middle of every picture
        h = round((y1 - y0) * sc)
        X, Y, pad = round(HEAD[k] - w / sc / 2), round(y1 - h / sc), 200
        part = lambda z: np.pad(z, ((pad, pad), (pad, pad)) + ((0, 0),) * (z.ndim - 2))[Y + pad:Y + pad + round(h / sc), X + pad:X + pad + round(w / sc)]
        box = np.zeros((H, W), bool)
        gx0, gy0, gx1, gy1 = RIFLE[k]
        box[gy0:gy1, gx0:gx1] = True
        A, M, L, S, G = part(a), part(cell[k]), part(lum), part(sat), part(box)
        gun = close(G & (S < 30) & (L > 11) & (L < 150), 2) & (S < 40)
        body = close(M & ~(G & (L < 100) & (S < 30)), 3)
        # the dark edge of the wire is averaged in, so round wire keeps a lit and a shaded side
        wt = body * (1 + .6 * L / 255)
        rgb = np.dstack([average(A[..., c] * wt, w, h) for c in range(3)]) / np.maximum(average(wt, w, h), 1e-5)[..., None]
        v = rgb.mean(-1)
        grey = rgb.max(-1) - rgb.min(-1) < np.maximum(10, .24 * rgb.max(-1))
        glove = grey & (average(M & (S < 26) & (L < 110), w, h) / np.maximum(average(M, w, h), 1e-3) > .6)
        brown = ~grey & (rgb[..., 0] - rgb[..., 1] < 70)
        steel = np.where(glove, v * 1.25 + 6, np.interp(v, [0, 80, 130, 170, 205, 230], [14, 36, 80, 150, 225, 250])).clip(0, 252)
        out = np.where(grey[..., None], steel[..., None] * [.985, 1, 1.03], np.clip((rgb - 18) * 1.18 + 8, 0, 248))
        out = np.where(brown[..., None], rgb * (np.clip((v - 52) * 1.55 + 56, 16, 235) / np.maximum(v, 1))[..., None], out)
        solid = average(body, w, h) >= .42
        gw = gun * (.15 + L / 255)
        metal = np.clip(average(L * gw, w, h) / np.maximum(average(gw, w, h), 1e-5) * 1.5 + 8, 24, 140)
        only = (average(gun, w, h) >= .34) & ~solid
        out = np.where(only[..., None], metal[..., None] * [.90, .98, 1.14], out)
        return cut.outline(Image.fromarray(np.dstack([np.clip(out, 0, 255), np.where(solid | only, 255, 0)]).astype(np.uint8), 'RGBA'))

    p = [one(k) for k in range(9)]
    # Four steps: left foot up, down, right foot up, down. The sheet has "down" only with
    # the ribbons to the right, so its twin is the upper body of pose 4 on the legs of pose 3.
    down = Image.fromarray(np.vstack([np.asarray(p[3])[:24], np.asarray(p[2])[24:]]), 'RGBA')
    for name, img in {'idle': p[0], 'run_1': p[1], 'run_2': p[2], 'run_3': p[4], 'run_4': down, 'jump': p[5], 'hurt': p[6], 'down': p[8]}.items():
        save(img, f'r729/corridor/clippy_{name}.png')


def bonzi():
    """no original left: solid pixels, the platform Bonzi's 40 rows and a closed outline"""
    for name in ('idle', 'run_1', 'run_2'):
        a = np.asarray(shipped(f'bonzi_back_{name}.png')).astype(np.float32)
        full = nd.distance_transform_edt(a[..., 3] <= 217, return_distances=False, return_indices=True)
        i = Image.fromarray(np.dstack([a[..., :3][full[0], full[1]], np.where(a[..., 3] > 89, 255, 0)]).astype(np.uint8), 'RGBA')
        i = i.crop(i.getbbox())
        c = np.asarray(cut.shrink(i.resize((i.width * 4, i.height * 4), Image.NEAREST), height=38)).astype(np.float32)
        c[..., :3] = np.clip((c[..., :3] - 90) * 1.25 + 92, 0, 255)
        save(cut.outline(Image.fromarray(c.astype(np.uint8), 'RGBA')), f'r729/corridor/bonzi_{name}.png')


# ------------------------------------------------------------------ the runners
# One strip per runner: him at every height he has between the far door and the rail,
# 14 to 34 rows, each reduced on its own from the painting. The game picks, nothing is scaled.
CELL, SMALL, TALL = 26, 14, 34


def runners():
    for name in ('office', 'keynote', 'lab'):
        a = np.asarray(Image.open(f'{GEN}{name}_grunt_src.png').convert('RGBA')).astype(np.float32)
        rgb = a[..., :3]
        paper = ((rgb.min(-1) >= 222) & (rgb.max(-1) - rgb.min(-1) < 14)) | (a[..., 3] == 0)
        lab, n = nd.label(paper)
        size = nd.sum(paper, lab, range(1, n + 1))
        edge = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
        him = biggest(~np.isin(lab, list(edge | {i + 1 for i, s in enumerate(size) if s > 350})))
        him = biggest(nd.binary_opening(him, iterations=4))                      # loose hairs and crumbs
        y, x = np.where(him)
        rgb, him = rgb[y.min():y.max() + 1, x.min():x.max() + 1], him[y.min():y.max() + 1, x.min():x.max() + 1]
        strip = np.zeros((TALL, CELL * (TALL - SMALL + 1), 4), np.uint8)
        for k, rows in enumerate(range(SMALL, TALL + 1)):
            h = rows - 2
            w = max(1, round(him.shape[1] * h / him.shape[0]))
            wt = him * (.45 + rgb.mean(-1) / 255)
            c = np.dstack([average(rgb[..., i] * wt, w, h) for i in range(3)]) / np.maximum(average(wt, w, h), 1e-5)[..., None]
            v = c.mean(-1, keepdims=True)
            c = np.clip((v + (c - v) * 1.18 - 70) * 1.25 + 78, 0, 255)
            i = np.asarray(cut.outline(Image.fromarray(np.dstack([c, np.where(average(him, w, h) >= .5, 255, 0)]).astype(np.uint8), 'RGBA')))
            at = k * CELL + (CELL - i.shape[1]) // 2
            strip[TALL - rows:, at:at + i.shape[1]] = i
        save(Image.fromarray(strip, 'RGBA'), f'r729/corridor/{name}_runner.png')


# ------------------------------------------------------------------ turrets, orb, disk
# Cut into equal columns in May, so pieces of the neighbour stuck to them, and mostly
# see-through. The sheets are lost: cleared, made solid, built once at the size they are shown.
def twice(a):
    """double a sprite the way pixel artists do (Scale2x): corners stay corners"""
    p = np.pad(a, ((1, 1), (1, 1), (0, 0)), mode='edge')
    P, A, B, C, D = p[1:-1, 1:-1], p[:-2, 1:-1], p[1:-1, 2:], p[1:-1, :-2], p[2:, 1:-1]
    eq = lambda x, y: (x == y).all(-1)[..., None]
    o = np.zeros((a.shape[0] * 2, a.shape[1] * 2, 4), a.dtype)
    o[0::2, 0::2] = np.where(eq(C, A) & ~eq(C, D) & ~eq(A, B), A, P)
    o[0::2, 1::2] = np.where(eq(A, B) & ~eq(A, C) & ~eq(B, D), B, P)
    o[1::2, 0::2] = np.where(eq(D, C) & ~eq(D, B) & ~eq(C, A), C, P)
    o[1::2, 1::2] = np.where(eq(B, D) & ~eq(B, A) & ~eq(D, C), D, P)
    return o


def rebuilt(name, clear, rows, gain, lift, solid, fill=0):
    a = np.asarray(shipped(name + '.png')).copy()
    for x0, x1, y0, y1 in clear:
        a[y0:y1, x0:x1] = 0
    b = Image.fromarray(a).getbbox()
    a = a[b[1]:b[3], b[0]:b[2]].astype(np.float32)
    m = a[..., 3] >= solid
    rgb = a[..., :3] * (.25 + .75 * a[..., 3:] / 255)
    if fill:
        c = nd.binary_fill_holes(close(m, fill))
        rgb[c & ~m] = (22, 22, 28)
        m = c
    rgb = np.clip((rgb - 40) * gain + 40 + lift, 0, 255) * m[..., None]
    big = twice(twice(np.dstack([rgb, np.where(m, 255, 0)]).astype(np.uint8)))
    return cut.outline(cut.shrink(Image.fromarray(big, 'RGBA'), scale=rows / big.shape[0]))


def turrets():
    save(rebuilt('lab_turret', [(18, 20, 0, 22)], 27, 1.6, 16, 60, 2), 'lab_turret.png')
    save(rebuilt('office_turret', [(14, 15, 0, 22)], 27, 1.25, 8, 90, 1), 'office_turret.png')
    save(rebuilt('keynote_turret', [(0, 18, 19, 22)], 24, 1.25, 8, 70, 2), 'keynote_turret.png')
    save(rebuilt('lab_shield', [(9, 11, 0, 16)], 14, 1.35, 12, 70), 'lab_shield.png')
    for name, x in (('office_drone', 9), ('keynote_drone', 12)):
        a = np.asarray(shipped(name + '.png')).copy()
        a[:, x:] = 0
        i = Image.fromarray(a)
        save(i.crop(i.getbbox()), name + '.png')
    a = np.asarray(shipped('floppy_2.png'))
    save(Image.fromarray(a[:, 4:]), 'floppy_2.png')


# ------------------------------------------------------------------ first person: things on the floor
def crisp(img, amount=.55):
    """a little local contrast back after averaging, inside the shape only; crumbs go"""
    a = np.asarray(img).astype(np.float32)
    lab, keep = pieces(a[..., 3] > 0, 6)
    a[~np.isin(lab, keep)] = 0
    m = (a[..., 3] > 0).astype(np.float32)
    w = nd.uniform_filter(m, 3) + 1e-4
    mean = np.dstack([nd.uniform_filter(a[..., c] * m, 3) / w for c in range(3)])
    a[..., :3] = np.clip(a[..., :3] + (a[..., :3] - mean) * amount, 0, 255) * m[..., None]
    i = Image.fromarray(a.astype(np.uint8), 'RGBA')
    return i.crop(i.getbbox())


def from_black(path, rows):
    a = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    m = biggest(close(a.max(-1) > 13, 5))
    lab, n = nd.label(~m)
    size = nd.sum(~m, lab, range(1, n + 1))
    m |= np.isin(lab, [i + 1 for i, s in enumerate(size) if s < 900])
    i = Image.fromarray(np.dstack([np.clip(a * 1.35 + 10, 0, 255) * m[..., None], np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')
    return cut.outline(cut.shrink(i.crop(i.getbbox()), height=rows - 2))


def items():
    c = [i for i, _ in cut.cells(GEN + 'r729_items.png', 3, 3, tol=.35)]
    # name, cell, rows: close to the size of the painting's own pixels, so nothing is smeared
    for name, k, rows in (('doom_barrel', 0, 50), ('doom_health', 1, 38), ('doom_ammo', 2, 42), ('doom_key_red', 3, 44), ('doom_key_yellow', 4, 44),
                          ('doom_key_blue', 5, 44), ('doom_pickup_bfg', 6, 34), ('doom_shells', 7, 34)):
        save(crisp(cut.shrink(c[k], height=rows)), name + '.png')
    save(from_black('_staging/r155/weapon_shotgun_raw.png', 36), 'doom_pickup_shotgun.png')
    save(from_black('_staging/r155/weapon_chainsaw_raw.png', 34), 'doom_pickup_chainsaw.png')


def panels():
    p = Image.open(GEN + 'r729_panels.png').convert('RGB')
    a = np.asarray(p).astype(int)
    lab, ids = pieces(np.minimum(a[..., 0], a[..., 2]) - a[..., 1] <= 90, 50000)
    box = sorted((nd.find_objects((lab == i).astype(int))[0] for i in ids), key=lambda b: (b[0].start // 300, b[1].start))
    for name, b in zip(('doom_switch_up', 'doom_switch_down', 'doom_blast_door'), box):
        i = p.crop((b[1].start + 3, b[0].start + 3, b[1].stop - 3, b[0].stop - 3)).resize((128, 128), Image.LANCZOS)
        save(i, name + '.png')


def floor():
    """BLOCK 11: four wet slabs, cut from the rivet-free middle of the painted plate"""
    plate = np.asarray(Image.open(GEN + 'r729_panels.png').convert('RGB')).astype(np.float32)[545:900, 660:870]
    base = plate.mean((0, 1))
    f = np.zeros((64, 64, 3), np.float32)
    for r, c, x, y, turn, gain in ((0, 0, 0, 0, 0, 1.0), (0, 1, 105, 20, 1, .90), (1, 0, 20, 130, 2, .93), (1, 1, 100, 240, 3, 1.04)):
        s = plate[y:y + 100, x:x + 100]
        s = s[::-1] if turn & 1 else s
        s = s[:, ::-1] if turn & 2 else s
        s = np.dstack([average(s[..., k], 30, 30) for k in range(3)])
        wide = nd.gaussian_filter(s, (9, 9, 0))
        f[r * 32 + 1:r * 32 + 31, c * 32 + 1:c * 32 + 31] = (s - wide + wide.mean((0, 1))) * gain     # large light and dark areas would repeat
    for k in (0, 32):
        f[k], f[:, k] = base * .42, base * .42
        f[k - 1], f[:, k - 1] = base * .62, base * .62
    for k in (1, 33):
        f[k, 2:31], f[k, 34:63] = f[k, 2:31] * 1.12 + 5, f[k, 34:63] * 1.12 + 5
    grey = f.mean(-1, keepdims=True)
    f = (grey + (f - grey) * .8) * [.98, 1, .97]
    n = nd.gaussian_filter(np.random.default_rng(7).random((192, 192)), 3, mode='wrap')[64:128, 64:128]
    near = np.minimum(np.arange(64) % 32, 32 - np.arange(64) % 32)
    damp = np.clip(((n - n.min()) / (n.max() - n.min()) - .52) * 3, 0, 1) * np.clip(1 - np.minimum(near[None], near[:, None]) / 9, 0, 1) * .42
    f = f * (1 - damp[..., None]) + np.array([44, 66, 30]) * damp[..., None]
    save(Image.fromarray(np.clip(f * 1.12, 0, 255).astype(np.uint8)), 'doom_floor_concrete.png')


# ------------------------------------------------------------------ first person: the guns
# The three pictures of a gun showed two different guns, and the dark metal had gone with
# the black background. Now one repaired gun is the base of all three; the painted flame,
# sparks, ball or smoke is only added. All stand on the same bottom edge, same width.
def hsv(a):
    r, g, b = (a[..., k] / 255 for k in range(3))
    hi, d = np.maximum(np.maximum(r, g), b), np.ptp(a[..., :3], axis=-1) / 255 + 1e-9
    h = np.where(hi == r, ((g - b) / d) % 6, np.where(hi == g, (b - r) / d + 2, (r - g) / d + 4)) / 6
    return h, np.where(hi > 0, d / (hi + 1e-9), 0), hi


def dark_metal(a, top, skip):
    h, w = a.shape[:2]
    p = np.zeros((h + 28, w + 28), bool)
    p[14:14 + h, 14:14 + w] = a[..., 3] > 110
    p[14 + h:, 14:14 + w] = p[13 + h, 14:14 + w]                    # below the screen edge the gun goes on
    m = nd.binary_erosion(nd.binary_dilation(p, CROSS, 5), CROSS, 5)[14:14 + h, 14:14 + w]
    m[:top] = False
    for x0, y0, x1, y1 in skip:
        m[y0:y1, x0:x1] = False
    o, k, under = a.copy(), a[..., 3:] / 255, m & (a[..., 3] < 255)
    o[under, :3] = (a[under, :3] * k[under] + np.array([16, 16, 22]) * (1 - k[under])).round()
    o[under, 3] = 255
    return o


def boxes(shape, list_):
    m = np.zeros(shape[:2], bool)
    for x0, y0, x1, y1 in list_:
        m[y0:y1, x0:x1] = True
    return m


def steel_arms(a, skin, wraps, side=None):
    """bare skin becomes brushed steel, the olive wraps Clippy's dark grey gloves"""
    h, s, v = hsv(a)
    on = a[..., 3] > 60
    if side:
        y, x = np.mgrid[:a.shape[0], :a.shape[1]]
        on &= x < side[0] - (y - side[1]) * side[2]                 # the cartridge belt keeps its brass
    sk = boxes(a.shape, skin) & on & (h > .015) & (h < .092) & (s > .26) & (s < .71) & (v > .13)
    gl = boxes(a.shape, wraps) & on & ~sk & (h > .076) & (h < .24) & (s > .12)
    L = (a[..., :3] * [.35, .5, .15]).sum(-1)
    o = a.astype(np.float32)
    o[..., :3] = np.where(sk[..., None], (np.clip((L - 60) * 1.42 + 62, 14, 246)[..., None] * [.95, .98, 1.06]).clip(0, 255), o[..., :3])
    o[..., :3] = np.where(gl[..., None], (np.clip(L * 1.12 + 4, 0, 255)[..., None] * [.97, .98, 1.05]).clip(0, 255), o[..., :3])
    r, g, b = o[..., 0], o[..., 1], o[..., 2]
    pink = (np.minimum(r, b) - g > 12) & (np.abs(r - b) < 90)       # rest of a pink background
    o[..., :3] = np.where(pink[..., None], g[..., None], o[..., :3])
    return o.round().astype(np.int32)


def over(low, top, x, y):
    """top over low with its corner at x,y; the picture grows upwards when it has to"""
    up = max(0, -y)
    d = np.zeros((low.shape[0] + up, low.shape[1], 4), np.int32)
    d[up:] = low
    y += up
    x0, x1 = max(0, x), min(d.shape[1], x + top.shape[1])
    s, r = top[:, x0 - x:x1 - x], d[y:y + top.shape[0], x0:x1]
    k, q = s[..., 3:] / 255, r[..., 3:] / 255
    al = k + q * (1 - k)
    d[y:y + top.shape[0], x0:x1] = np.dstack([(s[..., :3] * k + r[..., :3] * q * (1 - k)) / np.maximum(al, 1e-6), al * 255]).round()
    return d


def behind(gun, flame, x, y):
    d = over(np.zeros_like(gun), flame, x, y)
    return over(d, gun, 0, d.shape[0] - gun.shape[0])


def only(a, keep):
    a = a.copy()
    a[~keep] = 0
    return a


def without_barrel(fl, x0, x1, y0, y1):
    """the old barrel stood in the flame: its place is filled with the flame around it"""
    hole = boxes(fl.shape, [(x0, y0, x1, y1)]) & (fl[..., 3] < 200)
    i = nd.distance_transform_edt(hole | (fl[..., 3] <= 200), return_distances=False, return_indices=True)
    fl = fl.copy()
    fl[hole] = fl[i[0][hole], i[1][hole]]
    return fl


GUNS = {   # first row of the gun; places where a hole is really a hole; skin; wraps
    'mg': (10, [], [(0, 84, 26, 128)], [(10, 56, 33, 100)]),
    'shotgun': (22, [], [(0, 40, 33, 128), (70, 50, 84, 82), (50, 100, 66, 116), (84, 104, 102, 128)], [(0, 44, 34, 104), (68, 50, 102, 128), (56, 100, 70, 120)]),
    'chainsaw': (0, [(0, 34, 30, 62)], [(0, 100, 18, 128)], [(0, 74, 22, 128)]),
    'bfg': (30, [(12, 30, 31, 57), (57, 30, 75, 57)], [(0, 104, 22, 128), (72, 104, 97, 128)], [(0, 84, 24, 128), (68, 84, 97, 128)]),
}


def guns():
    for name, (top, holes, skin, wraps) in GUNS.items():
        old, f = (np.asarray(shipped(f'doom_weapon_{name}_{s}.png')).astype(np.int32) for s in ('recover', 'fire'))
        gun = steel_arms(dark_metal(old, top, holes), skin, wraps, (33, 62, .36) if name == 'mg' else None)
        gun[:top] = 0
        if name == 'bfg':                                           # the arcs belong to the shot
            gun[:60][gun[:60, :, 1] - np.maximum(gun[:60, :, 0], gun[:60, :, 2]) > 24] = 0
        if name == 'chainsaw':
            gun[34:62, 8:27] = 0
        gun = only(gun, biggest(gun[..., 3] > 110, CROSS))
        gun[..., 3] = np.where(gun[..., 3] > 0, 255, 0)
        smoke = only(old, (np.abs(old[..., 0] - old[..., 1]) < 26) & (np.abs(old[..., 2] - old[..., 1]) < 30) & (gun[..., 3] == 0))
        if name == 'chainsaw':
            smoke[:36] = smoke[62:] = 0
            smoke[:, 30:] = 0
        else:
            smoke[top + 2:] = 0
        muzzle = int(np.where(gun[..., 3].any(1))[0][0])
        hot = (f[..., 3] > 8) & ((f[..., 0] - f[..., 2] > 40) | (f[..., :3].min(-1) > 205)) & (f[..., 0] > 90)
        flame = only(f, hot)[:47]
        if name == 'mg':
            flame[36:, 43:54] = 0
            fire = behind(gun, without_barrel(flame, 41, 56, 34, 44), 2, muzzle - 37)
            lip = fire.shape[0] - 128 + muzzle
            fire[lip:lip + 3, 49:53, :3] = fire[lip:lip + 3, 49:53, :3] * .35 + np.array([255, 226, 150]) * .65
        elif name == 'shotgun':
            flame = flame[:46]
            flame[34:, 35:46] = flame[34:, 57:68] = 0
            flame = without_barrel(without_barrel(flame, 32, 48, 31, 41), 54, 70, 31, 41)
            fire = behind(gun, flame, -1, muzzle - 34)
            puff, shell = f[40:62, 78:92], f[56:76, 84:100].copy()
            shell[:5, :5] = 0                                       # a wisp of the smoke
            up = fire.shape[0] - 128
            for part, x, y in ((puff, 80, 30), (shell, 85, 46), (shell, 81, 65)):       # the second shell was cut by the picture's edge
                fire = over(fire, part, x, y + up)
        elif name == 'chainsaw':
            fire = gun.copy()
            for x in (slice(28, 36), slice(49, 58)):                # the chain moves on by half a tooth
                fire[4:58, x] = np.roll(gun[4:58, x], 2, axis=0)
            spark = only(f, (f[..., 3] > 60) & (f[..., 0] > 130) & (f[..., 1] > 105) & (f[..., 0] - f[..., 2] > 60) & (f[..., 1] - f[..., 2] > 40))[:74]
            spark[:, 30:35][spark[:, 30:35, 0] < 205] = 0
            fire = over(fire, spark, 1, 0)
        else:
            ball = only(f, (f[..., 3] > 8) & ((f[..., 1] - np.maximum(f[..., 0], f[..., 2]) > 18) | (f[..., :3].min(-1) > 200)))[:70]
            ball[56:, 24:62] = 0
            fire = over(gun, ball, (gun.shape[1] - f.shape[1]) // 2, muzzle - 52)
        for suffix, a in (('', gun), ('_fire', fire), ('_recover', over(gun, smoke, 0, 0))):
            save(Image.fromarray(a.clip(0, 255).astype(np.uint8), 'RGBA'), f'doom_weapon_{name}{suffix}.png')


# ------------------------------------------------------------------ first person: Dr. Spindler
def spindler():
    """his firing pictures: the crisp resting picture plus the painted muzzle flash that shipped with the old ones"""
    def flash(name, box):                                           # the right-hand one; the left ones were cut off
        a = np.asarray(shipped(name).crop(box)).astype(int)
        r, b = a[..., 0], a[..., 2]
        hot = (a[..., 3] >= 110) & (r > 150) & (r - b > -10) & ((r - b > 60) | (a[..., :3].min(-1) > 200))
        a = only(a, biggest(nd.binary_fill_holes(close(hot, 1)), CROSS) & (a[..., 3] > 60))
        a[..., 3] = np.where(a[..., 3] > 0, 255, 0)
        i = Image.fromarray(a.astype(np.uint8), 'RGBA')
        i = i.crop(i.getbbox())
        return i.resize((round(i.width * 1.5), round(i.height * 1.5)), Image.NEAREST)
    uzis = shipped('r723/doom-spindler/uzis_idle.png')
    f = flash('doom_boss_spindler_uzis_fire.png', (47, 4, 60, 21))
    uzis.alpha_composite(f.transpose(Image.FLIP_LEFT_RIGHT), (0, 3))
    uzis.alpha_composite(f, (96 - f.width, 3))
    save(uzis, 'doom_boss_spindler_uzis_fire.png')
    old = shipped('r723/doom-spindler/wheelchair_idle.png')
    chair = Image.new('RGBA', old.size)
    chair.alpha_composite(old.crop((0, 0, 112, 97)), (0, 15))                    # wheels on the floor
    save(chair, 'r723/doom-spindler/wheelchair_idle.png')
    f = flash('doom_boss_spindler_wheelchair_fire.png', (49, 8, 63, 27))
    chair.alpha_composite(f.transpose(Image.FLIP_LEFT_RIGHT), (0, 64 - f.height // 2))
    chair.alpha_composite(f, (112 - f.width, 64 - f.height // 2))
    save(chair, 'doom_boss_spindler_wheelchair_fire.png')


# Whoever falls is the man who fought: alive he has a black mane and pale blue
# glasses, on the floor he was bald with green goggles, or grey in the wheelchair.
# Body and pose stay; bare scalp gets the living man's hair, the lenses his colour.
SCALP = {   # frame: (row, first column, last column); the rows above the old head are new tufts
    1: [(12, 28, 28), (12, 31, 31), (13, 26, 26), (13, 28, 29), (13, 31, 32), (14, 25, 33), (15, 24, 34), (16, 24, 34), (17, 25, 30)],
    2: [(29, 31, 31), (29, 34, 34), (30, 29, 32), (30, 34, 35), (31, 28, 36), (32, 28, 36), (33, 30, 35), (34, 30, 35), (35, 30, 35), (36, 30, 30), (36, 34, 35)],
    3: [(43, 11, 14), (44, 10, 14), (45, 10, 13), (46, 10, 13), (47, 10, 13), (48, 10, 13), (49, 11, 13)],
    4: [(46, 10, 11), (47, 9, 11), (48, 9, 11), (49, 9, 11), (50, 9, 12), (51, 9, 12)]}
GREY = {1: [(30, 26, 40, 30), (36, 30, 39, 31)], 2: [(19, 27, 26, 30), (17, 30, 20, 32)], 3: [(44, 40, 52, 44)], 4: [(41, 44, 47, 49)]}


def defeats():
    live = np.asarray(shipped('r723/doom-spindler/uzis_idle.png')).astype(int)
    mane = live[4:8, 41:47, :3]
    for n in range(1, 5):
        name = f'r725/doom-defeats/uzis_{n}.png'
        a = np.asarray(shipped(name)).astype(int)
        r, g, b = a[..., 0], a[..., 1], a[..., 2]
        lens = (a[..., 3] > 0) & (g > 45) & (b < g * .6) & (r < g * 1.12)
        light = np.clip(g / 188, 0, 1)[..., None]
        a[..., :3] = np.where(lens[..., None], np.array([34, 48, 62]) + light ** 1.4 * np.array([116, 134, 142]), a[..., :3])
        hair = np.zeros(lens.shape, bool)
        for y, x0, x1 in SCALP[n]:
            hair[y, x0:x1 + 1] = True
        hair &= ~lens
        for y, x in zip(*np.nonzero(hair)):
            a[y, x] = [*mane[(y * 3 + x) % 4, (x + y) % 6], 255]
        solid = a[..., 3] > 0
        rim = hair & ~nd.binary_erosion(solid, CROSS)                  # his outline is black
        a[rim, :3] = (4, 4, 6)
        save(Image.fromarray(a.astype(np.uint8), 'RGBA'), name)
    for n in range(1, 5):
        name = f'r725/doom-defeats/wheelchair_{n}.png'
        a = np.asarray(shipped(name)).astype(float)
        for x0, y0, x1, y1 in GREY[n]:
            c = a[y0:y1, x0:x1]
            grey = (c[..., 3] > 0) & (c[..., :3].max(-1) - c[..., :3].min(-1) < 40)
            c[grey, :3] = c[grey, :3] * (.36, .34, .42)
        save(Image.fromarray(a.astype(np.uint8), 'RGBA'), name)


def lift():
    """The third room of stage 6 is a part of the card of Floor 11, but there Dr. Spindler
    sits in the lift, a boss of another stage and right where the shots fly. In this room
    the lift is empty: its back wall goes on below what the painter left free of it, lit
    from the ceiling, with two seams and a handrail, and the floor in front mirrors that."""
    a = np.asarray(Image.open('sourceart/scenes/card_doom_floor11.png').convert('RGB')).astype(np.float32)
    x0, x1 = 243, 263
    wall = np.r_[a[140:149, x0 + 1:x0 + 3].reshape(-1, 3), a[140:149, x1 - 4:x1 - 2].reshape(-1, 3)].mean(0)
    grain = a[127:138, x0:x1] / a[127:138, x0 + 1:x1 - 2].mean(1, keepdims=True)      # his brush, dark at both edges
    for y in range(127, 139):
        a[y, x0:x1] *= 1 - .25 * min(1, (y - 126) / 8)
    for y in range(139, 173):
        t = (y - 139) / 33
        a[y, x0:x1] = wall * (.75 - .45 * t) * (1 - .1 * np.sin(t * np.pi)) * grain[y * 7 % 11]
    a[156, x0 + 1:x1 - 2] = a[156, x0 + 1:x1 - 2] * 1.25 + 6
    a[157, x0 + 1:x1 - 2] *= .45
    a[158, x0 + 1:x1 - 2] *= .75
    a[127:173, [249, 256]] *= .82
    f = np.linspace(0, 1, 13)[:, None]
    for y in range(180, 191):
        a[y, 246:259] = a[y, 246:259] * .3 + (a[y, 243:246].mean(0) * (1 - f) + a[y, 259:262].mean(0) * f) * .43
    room = Image.fromarray(np.clip(a[85:309, 125:381], 0, 255).astype(np.uint8))
    room.save('sourceart/bg/bg_office_lift.png', optimize=True)
    print('sourceart/bg/bg_office_lift.png', room.size)


if __name__ == '__main__':
    parts = {f.__name__: f for f in (back, bonzi, runners, turrets, items, panels, floor, lift, guns, spindler, defeats)}
    for name in sys.argv[1:] or parts:
        parts[name]()
