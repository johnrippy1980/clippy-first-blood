#!/usr/bin/env python3
"""R729: Clippy in the platform stages, cut from the paintings and put together at game size.

    python -I tools/process-r729-hero.py body|guns|fx|all [--sheet FOLDER]     (from the repository root)

body  his ground, air and ladder pictures from r729_clippy_run and r729_clippy_poses. He is a paper
      doll: one clip, one head, legs per step, arms per aim. So nothing but the pose changes between
      two moves. The head is the one of the r722 moves (slide, roll, knife), pixel for pixel, because
      those are the look every other picture has to match; only the pupils follow his aim.
      Writes the pictures and Clippy's entries in src/r720-locomotion-data.js and r720-movement-data.js.
guns  the eight guns (level and both diagonals), their pickups and HUD icons from _staging/r155.
fx    grenade, dog tag, hit spark, flames, rockets, laser, Bonzi's rings and windows, and the
      r725 pictures (hit, death, grapple, pounce) at the size of all the others.

Every pixel is solid or clear, with one closed dark outline. Needs numpy, pillow and scipy.
All pictures go to assets/sprites/r729/player: a browser may show an old file from its cache for days,
so a picture that replaces another gets a new address, and only its name in the game stays.
"""
import io, json, math, os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
import r729_cut as cut  # noqa: E402

GENAI = os.path.join(ROOT, '_reference/genai/')
SPRITES = os.path.join(ROOT, 'assets/sprites/')
HOME = 'r729/player/'       # where all of them go
K = (10, 10, 16)            # outline
W = 80                      # canvas width of every body picture; his middle is column 24
S = 38 / 252                # painting to game: he stands 40 px tall, outline included
WRITTEN = {}


def save(name, a):
    """Fresh pixels only, as a palette PNG when the colours allow it (they always do so far)."""
    a = np.asarray(a).astype(np.uint8).copy()
    a[a[..., 3] == 0] = 0
    path = SPRITES + HOME + name + '.png'
    os.makedirs(SPRITES + HOME, exist_ok=True)
    cols, idx = np.unique(a.reshape(-1, 4), axis=0, return_inverse=True)
    if len(cols) <= 256:
        im = Image.fromarray(idx.reshape(a.shape[:2]).astype(np.uint8), 'P')
        im.putpalette(cols[:, :3].astype(np.uint8).tobytes())
        im.save(path, optimize=True, transparency=cols[:, 3].astype(np.uint8).tobytes())
    else:
        Image.fromarray(a, 'RGBA').save(path, optimize=True)
    WRITTEN[name] = a


# ---------------------------------------------------------------- cutting out
_sheets = {}


def cell(sheet, i, cols=3, rows=3):
    if sheet not in _sheets:
        _sheets[sheet] = cut.cells(GENAI + sheet + '.png', cols, rows)
    return _sheets[sheet][i][0]


run = lambda i: cell('r729_clippy_run', i, 3, 2)
pose = lambda i: cell('r729_clippy_poses', i)


def box(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def stencil(im, polys, value):
    m = Image.new('L', im.size, 255 - value)
    d = ImageDraw.Draw(m)
    for p in polys:
        d.polygon(p, fill=value)
    a = np.asarray(im).copy()
    a[np.asarray(m) == 0] = 0
    return Image.fromarray(a, 'RGBA')


keep = lambda im, *polys: stencil(im, polys, 255)
erase = lambda im, *polys: stencil(im, polys, 0)


def stretch(im, at, n):
    """Insert (n > 0) or remove (n < 0) columns in a level piece of wire: longer or shorter, never thicker."""
    a = np.asarray(im)
    mid = np.repeat(a[:, at:at + 1], max(n, 0), 1)
    return Image.fromarray(np.concatenate([a[:, :at], mid, a[:, at + max(-n, 0):]], 1), 'RGBA')


PAD = 140


def swing(im, deg, about):
    """Turn a cut-out arm about his shoulder, clockwise. The result has a margin of PAD."""
    b = Image.new('RGBA', (im.width + 2 * PAD, im.height + 2 * PAD))
    b.paste(im, (PAD, PAD))
    return b.rotate(-deg, Image.NEAREST, center=(about[0] + PAD, about[1] + PAD))


# ---------------------------------------------------------------- shrinking
def lum(a):
    return (a[..., :3].astype(np.float32) * np.array([.299, .587, .114], np.float32)).sum(-1)


def grow(m):
    g = np.zeros_like(m)
    g[1:] |= m[:-1]; g[:-1] |= m[1:]; g[:, 1:] |= m[:, :-1]; g[:, :-1] |= m[:, 1:]
    return g


def part(im, ox, oy, h, s=S, solid=.5, dim=1.0, sink=0):
    """One cut-out at game size on a W x h canvas; (ox, oy) of the painting lands on the canvas's corner.

    Cloth, leather, glove and metal are averaged apart, so red never mixes with white. A wire comes
    out two pixels wide: the side towards the light bright, the other one grey, as in the r722 moves.
    `dim` darkens the arm and leg on his far side, `sink` the lower end of a long wire.
    """
    a = np.asarray(im).astype(np.float32)
    al, r, g, b, light = a[..., 3] > 0, a[..., 0], a[..., 1], a[..., 2], lum(a)
    red = al & (r - g > 70) & (r - b > 60) & (g < 110) & (r > 90)
    brown = al & ~red & (r - b > 28) & (r > g) & (light > 28)
    grey = al & ~red & ~brown
    dark = grey & (light < 62)
    grey &= ~dark
    thick = nd.binary_opening(grey & (light < 150), iterations=5)
    glove = nd.binary_dilation(thick, iterations=7) & grey & (light < 175)
    body = np.asarray(cut.peel(im))[..., 3] > 0         # without the painted outline
    masks = [red & body, brown & body, glove & body, grey & ~glove & body, dark & body]
    p = 600
    frame = (p + ox, p + oy, p + ox + W / s, p + oy + h / s)
    small = lambda x: np.asarray(Image.fromarray(np.pad(x.astype(np.float32), p)).resize((W, h), Image.BOX, box=frame))
    cov = np.stack([small(m) for m in masks])
    col = np.stack([np.dstack([small(a[..., i] * m) / np.maximum(small(m), 1e-5) for i in range(3)]) for m in masks])
    kind = (cov * np.array([1, 1, 1, 1, .85])[:, None, None]).argmax(0)
    on = cov.sum(0) >= solid
    # The painted soles are grey too, but rubber: as wire they shone under his boots.
    sole = on & (kind == 3) & nd.binary_dilation(on & (kind == 1), np.ones((3, 3))) & ~np.pad(on, ((0, 1), (0, 0)))[1:]
    kind[sole] = 4
    out = np.zeros((h, W, 4), np.uint8)
    wire = np.pad(on & (kind == 3), 1)
    left, right, above, below = wire[1:-1, :-2], wire[1:-1, 2:], wire[:-2, 1:-1], wire[2:, 1:-1]
    for y, x in zip(*np.nonzero(on)):
        c = col[kind[y, x], y, x]
        if kind[y, x] == 0:
            v = c[0] / 235
            t = 230 if v > .93 else 180 if v > .75 else 112
            q = (t, 0 if t < 200 else 6, 4 if t > 200 else 16)
        elif kind[y, x] == 1:
            f = min(1.12, max(.3, (lum(c[None, None])[0, 0] - 42) / 72)) * dim
            q = (c[0] * f * .84, c[1] * f * .76, c[2] * f * .68)
        elif kind[y, x] == 2:
            t = np.clip((c.mean() - 62) * 1.5 + 30, 20, 205) * dim
            q = (t, t * .95, t * .93)
        elif kind[y, x] == 3:
            lit = (not left[y, x]) * .8 + (not above[y, x]) - (not right[y, x]) * .8 - (not below[y, x])
            v = c.mean() / 195
            if lit > .3:
                t = 250 if v > 1.12 else 214 * (.5 + .5 * v)
            elif lit < -.3:
                t = 92 * (.6 + .4 * v)
            else:
                t = 160 * (.45 + .55 * v)
            t = min(252, t * (1 + sink * (.4 - y / h))) * dim
            q = (t * .98, t * .985, t * 1.03 + 4)
        else:
            q = (12, 12, 18)
        out[y, x] = (*[int(np.clip(v, 0, 255)) for v in q], 255)
    return out


def put(dst, src, ring=True):
    """Lay a part over the picture; a dark line separates it from what is behind."""
    m = src[..., 3] > 0
    if ring:
        dst[grow(m) & ~m & (dst[..., 3] > 0)] = (*K, 255)
    dst[m] = src[m]


def close(dst):
    m = dst[..., 3] > 0
    dst[grow(m) & ~m] = (*K, 255)
    return dst


# ---------------------------------------------------------------- the head
# r722_clippy_somersault_1's loop, band and eyes with the left wire set upright.
INK = {'K': (8, 8, 14), 'd': (40, 38, 48), 'g': (86, 86, 98), 'm': (138, 140, 150), 'l': (196, 198, 204),
       'W': (251, 251, 251), 'w': (224, 224, 222), 'R': (236, 10, 8), 'r': (198, 0, 4), 'q': (142, 0, 16), 'p': (88, 0, 20)}
LOOP_AND_BAND = '''
.....KKKKK......
....KdgwWWldK...
...KglmdddgWdK..
..KdwgKKKKKdlK..
qRKgmKrRRrrRRrK.
pqqqrrrRRRRrrqqK
qpprrqpKKKKKKpK.
'''
EYES = {'level': '''
KpKdgKmlmdKmgKK.
.KmgKlWWWggKmmK.
.KmgdWWWKKKWWWmK
.KmgdwWKKKKWlWKK
.KmgKlWKKKgWKKKK
.KmgddlmKKKlwKKK
.KmgKKKKKKKKKKK.
''', 'high': '''
KpKdgKmlKKKmKKK.
.KmgKlWWKKKlWKK.
.KmgdWWWKKKWWKKK
.KmgdwWWWWKWWWmK
.KmgKlWWWwgWWWgK
.KmgddlwlgKlwlKK
.KmgKKKKKKKKKKK.
''', 'up': '''
KpKdgKmKKKdKKKK.
.KmgKlWKKKgKKKK.
.KmgdWWWKWKWKKmK
.KmgdwWWWWKWWWmK
.KmgKlWWWwgWWWgK
.KmgddlwlgKlwlKK
.KmgKKKKKKKKKKK.
''', 'low': '''
KpKdgKmlmdKmgKK.
.KmgKlWWWwgKwwK.
.KmgdWWWWWKWWWmK
.KmgdwWWKKKWWKKK
.KmgKlWKKKKWKKKK
.KmgddmKKKKlKKKK
.KmgKKKKKKKKKKK.
'''}


def head(dst, look, x=16, y=0):
    for j, row in enumerate((LOOP_AND_BAND.strip('\n') + '\n' + EYES[look].strip('\n')).split('\n')):
        for i, c in enumerate(row):
            if c != '.':
                dst[y + j, x + i] = (*INK[c], 255)


def tails(kind, h, x=16, y=5):
    """The two ends of the bandana, hung on the knot at (x, y): 'hang', or 0-5 for the running sheet."""
    s = .19 if kind == 'hang' else .16
    if kind == 'hang':
        im, end, mid = keep(pose(0), box(0, 20, 56, 86)), 56, 40
    else:
        im = keep(run(kind), box(0, 0, [98, 86, 96, 94, 98, 98][kind], 106))
        end, mid = [97, 82, 95, 93, 97, 97][kind], 57
    p = part(im, end - (x - .4) / s, mid - (y + .6) / s, h, s, solid=.3 if kind == 'hang' else .4)
    p[y:y + 2, x - 2:x, 3] = 255        # tied on, not floating beside the knot
    m = np.pad(p[..., 3] > 0, 1)
    for j, i in zip(*np.nonzero(p[..., 3])):
        up, down = m[j, i + 1], m[j + 2, i + 1]
        p[j, i, :3] = (112, 0, 20) if up and not down else (236, 10, 8) if down and not up else (198, 0, 4)
    p[y:y + 2, x - 1, :3] = (142, 0, 16)
    return p


# ---------------------------------------------------------------- the clip, his arms and legs
TALL = 44                               # canvas height with room above his head for the bandana to fly up
WIDER = 8                               # the painted clip is a little slimmer than the r722 one
AT = (65 - 18.1 / S, 256 - 39 / S)      # painting to canvas: left wire in columns 18-19, soles on row 39


def clip():
    a = np.asarray(pose(0)).copy()
    a[96:124, 110:136] = a[124:152, 110:136]        # the wire behind the arm
    a[80:98, 126:136] = a[124:142, 126:136]
    inner = a[86:170, 80:114].copy()                # the small loop a touch to the right: two clean pixels wide,
    a[86:170, 77:114] = 0                           # and nothing left between it and the big one
    a[86:170, 83:117] = np.where(inner[..., 3:] > 0, inner, a[86:170, 83:117])
    im = keep(Image.fromarray(a, 'RGBA'), [(56, 60), (92, 60), (92, 84), (112, 84), (112, 60), (136, 60), (136, 176),
                                          (124, 188), (112, 198), (80, 198), (66, 184), (56, 176)])
    return stretch(im, 100, WIDER)


def planted_legs(h=TALL):
    im = keep(pose(0), [(16, 262), (16, 226), (48, 206), (60, 186), (66, 184), (78, 196), (74, 214), (76, 262)],
              [(100, 262), (100, 224), (108, 196), (124, 186), (136, 212), (170, 232), (170, 262)])
    return part(stretch(im, 100, WIDER), AT[0], AT[1] + (40 - h) / S, h)


def arms():
    """aim: near arm, far arm, turn, shoulder, shift in game pixels, middle of the near fist"""
    level, high, low = pose(0), pose(2), pose(3)
    up_near = keep(high, [(98, 96), (112, 122), (150, 102), (182, 76), (206, 76), (212, 52), (200, 34), (186, 28), (170, 42), (166, 56), (128, 82)])
    up_far = keep(high, [(190, 16), (224, 16), (224, 62), (208, 66), (212, 50), (202, 34), (186, 28)])
    return {
        'level': (keep(level, [(96, 100), (156, 100), (156, 84), (192, 84), (192, 128), (156, 128), (156, 122), (96, 122)]),
                  keep(level, box(126, 90, 156, 100), box(189, 78, 223, 122)), 0, (103, 110), (1, 5), (174, 106)),
        'high': (up_near, up_far, 15, (106, 110), (1, 5), (190, 53)),
        'up': (up_near, up_far, -3, (106, 110), (3, 5), (190, 53)),
        'low': (keep(low, [(94, 94), (110, 94), (158, 132), (176, 130), (184, 148), (180, 172), (166, 180), (146, 172), (142, 148), (94, 116)]),
                keep(low, [(128, 100), (140, 104), (164, 124), (160, 132), (128, 112)], [(184, 132), (208, 132), (208, 180), (172, 180), (182, 170), (186, 150)]),
                0, (100, 102), (0, 1), (165, 152)),
    }


HIP = 9          # the torso pictures end this many pixels above his soles


def rows(m):
    """a mask as [x, y, length] rows"""
    out = []
    for y in range(m.shape[0]):
        d = np.flatnonzero(np.diff(np.concatenate([[0], m[y].astype(np.int8), [0]])))
        out += [[int(a), y, int(b - a)] for a, b in zip(d[::2], d[1::2])]
    return out


def front(picture, hand):
    """what has to be drawn again over the gun: the near arm and fist with their outline"""
    m = hand[..., 3] > 0
    return rows((m | grow(m)) & (picture[..., 3] > 0))


def torso(aim, h=40 - HIP):
    near, far, turn, (sx, sy), (dx, dy), (fx, fy) = arms()[aim]
    pad = 0
    if turn:
        near, far, pad, t = swing(near, turn, (sx, sy)), swing(far, turn, (sx, sy)), PAD, math.radians(turn)
        fx, fy = sx + (fx - sx) * math.cos(t) - (fy - sy) * math.sin(t), sy + (fx - sx) * math.sin(t) + (fy - sy) * math.cos(t)
    ox, oy = AT[0] - dx / S, AT[1] - dy / S
    d = np.zeros((h, W, 4), np.uint8)
    put(d, part(far, ox + pad, oy + pad, h, dim=.62))
    put(d, part(clip(), *AT, h, sink=.35))
    head(d, aim)
    hand = part(near, ox + pad, oy + pad, h)
    put(d, hand)
    close(d)
    d[5:7, 15] = 0          # the bandana's ends, on the picture behind, join the knot here
    return d, {'grip': [round((fx - ox) * S), round((fy - oy) * S)], 'front': front(d, hand)}


# Running: the leg planted in steps 1-3 swings in steps 4-6. The sheet paints both halves alike,
# so near and far are told apart by brightness here.
LEG = .122
MID = [157, 143, 150, 153, 158, 157]
FAR = .64


def leg(step, right, h=TALL, dx=0, dy=0, dim=1.0):
    c, k = run(step), step % 3
    if k == 0:
        p = [(162, 258), (170, 246), (182, 244), (196, 258), (214, 296), (300, 280), (300, 364), (200, 364), (196, 310), (170, 272)] if right else \
            [(0, 262), (110, 232), (128, 238), (142, 250), (130, 262), (80, 300), (80, 364), (0, 364)]
    elif k == 1:
        o = 22 if step == 4 else 0
        p = [(138, 254), (156, 250), (168, 266), (168, 300), (210, 322), (210, 364), (112, 364), (118, 306), (140, 300)] if right else \
            [(0, 220), (74, 250), (100, 250), (122, 248), (124, 268), (110, 284), (60, 292), (40, 306), (0, 306)]
        p = [(x + o, y) for x, y in p]
    else:
        o = 6 if step == 5 else 0
        p = [(184, 222), (214, 222), (228, 240), (222, 266), (240, 296), (240, 332), (150, 332), (150, 284), (176, 262), (200, 262), (200, 246), (182, 250)] if right else \
            [(116, 250), (142, 250), (142, 300), (172, 322), (172, 364), (86, 364), (96, 300), (112, 298)]
        p = [(x + o, y) for x, y in p]
    return part(keep(c, p), MID[step] - (23.7 + dx) / LEG, 357 - (h - 1 + dy) / LEG, h, LEG, dim=dim)


def lower(far, near, tail, *behind, h=TALL, shut=True):
    """legs and bandana ends: everything that lies behind a torso picture. Not `shut` when more is to be
    laid over them before the outline: closed twice, it came out two pixels thick."""
    d = np.zeros((h, W, 4), np.uint8)
    for b in behind:
        put(d, b)
    put(d, tails(tail, h, y=h - 35))
    for p in (far, near):
        put(d, p)
    return close(d) if shut else d


def running(i):
    near = [1, 1, 0, 0, 0, 1][i]
    return lower(leg(i, 1 - near, dim=FAR), leg(i, near), i)


rising = lambda *b, **k: lower(leg(5, 0, dim=FAR), leg(5, 1, dy=-1), 4, *b, **k)
floating = lambda *b, **k: lower(leg(1, 0, dy=-1, dim=FAR), leg(5, 1, dy=-2), 1, *b, **k)
falling = lambda *b, **k: lower(leg(0, 0, dx=1, dy=-1, dim=FAR), leg(0, 1, dx=-1), 5, *b, **k)


def standing():
    d = np.zeros((TALL, W, 4), np.uint8)
    put(d, tails('hang', TALL, y=TALL - 35))
    put(d, planted_legs())
    return close(d)


def joined(legs, top, meta, drop=0):
    """the same as r720-player-art.js puts together: a whole figure with level arms"""
    d = legs.copy()
    y = d.shape[0] - HIP - top.shape[0] + drop
    m = top[..., 3] > 0
    d[y:y + top.shape[0]][m] = top[m]
    return d, {'grip': [meta['grip'][0], meta['grip'][1] + y], 'front': [[x, j + y, n] for x, j, n in meta['front']]}


# ---------------------------------------------------------------- arms above his head: ladder and ledge
def raised(right, dx, dy, h, dim=1.0):
    im = pose(1)
    im = keep(im, [(126, -2), (158, -2), (158, 40), (148, 50), (146, 100), (134, 100), (134, 50), (124, 40)]) if right else \
        keep(im, [(84, -2), (124, -2), (124, 30), (116, 46), (110, 60), (100, 120), (94, 142), (78, 142), (80, 110), (90, 60), (92, 46), (84, 30)])
    return part(im, AT[0] - dx / S, 4 - (1 + dy) / S, h, dim=dim)


def reaching(legs, near_dy, far_dy, h=50, look='high'):
    d = np.zeros((h, W, 4), np.uint8)
    d[h - legs.shape[0]:] = legs
    put(d, raised(1, 4, far_dy, h, FAR))
    put(d, part(clip(), AT[0], AT[1] - (h - 40) / S, h, sink=.35))
    head(d, look, y=h - 40)
    put(d, raised(0, -5, near_dy, h))
    return close(d)


def climbing(i):
    legs = [lambda **k: lower(leg(2, 1, dy=-1, dim=FAR), leg(2, 0), 3, **k), floating,
            lambda **k: lower(leg(5, 0, dim=FAR), leg(5, 1, dy=-1), 4, **k), floating][i](shut=False)
    return reaching(legs, *[(0, 6), (2, 4), (6, 0), (4, 2)][i])


# ---------------------------------------------------------------- low poses
def low_pose(body, near, far, h, at, hx, shift, fist, tail='hang', tail_at=None, forearm=None):
    ox, oy = at
    sx, sy = shift
    d = np.zeros((h, W, 4), np.uint8)
    put(d, tails(tail, h, *(tail_at or (hx, 5))))
    if far is not None:
        put(d, part(far, ox - sx / S, oy - sy / S, h, dim=.62))
    put(d, part(body, ox, oy, h))
    d[:13, hx + 1:hx + 15] = 0
    head(d, 'level', hx)
    if forearm is not None:         # he lies on it: two pixels lower than painted, or his head would hide it
        put(d, part(forearm, ox, oy - 2 / S, h))
    hand = part(near, ox - sx / S, oy - sy / S, h)
    put(d, hand)
    close(d)
    return d, {'grip': [round((fist[0] - ox) * S + sx), round((fist[1] - oy) * S + sy)], 'front': front(d, hand)}


def crouching(h=28):
    c = pose(5)
    body = erase(c, box(0, 0, 212, 60), box(0, 60, 62, 84), box(0, 60, 58, 92), box(108, 60, 212, 66), box(90, 80, 212, 99), box(150, 60, 212, 108))
    near = keep(c, [(88, 76), (142, 76), (146, 64), (182, 64), (182, 108), (146, 108), (142, 102), (88, 102)])
    far = keep(c, box(124, 76, 144, 86), box(182, 60, 212, 104))
    return low_pose(body, near, far, h, (-82.5, 190 - (h - 1) / S), 17, (1, 9), (162, 86))


def kneeling(h=28):
    c = pose(6)
    body = erase(c, box(0, 0, 58, 106), box(58, 0, 140, 50), box(108, 0, 140, 66), box(140, 60, 197, 118), box(116, 88, 142, 106))
    near = keep(c, [(104, 88), (140, 88), (144, 76), (170, 74), (180, 84), (180, 112), (144, 114), (140, 106), (112, 106)])
    far = keep(c, box(130, 82, 144, 90), [(162, 66), (194, 66), (194, 104), (182, 106), (182, 84), (170, 74)])
    return low_pose(body, near, far, h, (100 - 26 / S, 192 - (h - 1) / S), 15, (3, 8), (162, 94))


def crawling(i, h=18):
    """`anchor` is column 32 here: the legs trail far behind him"""
    c, w = pose(7 + i), 27
    if i == 0:
        body = erase(c, box(140, 0, 338, 44), box(140, 0, 206, 72), box(238, 0, 338, 72), box(282, 60, 338, 112))
        near, far = keep(c, box(280, 64, 314, 112)), keep(c, box(312, 62, 338, 104))
        gap, neck, wrist, fist, sole = 152, 222, 276, 298, 106
    else:
        body = erase(c, box(112, 0, 312, 44), box(112, 0, 182, 68), box(214, 0, 312, 72), box(257, 60, 312, 112))
        near, far = keep(c, box(255, 62, 292, 112)), keep(c, box(288, 60, 312, 104))
        gap, neck, wrist, fist, sole = 146, 198, 252, 274, 112
    forearm = stretch(stretch(keep(c, box(150, 78, 257, 100)), wrist, w), gap, -26) if i else None
    body = stretch(stretch(body, wrist, w), gap, -26)
    near, far = (stretch(stretch(p, 20, w), 10, -26) for p in (near, far))
    fist, neck = fist + w - 26, neck - 26
    ox = fist - 50 / S
    hx = round((neck - ox) * S) - 3
    return low_pose(body, near, far, h, (ox, sole - (h - 1) / S), hx, (0, 0), (fist, 88), [0, 3][i], (hx, 4), forearm)


# ---------------------------------------------------------------- his pictures and their data
def bodies():
    ground, air = {}, {}

    def add(table, key, file, meta, picture=None):
        if picture is not None:
            save(file, picture)
        table[key] = file, dict(character='clippy', pose=key.split('clippy_')[1], **meta)

    tops = {aim: torso(aim) for aim in ('level', 'high', 'up', 'low')}
    # Whole figures: standing, running, jumping with level arms. The brawler uses them too.
    a, meta = joined(standing(), *tops['level'])
    for key in ('r720_clippy_idle', 'r729_clippy_idle'):
        add(ground, key, 'clippy_idle', dict(anchorX=24, **meta), a)
    drops = [0, 1, 0, 0, 1, 0]          # his body rises and falls by a pixel
    for i in range(6):
        a, meta = joined(running(i), *tops['level'], drops[i])
        add(ground, f'r729_clippy_run_{i + 1}', f'clippy_run_{i + 1}', dict(anchorX=24, **meta), a)
    # The same in two parts, for every other aim.
    add(ground, 'r720_clippy_legs_idle', 'clippy_legs_idle', dict(anchorX=24), standing())
    for i in range(6):
        add(ground, f'r720_clippy_legs_run_{i + 1}', f'clippy_legs_run_{i + 1}', dict(anchorX=24, drop=drops[i]), running(i))
    for aim, (a, meta) in tops.items():
        name = 'torso' if aim == 'level' else f'torso_{aim}'
        add(ground, 'r720_clippy_' + name, 'clippy_' + name, dict(anchorX=24, **meta), a)
    for name, (a, meta), anchor in (('crouch', crouching(), 24), ('crouch_brace', kneeling(), 24), ('crawl_1', crawling(0), 32), ('crawl_2', crawling(1), 32)):
        add(ground, 'r720_clippy_' + name, 'clippy_' + name, dict(anchorX=anchor, **meta), a)
    for name, f in (('rise', rising), ('apex', floating), ('fall', falling)):
        a, meta = joined(f(), *tops['level'], 2)
        add(air, f'r720_clippy_jump_{name}', f'clippy_jump_{name}', dict(anchorX=24, **meta), a)
        add(air, f'r720_clippy_legs_{name}', f'clippy_legs_{name}', dict(anchorX=24, drop=2), f())
    ladder = np.zeros((50, W, 4), np.uint8)
    ladder[50 - TALL:] = lower(leg(2, 1, dy=-1, dim=FAR), leg(2, 0), 3, shut=False)
    put(ladder, raised(1, 4, 0, 50, FAR))
    add(air, 'r720_clippy_legs_climb', 'clippy_legs_climb', dict(anchorX=24), close(ladder))
    for i in range(4):
        add(air, f'r720_clippy_climb_{i + 1}', f'clippy_climb_{i + 1}', dict(anchorX=24, grip=None), climbing(i))
    add(air, 'r720_clippy_ledge_hang', 'clippy_ledge_hang', dict(anchorX=24, grip=None, sink=21), reaching(rising(shut=False), 0, 0))
    # Halfway up a ledge he kneels, then crouches: the ground pictures again.
    add(air, 'r720_clippy_ledge_pullup', 'clippy_crouch_brace', dict(anchorX=24, grip=None))
    file, meta = ground['r720_clippy_crouch']
    air['r720_clippy_landing'] = file, dict(meta, pose='landing')
    write_data('src/r720-locomotion-data.js', 'R720_LOCOMOTION', ground)
    write_data('src/r720-movement-data.js', 'R720_MOVEMENT', air)


def write_data(path, const, entries):
    """Clippy's entries in a data module, one line each; Bonzi's stay as they are."""
    path = os.path.join(ROOT, path)
    text = open(path).read()
    dump = lambda d: ',\n'.join(f'  {json.dumps(k)}: {json.dumps(v)}' for k, v in d.items()) + ',\n'
    for tag, new in (('_MANIFEST', {k: HOME + f + '.png' for k, (f, _) in entries.items()}), ('_DATA', {k: m for k, (_, m) in entries.items()})):
        start = text.index('{\n', text.index(f'export const {const}{tag}')) + 2
        text = text[:start] + dump(new) + text[text.index('  "r720_bonzi_', start):]
    open(path, 'w').write(text)


# ---------------------------------------------------------------- guns
GUNS = os.path.join(ROOT, '_staging/r155/weapon_%s_raw.png')
# width in the hand without outline; brightness, gamma and colour of the reduction; in the painting:
# where the trigger hand holds it and the end of the barrel
GUN = {
    'mg': (23, (1.75, .9, 1.2), (225, 690), (1016, 400)),
    'shotgun': (28, (1.5, .9, 1.45), (190, 570), (940, 420)),
    'spread': (25, (1.45, .88, 1.55), (235, 590), (930, 470)),
    'laser': (30, (1.6, .8, 1.35), (290, 545), (970, 500)),
    'flame': (25, (1.6, .86, 1.4), (265, 630), (830, 500)),
    'homing': (28, (1.45, .88, 1.5), (220, 560), (980, 470)),
    'thunder': (27, (1.45, .85, 1.4), (190, 530), (960, 480)),
    'chainsaw': (36, (1.5, .88, 1.45), (150, 520), (1000, 555)),
}
_guns = {}


def painted_gun(name):
    """Graded painting and its outline mask. One accent colour per gun, laid over the painting's own light and shade."""
    if name in _guns:
        return _guns[name]
    a = np.asarray(Image.open(GUNS % name).convert('RGB'))
    lab, _ = nd.label(a.max(-1) <= 20)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    al = ~np.isin(lab, edge[edge > 0])
    lab, n = nd.label(al)
    size = nd.sum(al, lab, np.arange(1, n + 1))
    al = np.isin(lab, np.arange(1, n + 1)[np.asarray(size) > 1500])
    f = a.astype(np.float32)
    light = (f * [.299, .587, .114]).sum(-1, keepdims=True)
    y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    r, g, b = f[..., 0], f[..., 1], f[..., 2]
    if name == 'mg':            # all steel: its curved magazine in brass
        m = (x > 470) & (x < 720) & (y > 555) & ((x - 470) * 1.2 < (y - 520) * 1.9)
        f = np.where(m[..., None], light * [1.9, 1.42, .62] + [26, 16, 0], f)
    elif name == 'chainsaw':    # a clean blade, only the stains stay red
        f = np.where(((x > 440) & (r - g < 46))[..., None], light * [.98, 1.0, 1.06], f)
    elif name == 'homing':      # the nose of the rocket in the same red as its shots
        f = np.where(((x > 860) & (r - g > 40) & (b > g))[..., None], light * [2.6, .75, .4] + [40, 0, 0], f)
    gain, gamma, colour = GUN[name][1]
    f = f / 255
    light = (f * [.299, .587, .114]).sum(-1, keepdims=True)
    f = np.clip(light + (f - light) * colour, 0, 1) ** gamma * gain * 255 + 6
    _guns[name] = np.clip(f, 0, 255), al
    return _guns[name]


def gun(name, width=None, turn=0, solid=.5, ring=True):
    """A gun `width` pixels long when level, turned clockwise at full size, lit from above.
    Returns the picture and where grip and barrel end lie in it."""
    f, al = painted_gun(name)
    wide, _, grip, tip = GUN[name]
    xs = np.nonzero(al)[1]
    scale = (width or wide) / (xs.max() + 1 - xs.min())
    points = [np.array(p, float)[::-1] for p in (grip, tip)]        # y, x
    if turn:
        p, t = 400, math.radians(turn)
        layers = np.pad(np.dstack([f * al[..., None], al * 255.]), ((p, p), (p, p), (0, 0)))
        m = np.array([[math.cos(t), -math.sin(t)], [math.sin(t), math.cos(t)]])
        c = (np.array(layers.shape[:2]) - 1) / 2
        layers = np.dstack([nd.affine_transform(layers[..., i], m, offset=c - m @ c, order=1) for i in range(4)])
        al = layers[..., 3] > 127
        f = layers[..., :3] / np.maximum(layers[..., 3:] / 255, 1e-3)
        points = [m.T @ (q + p - c) + c for q in points]
    ys, xs = np.nonzero(al)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    f, cover = f[y0:y1, x0:x1], al[y0:y1, x0:x1].astype(np.float32)
    w, h, k = max(1, round((x1 - x0) * scale)), max(1, round((y1 - y0) * scale)), 4
    to = lambda x, n: np.asarray(Image.fromarray(x.astype(np.float32)).resize((w * n, h * n), Image.BOX))
    # Halfway down, sharpen a little: rivets, slots and barrels survive the second step.
    big = to(cover, k)
    rgb = np.dstack([to(f[..., i] * cover, k) for i in range(3)]) / np.maximum(big, 1e-4)[..., None]
    soft = np.maximum(nd.gaussian_filter(big, 2.2), 1e-4)
    blur = np.dstack([nd.gaussian_filter(rgb[..., i] * big, 2.2) / soft for i in range(3)])
    rgb = np.clip(rgb + (rgb - blur) * .7, 0, 255)
    alpha = to(big, 1)
    rgb = np.dstack([to(rgb[..., i] * big, 1) for i in range(3)]) / np.maximum(alpha, 1e-4)[..., None]
    on = np.pad(alpha >= solid, 1)
    lid, floor = on[1:-1, 1:-1] & ~on[:-2, 1:-1], on[1:-1, 1:-1] & ~on[2:, 1:-1]
    rgb = np.where(lid[..., None], rgb * 1.32 + 10, np.where(floor[..., None], rgb * .62, rgb))
    out = Image.fromarray(np.dstack([np.clip(rgb, 0, 255), on[1:-1, 1:-1] * 255.]).astype(np.uint8), 'RGBA')
    if ring:
        out = cut.outline(out, K)
    return np.asarray(out), [(round((q[1] - x0) * w / (x1 - x0)) + ring, round((q[0] - y0) * h / (y1 - y0)) + ring) for q in points]


def guns():
    for name in GUN:
        table = []
        turns = ((0, ''), (-45, '_high'), (-21, '_crouch'), (-32, '_crawl')) if name == 'chainsaw' else ((0, ''), (-45, '_high'), (45, '_low'))
        for turn, tag in turns:             # the saw follows its cutting line, not the aim; raised only for the first swing
            a, (grip, tip) = gun(name, turn=turn)
            save(f'weapon_{name}{tag}', a)
            table.append(f'{tag[1:] or "grip"} {list(grip)}' + ('' if turn else f', tip {list(tip)}'))
        print(f"    {name.upper()}: {', '.join(table)}")
        # On the ground: 18 px high, lying on the bottom row. The laser is so slim that it was only a
        # line there: it leans on its stock and shows its whole length. In the HUD: 14 x 8.
        a = gun(name, 22, -32, solid=.4)[0] if name == 'laser' else gun(name, 16, solid=.4)[0]
        save(f'pickup_{name}', np.concatenate([np.zeros((18 - a.shape[0], a.shape[1], 4), np.uint8), a]))
        save(f'weapon_icon_{name}', centred(gun(name, 14, solid=.4, ring=False)[0], 14, 8))
    launcher = Image.open(SPRITES + 'r720/locomotion/banana_launcher.png').convert('RGBA')
    save('weapon_icon_banana', centred(reduced(launcher, 13, 8, .45), 14, 8))


# ---------------------------------------------------------------- things thrown, shot and dropped
BEFORE = '3c46152'      # the last release with the old files; everything redone from shipped pictures starts there


def shipped(name):
    """A picture (or text file) as it was before this pass, so running the tool twice changes nothing."""
    path = name if '.' in name else f'assets/sprites/{name}.png'
    data = subprocess.run(['git', 'show', f'{BEFORE}:{path}'], cwd=ROOT, capture_output=True, check=True).stdout
    return data.decode() if '.' in name else Image.open(io.BytesIO(data)).convert('RGBA')


def reduced(im, w, h, solid=.5, sharp=.5):
    """Area average with straight alpha, every pixel solid or clear."""
    a = np.asarray(im).astype(np.float32)
    al = a[..., 3] / 255
    to = lambda x: np.asarray(Image.fromarray(x.astype(np.float32)).resize((w, h), Image.LANCZOS if min(im.size) < 64 else Image.BOX))
    cov = to(al)
    rgb = np.dstack([to(a[..., i] * al) for i in range(3)]) / np.maximum(cov, .05)[..., None]
    if sharp:
        rgb += (rgb - np.dstack([nd.uniform_filter(rgb[..., i], 3) for i in range(3)])) * sharp
    return np.dstack([np.clip(rgb, 0, 255), np.where(cov >= solid, 255, 0)]).astype(np.uint8)


def framed(a, color=K):
    return np.asarray(cut.outline(Image.fromarray(a, 'RGBA'), color))


def centred(a, w, h):
    d = np.zeros((h, w, 4), np.uint8)
    y, x = (h - a.shape[0]) // 2, (w - a.shape[1]) // 2
    d[y:y + a.shape[0], x:x + a.shape[1]] = a
    return d


def items():
    """One painting each for the pickup and the thing itself: grenade, dog tag."""
    bare = lambda sheet, i, n: cut.peel(cell(sheet, i, n, n), 6)
    grenade, tag = bare('r729_items', 8, 3), bare('r729_shots', 11, 4)
    g = reduced(grenade, 8, 12).astype(np.float32)
    g[..., :3] = np.clip(g[..., :3] * 1.3 + 12, 0, 255)         # olive drab, but not lost on a dark floor
    save('pickup_grenade', centred(framed(g.astype(np.uint8)), 14, 14))
    save('pickup_tag', framed(reduced(tag, 11, 12, sharp=.9)))


def sparks():
    """Where a shot lands: a small star, the whole star, its points flying apart."""
    star = cell('r729_shots', 14, 4, 4)
    whole = centred(reduced(star, 15, 15, .34), 15, 15)
    y, x = np.mgrid[0:15, 0:15]
    late = whole.copy()
    late[np.hypot(y - 7, x - 7) < 4.2] = 0
    for i, a in enumerate((centred(reduced(star, 9, 9, .4), 15, 15), whole, late), 1):
        save(f'fx_spark_{i}', a)
        save(f'fx_spark_cold_{i}', a[..., [2, 1, 0, 3]])        # laser and thunder: blue points


def flames():
    """The flamethrower's stream, from fire that already ships. Rows are ages: a white-hot jet, two sizes of
    tongue (the standing flames laid on their side), clouds cut out of the big fireball, smoke with sparks
    in it. Four different ones in each row, so that neighbours in the stream never look alike."""
    C = 20
    lying = lambda i: shipped(f'ambient_fire_{i}').crop(shipped(f'ambient_fire_{i}').getbbox()).transpose(Image.ROTATE_270)

    def hot(a, gain, add):      # brighter, and the bright parts towards white
        a = a.astype(np.float32)
        a[..., :3] = np.clip(a[..., :3] * gain + add + np.maximum(0, lum(a) - 90)[..., None] * [.2, .9, 1.4], 0, 255)
        return a.astype(np.uint8)

    def piece(a, cx, cy, rx, ry, seed, wild):       # an uneven blob of a painting
        rng = np.random.default_rng(seed)
        y, x = np.mgrid[0:48, 0:48]
        turn = np.arctan2(y - cy, x - cx)
        edge = 1 + sum(rng.uniform(.03, wild) * np.sin(k * turn + rng.uniform(0, 6.3)) for k in (2, 3, 5))
        a = np.where((np.hypot((x - cx) / rx, (y - cy) / ry) < edge)[..., None], a, 0).astype(np.uint8)
        im = Image.fromarray(a, 'RGBA')
        return np.asarray(im.crop(im.getbbox()))[:C, :C]

    tongues = lambda sizes, solid, gain, add: [hot(reduced(lying(i), w, h, solid, 0), gain, add) for i, w, h in sizes]
    boom, ash = (np.asarray(shipped(f'ambient_explosion_{i}')).copy() for i in (2, 3))
    r, g, b, al = (boom[..., i].astype(int) for i in range(4))
    boom[..., 3] = np.where(((r - b > 60) | ((r > 190) & (g > 130))) & (al > 120), 255, 0)      # its fire, not its smoke
    boom[..., :3] = boom[..., :3] * [1, .74, .5]
    ash[..., 3] = np.where(ash[..., 3] > 120, 255, 0)
    rows = [
        tongues(((1, 11, 5), (2, 12, 5), (3, 10, 6), (4, 12, 6)), .4, 1.5, [60, 70, 30]),
        tongues(((2, 15, 8), (4, 16, 9), (1, 14, 9), (3, 16, 8)), .42, 1.3, [30, 44, 6]),
        tongues(((3, 19, 13), (1, 18, 14), (4, 20, 13), (2, 19, 12)), .45, 1.15, [14, 22, 0]),
        [piece(boom, *q, .1) for q in ((18, 20, 8, 6.8, 1), (30, 18, 7.6, 7, 2), (20, 31, 8, 6.4, 3), (31, 30, 7, 7.6, 4))],
        [piece(ash, *q, .12) for q in ((14, 13, 7.5, 7.5, 1), (33, 14, 7, 7, 2), (12, 31, 7, 7, 3), (33, 33, 7.5, 7.5, 4))],
    ]
    sheet = np.concatenate([np.concatenate([centred(a, C, C) for a in row], 1) for row in rows])
    sheet[..., :3] = np.asarray(Image.fromarray(sheet[..., :3]).quantize(120, dither=Image.Dither.NONE).convert('RGB'))
    save('fx_flames', sheet)        # 120 colours: a third of the bytes


def shots():
    for i in (1, 2):
        rocket = shipped(f'proj_missile_{i}')
        save(f'proj_missile_{i}', framed(reduced(rocket.crop(rocket.getbbox()), 26, 7, .45, .6)))
        # the ball of light drawn out along its flight: a lance
        ball = shipped('proj_laser_2' if i == 2 else 'proj_laser')
        a = reduced(ball.crop(ball.getbbox()), 22 if i == 1 else 20, 5, .3, .9)
        y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]]
        tip = np.abs(x - (a.shape[1] - 1) / 2) / (a.shape[1] / 2)
        a[np.abs(y - 2) > 2.4 - 2.2 * tip ** 3] = 0
        core = (np.abs(y - 2) < 1) & (tip < .8)
        a[core] = (235, 255, 255, 255)
        save(f'proj_laser{"_2" if i == 2 else ""}', centred(framed(a, (10, 40, 90)), 24, 7))


def bonzi():
    """His scream: the one whole ring of the old sheet, moved outward without growing thicker.
    His windows: a light body and a frame behind what was left of them."""
    r = np.asarray(shipped('scream_ring_4')).astype(np.float32)
    y, x = np.mgrid[0:r.shape[0], 0:r.shape[1]]
    d = np.hypot(x - 32, y - 31)
    grey = (r[..., :3].max(-1) - r[..., :3].min(-1) < 26) & (r[..., :3].max(-1) < 200)
    r[grey | (d < 11) | (d > 23)] = 0
    for i, (size, thin) in enumerate(((18, 2.2), (34, 1.3), (50, 1), (66, 1)), 1):
        y, x = np.mgrid[0:size, 0:size] - (size - 1) / 2
        far, turn = np.hypot(x, y), np.arctan2(y, x)
        at = 17 + (far - (size / 2 - 5 / thin)) * thin
        sy, sx = 31 + at * np.sin(turn), 32 + at * np.cos(turn)
        ring = np.dstack([nd.map_coordinates(r[..., c], [sy, sx], order=0) for c in range(4)])
        ring[(at < 10) | (at > 24)] = 0
        ring[..., 3] = np.where(ring[..., 3] > 110, 255, 0)
        save(f'scream_ring_{i}', ring)
    for name in ('warning', 'visitor', 'virus', 'singles'):
        p = np.asarray(shipped(f'popup_{name}'))
        if name == 'warning':       # as wide as the others: its sign and its cross
            p = np.concatenate([p[:, :19], p[:, -8:]], 1)
        h, w = p.shape[:2]
        o = np.zeros((h + 3, w + 2, 4), np.uint8)
        o[:] = (20, 16, 40, 255)
        o[1:-1, 1:-1] = (226, 226, 236, 255)
        o[-2, 1:-1] = (150, 150, 170, 255)
        al = p[..., 3:].astype(np.float32) / 255
        o[1:h + 1, 1:w + 1, :3] = o[1:h + 1, 1:w + 1, :3] * (1 - al) + p[..., :3] * al
        save(f'popup_{name}', o)
    banana = np.asarray(shipped('banana_flight')).copy()
    banana[:, :3] = 0           # crumbs of its neighbours on the old sheet
    banana[:, 26:] = 0
    save('banana_flight', banana)


SMALLER = .86           # the hit, death, grapple and pounce pictures were painted for a taller figure


def reactions():
    """Both heroes' r725 pictures at the size of all their others, and every measured point with them."""
    path = 'src/r725-player-data.js'
    text = shipped(path)
    at = text.index('export const R725_PLAYER_DATA = ') + len('export const R725_PLAYER_DATA = ')
    data = json.loads(text[at:].rstrip().rstrip(';'))
    files = json.loads(text[text.index('{'):text.index('}') + 1])
    for key, meta in data.items():
        im = shipped(files[key][:-4])
        w, h = round(im.width * SMALLER), round(im.height * SMALLER)
        a = reduced(im, w, h, .5, .35)
        m = a[..., 3] > 0       # the dark line may not break where it was half clear
        a[grow(m) & ~m & (np.asarray(im.resize((w, h), Image.LANCZOS))[..., 3] > 70)] = (*K, 255)
        save(os.path.basename(files[key])[:-4], a)
        sx, sy = w / im.width, h / im.height
        for name in ('anchorX', 'airAnchorY'):
            if name in meta:
                meta[name] = round(meta[name] * (sx if name == 'anchorX' else sy))
        for name in ('bodyAnchor', 'grappleGrip', 'bladeTip', 'stowGrip'):
            if name in meta:
                meta[name] = [round(meta[name][0] * sx), round(meta[name][1] * sy)]
        meta['source']['scale'] = round(meta['source']['scale'] * SMALLER, 4)
    head = text[:at].replace('r725/player/', HOME).replace('source alpha preserved.', 'size and files by tools/process-r729-hero.py.')
    open(os.path.join(ROOT, path), 'w').write(head + json.dumps(data, indent=2) + ';\n')


if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if what in ('body', 'all'):
        bodies()
    if what in ('guns', 'all'):
        guns()
    if what in ('fx', 'all'):
        for make in (items, sparks, flames, shots, bonzi, reactions):
            make()
    if '--sheet' in sys.argv:
        out = sys.argv[sys.argv.index('--sheet') + 1]
        names = list(WRITTEN)
        cut.contact([Image.fromarray(WRITTEN[n], 'RGBA') for n in names], os.path.join(out, f'made-{what}.png'), k=5, per=8,
                    labels=[os.path.basename(n).replace('clippy_', '') for n in names])
    print(len(WRITTEN), 'pictures,', sum(os.path.getsize(SPRITES + HOME + n + '.png') for n in WRITTEN), 'bytes')
