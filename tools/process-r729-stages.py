#!/usr/bin/env python3
"""R729, stages: lays out the ground, frees the platforms, loops the backdrops, cuts the new scenery.

  python3 tools/process-r729-stages.py                 everything
  python3 tools/process-r729-stages.py ground loops    only these steps

Reads the masters in sourceart/ (never changed) and the painted sheets in
_reference/genai/. Writes assets/bg/stage/, assets/bg/loop/ and
assets/sprites/stage/. `npm run art:encode` knows nothing about these files: a plain
encode of a master is still made there, this is what the platform stages show.
Needs numpy, pillow, scipy and cwebp.
"""
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image
from scipy import ndimage as nd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import r729_cut as cut

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, REF = f'{ROOT}/sourceart', f'{ROOT}/_reference/genai'
BG, STAGE, LOOP, SPR = f'{ROOT}/assets/bg', f'{ROOT}/assets/bg/stage', f'{ROOT}/assets/bg/loop', f'{ROOT}/assets/sprites/stage'
DARK = (10, 10, 16)


# ---------------------------------------------------------------- helpers
def rgb(path):
    return np.asarray(Image.open(path).convert('RGB')).astype(np.float32)

def rgba(path):
    return np.asarray(Image.open(path).convert('RGBA')).astype(np.float32)

def img(a):
    return Image.fromarray(np.clip(np.rint(a), 0, 255).astype(np.uint8), 'RGBA' if a.shape[2] == 4 else 'RGB')

def lum(a):
    return a[..., 0] * .299 + a[..., 1] * .587 + a[..., 2] * .114

def half(a, k=2):
    """area average: every painted pixel counts"""
    h, w = a.shape[0] // k * k, a.shape[1] // k * k
    return a[:h, :w].reshape(h // k, k, w // k, k, -1).mean((1, 3))

def png(a, path):
    """fresh file from the pixels only, no hidden data"""
    i = a if isinstance(a, Image.Image) else img(a)
    Image.frombytes(i.mode, i.size, i.tobytes()).save(path, optimize=True)

def webp(a, path, quality=90, lossless=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with tempfile.TemporaryDirectory() as d:
        png(a, f'{d}/a.png')
        opt = ['-lossless', '-z', '9', '-exact'] if lossless else ['-q', str(quality), '-m', '6', '-sharp_yuv']
        subprocess.run(['cwebp', '-quiet', '-metadata', 'none', *opt, f'{d}/a.png', '-o', path], check=True)

def seam(a, over, feather):
    """where the last `over` columns can be laid over the first ones with the least difference: one column per row"""
    h, w = a.shape[:2]
    d = a[:, w - over:, :3] - a[:, :over, :3]
    cost = (d ** 2).sum(-1); acc = cost.copy()
    for y in range(1, h):
        p = np.pad(acc[y - 1], 1, constant_values=np.inf)
        acc[y] += np.minimum(np.minimum(p[:-2], p[1:-1]), p[2:])
    path = np.zeros(h, int); lo, hi = feather, over - feather
    path[-1] = lo + np.argmin(acc[-1][lo:hi])
    for y in range(h - 2, -1, -1):
        x0, x1 = max(lo, path[y + 1] - 1), min(hi, path[y + 1] + 2)
        path[y] = x0 + np.argmin(acc[y][x0:x1])
    return path, float(cost[np.arange(h), path].mean())

def loop(a, over, feather, path=None):
    """the picture shortened by `over` columns so that its right edge continues at its left edge"""
    if path is None: path, _ = seam(a, over, feather)
    w = a.shape[1]; out = a[:, :w - over].copy()
    x = np.arange(over)[None]; t = np.clip((x - path[:, None] + feather) / (2 * feather), 0, 1)[..., None]
    out[:, :over] = a[:, w - over:] * (1 - t) + a[:, :over] * t
    return out


# ---------------------------------------------------------------- ground
# Each sheet is the painting at half size, looped, in 16 px rows:
#   row 0 surface (its lit edge is where one can stand), row 1 underground (darker),
#   rows 2.. the body of walls and pillars, continuing row 0 downwards.
# top = first row of the half-size painting; lip = colour of the lit edge, None if
# the painting has a lit edge of its own; body, deep = brightness of walls and
# underground; calm = brightness left to glowing lava, which is harmless here and must
# not look like a trap.
GROUND = {
    'jungle':     dict(top=0,  lip=(176, 200, 104), gain=1.25, body=1.10, deep=.62),
    'breakroom':  dict(top=0,  lip=(214, 194, 160), gain=1.15, body=.95, deep=.60),
    'serverroom': dict(top=10, lip=None,            gain=1.05, body=.95, deep=.70),
    'sewer':      dict(top=2,  lip=(156, 184, 140), gain=1.10, body=.90, deep=.62),
    'boardroom':  dict(top=0,  lip=(224, 160, 86),  gain=1.45, body=1.30, deep=.85),
    'keynote':    dict(top=2,  lip=(232, 198, 146), gain=1.10, body=1.05, deep=.62),
    'founder':    dict(top=16, lip=(200, 152, 134), gain=1.10, body=1.0, deep=.60, calm=.62),
    'cloud':      dict(top=0,  lip=(128, 224, 192), gain=1.20, body=1.10, deep=.66),
    'reality':    dict(top=6,  lip=(196, 164, 240), gain=1.35, body=1.20, deep=.72),
    'apocalypse': dict(top=28, lip=(214, 196, 178), gain=1.05, body=.95, deep=.62, over=(192,)),   # painted as two halves alike
}
T = 16
WALL_ROWS = 13

def ground():
    for name, g in GROUND.items():
        a = half(rgb(f'{SRC}/bg/ground_{name}.png'))
        a = a[g['top']:]
        if 'calm' in g:
            hot = np.clip((a[..., 0] - a[..., 2] - 70) / 110, 0, 1)[..., None]; a = a * (1 - hot * (1 - g['calm']))
        best = None                                   # the overlap that hides the joint best, width a multiple of 16
        for over in g.get('over', (48, 64, 80, 96, 112)):
            path, cost = seam(a[:T * (WALL_ROWS + 1)], over, 6)
            if best is None or cost < best[2] * .9: best = (over, path, cost)
        over, path, cost = best
        b = loop(a[:len(path)], over, 6, path)
        rows = min(WALL_ROWS + 1, b.shape[0] // T)
        surface, below = b[:T] * g['gain'], b[T:2 * T] * g['gain']
        # a shade that grows downwards; the light comes from above
        y = np.arange(T)[:, None, None] / T
        surface = surface * (1 - y * (1 - g['deep']) * .5)
        below = below * (1 - (1 - g['deep']) * (.5 + y * .5))
        if g['lip']:
            lip = np.array(g['lip'], np.float32); tex = lum(surface[:2]); tex = np.clip(tex / max(tex.mean(), 1), .55, 1.5)[..., None]
            for r, k in ((0, .80), (1, .30)):         # the edge keeps some of the paintwork, so it does not look ruled
                surface[r] = surface[r] * (1 - k) + lip * (.82 + .18 * tex[r]) * k
        wall = b[T:rows * T] * g['body']
        out = np.concatenate([surface, below, wall])
        webp(out, f'{STAGE}/ground_{name}.webp', 92)
        print(f'ground {name}: {out.shape[1]}x{out.shape[0]}, overlap {over}, joint {cost:.0f}, {os.path.getsize(f"{STAGE}/ground_{name}.webp") // 1024} KB')


# ---------------------------------------------------------------- platforms
# The strips are painted on black with an empty margin on top; only the plank and a short
# fringe are cut out. Each sheet is 24 px high: the plank's upper edge, where one stands,
# is row 4. From left to right: 128 px of plank, then its left and its right end (8 px each).
PLANK, END, HIGH, LINE = 128, 8, 24, 4

def ring(a, sides='LRB', color=DARK):
    """dark edge just inside the shape, on the given sides"""
    m = a[..., 3] > 0; p = np.pad(m, 1); o = a.copy()
    gone = {'L': ~p[1:-1, :-2], 'R': ~p[1:-1, 2:], 'B': ~p[2:, 1:-1], 'T': ~p[:-2, 1:-1]}
    for s in sides: o[m & gone[s]] = (*color, 255)
    return o

def freed(a, limit, first, last):
    """clear where the black background reaches in from above row `first` or below row `last`; the plank between them stays solid"""
    dark = a[..., :3].max(-1) < limit; dark[first:last + 1] = False
    lab, _ = nd.label(np.pad(dark, ((1, 1), (0, 0)), constant_values=True))
    out = np.isin(lab, [lab[0, 0], lab[-1, 0]])[1:-1]
    return np.dstack([a[..., :3], np.where(out, 0, 255)])

def rounded(end):
    """takes the corners off the outer (left) side of an end piece"""
    rows = np.flatnonzero(end[..., 3].max(1) > 0); low = rows[-1]
    end = end.copy(); end[low - 1:, 0] = 0; end[:LINE + 1, 0] = 0
    return end

def plank(name, a, line, left, right=None, limit=24, gain=1.0, lip=(230, 220, 200), k=.55, solid=16, deep=None, moss=0, start=0, fill=None):
    """a: strip with the walking edge in row `line`; left, right: column where the 8 px end pieces start;
    solid: rows of plank; deep: how far the fringe may hang down; moss: rows allowed above the edge; fill: colour of the gaps in a truss"""
    deep = deep or solid; s = np.zeros((HIGH, a.shape[1], 4), np.float32); up = min(moss, line)
    part = a[line - up:line + deep]; s[LINE - up:LINE - up + len(part), :, :3] = part[..., :3]
    s = freed(s, limit, LINE, LINE + solid - 1); s[:LINE - up, :, 3] = 0; s[LINE + deep:, :, 3] = 0
    if deep > solid:                                  # crumbs that hang on nothing
        lab, n = nd.label(s[..., 3] > 0, np.ones((3, 3))); s[lab != lab[LINE + 1, 0], 3] = 0
    if fill:                                          # gaps inside a truss: dark, never black
        gap = s[LINE:LINE + solid, :, :3].max(-1) < limit; s[LINE:LINE + solid, :, :3][gap] = np.array(fill) / gain
    s[..., :3] = np.clip(s[..., :3] * gain, 0, 245)
    t = np.array(lip, np.float32); w = lum(s[LINE]); w = np.clip(w / max(w.mean(), 1), .6, 1.4)[:, None]
    for r, q in ((0, k), (1, k * .4)):                # light on the edge one stands on
        s[LINE + r, :, :3] = s[LINE + r, :, :3] * (1 - q) + t * (.8 + .2 * w) * q
    body = s[:, start:start + PLANK]
    if body.shape[1] < PLANK: body = np.concatenate([body, s[:, :PLANK - body.shape[1]]], 1)
    l = s[:, left:left + END]; r = s[:, right:right + END] if right is not None else l[:, ::-1]
    l, r = ring(rounded(l), 'L'), ring(rounded(r[:, ::-1]), 'L')[:, ::-1]
    out = np.concatenate([ring(body, 'B'), ring(l, 'B'), ring(r, 'B')], 1)
    webp(out, f'{STAGE}/plat_{name}.webp', lossless=True)
    print(f'plat {name}: {os.path.getsize(f"{STAGE}/plat_{name}.webp")} bytes')

def platforms():
    P = {n: rgb(f'{SRC}/bg/plat_{n}.png') for n in ('jungle', 'sewer', 'founder', 'keynote', 'breakroom', 'serverroom', 'boardroom', 'cloud', 'reality')}
    plank('jungle', P['jungle'], 8, 20, gain=1.15, lip=(190, 206, 110), k=.45, solid=16, deep=19, moss=2)
    plank('sewer', P['sewer'], 13, 23, limit=20, gain=1.55, lip=(150, 200, 180), solid=18, deep=20, fill=(20, 15, 14))
    plank('founder', P['founder'], 12, 24, limit=40, gain=1.2, lip=(240, 212, 196), k=.8, solid=17)
    plank('keynote', P['keynote'], 9, 31, limit=20, gain=1.9, lip=(214, 170, 236), solid=17, fill=(24, 15, 36))
    plank('serverroom', P['serverroom'], 0, 0, 248, gain=1.30, lip=(176, 196, 232), k=.7, solid=17, start=16)
    # Three strips were cut off along their lower half. The cloud slab: the painted part
    # again, mirrored into the shade. The break room counter:
    def shade(rows, a, b): return rows * np.linspace(a, b, len(rows))[:, None, None]
    # its worktop with the brass corners, and below it a front of the stage's own dirty tiles
    b = P['breakroom'][17:25].copy(); face = half(rgb(f'{SRC}/bg/ground_breakroom.png'))[96:107, 60:316] * 1.75
    face[:, ::16] *= .55; face[-1] *= .6; brass = np.concatenate([b[-1:]] * 11)
    front = np.concatenate([b[5:6] * .55, shade(face, 1.0, .72)])
    for x0, x1 in ((0, 6), (250, 256)): front[1:, x0:x1] = shade(brass[:, x0:x1], .95, .6)      # the corner irons run down the ends
    b = np.concatenate([b[:5], front])
    plank('breakroom', b, 0, 0, 248, limit=0, gain=.92, lip=(236, 226, 204), k=.6, solid=17, start=16)
    c = P['cloud']; c = np.concatenate([c[16:26], shade(c[20:25][::-1], .7, .45)])
    plank('cloud', c, 0, 48, limit=0, gain=.80, lip=(226, 255, 255), k=.8, solid=15)
    # Reality: the neon line that is left of its strip, on the pipes of its own ground painting.
    g = half(rgb(f'{SRC}/bg/ground_reality.png'))[36:50, 100:260] * 1.7; n = P['reality'][21:25, 8:168]
    g = np.concatenate([np.maximum(n * 1.05, np.array([92, 66, 120], np.float32)), g[1:13]])
    plank('reality', g, 0, 91, limit=0, lip=(214, 190, 246), k=.35, solid=16, start=0)
    # Board room: the strip shows a wall panel. A table edge instead, from the mahogany rail of
    # the ground painting, with the gold ornaments of the old strip.
    w = half(rgb(f'{SRC}/bg/ground_boardroom.png')); rail = w[108:121, 2:50]
    rail = np.concatenate([rail, rail[:, ::-1], rail, rail[:, ::-1]], 1)[:, :160] * np.array([2.7, 2.35, 2.2])
    rail = np.concatenate([rail[:2], rail[2:12], rail[8:12][::-1], rail[12:]])
    orn = P['boardroom'][0:7, 36:55]; gold = (orn[..., 0] > 84) & (orn[..., 1] > 52) & (orn[..., 0] < orn[..., 1] * 2)
    for x in (15, 63, 111): rail[1:8, x:x + 19][gold] = orn[gold] * 1.35
    plank('boardroom', rail, 0, 24, limit=0, lip=(240, 190, 104), k=.7, solid=16)
    # Stage 21 borrowed the purple truss of the keynote hall: a slab of its own rubble.
    r = half(rgb(f'{SRC}/bg/ground_apocalypse.png'))[70:90, 62:190]
    plank('apocalypse', r, 2, 2, limit=36, gain=1.28, lip=(226, 208, 190), k=.6, solid=11, deep=17)


# ---------------------------------------------------------------- hiding spots
# r729_scenery: seven pictures 48 px wide, each also as a 32 px and, for the ferns, an 80 px
# version. They are not stretched: two copies overlap and meet along the line where they differ
# least. One sheet per theme: 32 | 48 (| 80) px wide, bottom row on the floor.
def meet(a, b, shift, lo, hi):
    """b laid beside a, `shift` px to the right of it; the join runs somewhere between columns lo and hi of the result"""
    h, w = a.shape[0], shift + b.shape[1]; A = np.zeros((h, w, 4), np.float32); B = A.copy()
    for t, s0, o in ((A, a, 0), (B, b, shift)):
        x0, x1 = max(0, o), min(w, o + s0.shape[1]); t[:, x0:x1] = s0[:, x0 - o:x1 - o]
    d = ((A[..., :3] * A[..., 3:] / 255 - B[..., :3] * B[..., 3:] / 255) ** 2).sum(-1) + (A[..., 3] - B[..., 3]) ** 2
    acc = d[:, lo:hi].copy()
    for y in range(1, h):
        p = np.pad(acc[y - 1], 1, constant_values=np.inf); acc[y] += np.minimum(np.minimum(p[:-2], p[1:-1]), p[2:])
    x = int(np.argmin(acc[-1])); out = B.copy()
    for y in range(h - 1, -1, -1):
        if y < h - 1: c = range(max(0, x - 1), min(hi - lo, x + 2)); x = min(c, key=lambda q: acc[y][q])
        out[y, :lo + x] = A[y, :lo + x]
    return out

def scenery():
    cells = [i for i, _ in cut.cells(f'{REF}/r729_scenery.png', 3, 3)]
    for k, (name, gain) in enumerate([('jungle', 1.05), (None, 0), ('serverroom', .95), ('boardroom', 1.0), ('keynote', 1.05), ('founder', 1.25), ('cloud', 1.1)]):
        if not name: continue                             # the lunch table: folded to two tiles it looked like a shirt
        small = cut.shrink(cells[k], width=46) if name != 'cloud' else cut.shrink(cells[k], width=42)
        a = np.asarray(small).astype(np.float32); a[..., :3] = np.clip(a[..., :3] * gain, 0, 250)
        if a.shape[1] < 46: a = np.pad(a, ((0, 0), (2, 46 - 2 - a.shape[1]), (0, 0)))
        parts = [meet(a, a, -16, 8, 23), a] + ([meet(a, a, 32, 33, 45)] if name == 'jungle' else [])
        if name == 'cloud': parts[0] = meet(a[:, 2:44], a[:, 2:44], -12, 6, 24)
        parts = [np.asarray(cut.outline(img(q))) for q in parts]
        png(np.concatenate(parts, 1), f'{SPR}/hide_{name}.png')
        print(f'hide {name}: {[q.shape[1] for q in parts]}x{parts[0].shape[0]}')

    # The break room has a kitchen counter, painted in all three widths.
    parts = []
    for i, wide in zip([i for i, _ in cut.cells(f'{REF}/r729_counter.png', 1, 3)], (32, 48, 80)):
        q = np.asarray(cut.shrink(cut.peel(i, depth=5), width=wide - 2)).astype(np.float32); q[..., :3] = np.clip(q[..., :3] * .92, 0, 250)
        parts.append(np.asarray(cut.outline(img(q))))
    tall = max(q.shape[0] for q in parts)
    png(np.concatenate([np.pad(q, ((tall - q.shape[0], 0), (0, 0), (0, 0))) for q in parts], 1), f'{SPR}/hide_breakroom.png')
    print(f'hide breakroom: {[q.shape[1] for q in parts]}x{tall}')


# ---------------------------------------------------------------- things to duck behind
# The pictures keep their own colours: a dark closed edge, a little light on their upper side.
def lit(a, gain=1.0, warm=(224, 196, 150), k=.38):
    a = a.copy(); a[..., :3] = np.clip(a[..., :3] * gain, 0, 250); m = a[..., 3] > 0
    top = m & ~np.pad(m, ((1, 0), (0, 0)))[:-1]
    a[top, :3] = a[top, :3] * (1 - k) + np.array(warm, np.float32) * k
    return np.asarray(cut.outline(img(a))).astype(np.float32)

def keyed(a, ground):
    """background removed: everything that looks like `ground` and is reached from the border"""
    lab, _ = nd.label(np.pad(ground, 1, constant_values=True)); a = a.copy(); a[(lab == lab[0, 0])[1:-1, 1:-1], 3] = 0
    lab, n = nd.label(a[..., 3] > 0, np.ones((3, 3))); size = nd.sum(a[..., 3] > 0, lab, range(1, n + 1))
    a[~np.isin(lab, [i + 1 for i, q in enumerate(size) if q >= max(size) * .2]), 3] = 0
    ys, xs = np.where(a[..., 3] > 0); return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]

LAVA = (180, 260)                                     # a spot of the lava ground with thin cracks

def covers():
    old = lambda n: rgba(f'{ROOT}/assets/sprites/cover_{n}.png')
    out = {n: lit(old(n), g) for n, g in (('jungle', 1.25), ('breakroom', 1.05), ('serverroom', 1.7), ('keynote', 1.35), ('sewer', 1.2))}
    c = old('cloud'); spread = c[..., :3].max(-1) - c[..., :3].min(-1)
    out['cloud'] = lit(keyed(c, (spread < 14) & (c[..., 0] > 62) & (c[..., 0] < 135)), 1.0, k=0)
    c = old('apocalypse'); spread = c[..., :3].max(-1) - c[..., :3].min(-1)
    out['apocalypse'] = lit(keyed(c, (spread < 9) & (c[..., 0] > 60) & (c[..., 0] < 118)), 1.1)
    # Lava cave: its old picture was 20 px wide inside a grey card. The jungle cave in black
    # rock, with the glowing cracks of the stage's own ground.
    c = old('jungle'); v = lum(c); m = c[..., 3] > 0; rock = v[..., None] * np.array([1.0, .90, 1.0]) * 1.05 + 6
    g = half(rgb(f'{SRC}/bg/ground_founder.png'))[LAVA[1]:LAVA[1] + c.shape[0], LAVA[0]:LAVA[0] + c.shape[1]]
    mouth = nd.binary_opening(m & (v < 9), np.ones((3, 3))); near = nd.distance_transform_edt(~mouth)
    hot = np.clip((g[..., 0] - g[..., 2] - 50) / 60, 0, 1) * (~mouth); rim = np.clip(1.25 - near / 2.6, 0, 1) * m * ~mouth * np.clip(v / 60, .25, 1)
    rock = rock * (1 - hot[..., None]) + g * 1.1 * hot[..., None] + rim[..., None] * np.array([190, 74, 18])
    out['founder'] = lit(np.dstack([np.clip(rock, 0, 250), c[..., 3]]), 1.0, warm=(224, 150, 116))
    cells = [i for i, _ in cut.cells(f'{REF}/r729_scenery.png', 3, 3)]
    out['boardroom'] = lit(np.asarray(cut.shrink(cells[7], height=40)).astype(np.float32), 1.3, k=.25)
    out['reality'] = np.asarray(cut.outline(cut.shrink(cells[8], height=40))).astype(np.float32)
    for n, a in out.items():
        png(a, f'{SPR}/cover_{n}.png'); print(f'cover {n}: {a.shape[1]}x{a.shape[0]}')


# ---------------------------------------------------------------- r729_tiles, small tiles
def square(i, size=16):
    """one painted tile, about 160 px, at game size: area average, every pixel solid or clear, closed dark edge"""
    a = np.asarray(cut.shrink(i, scale=size / 161.0)).astype(np.float32); o = np.zeros((size, size, 4), np.float32)
    y0, x0 = max(0, (a.shape[0] - size) // 2), max(0, (a.shape[1] - size) // 2); a = a[y0:y0 + size, x0:x0 + size]
    y1, x1 = size - a.shape[0], (size - a.shape[1]) // 2; o[y1:y1 + a.shape[0], x1:x1 + a.shape[1]] = a
    return o

def hard(a, limit):
    a = a.copy(); a[..., 3] = np.where(a[..., 3] >= limit, 255, 0); a[a[..., 3] == 0] = 0; return a

# Breakable walls: a block of the stage's own ground painting (half-size position), cracked with
# the painted cracks of the wooden tile. Rows are the themes in this order, columns the damage.
WALLS = [('jungle', 49, 0), ('breakroom', 280, 161), ('serverroom', 280, 119), ('sewer', 224, 91), ('boardroom', 357, 287),
         ('keynote', 280, 21), ('founder', 7, 91), ('cloud', 252, 7), ('reality', 42, 21), ('apocalypse', 315, 175)]

# The course of the cracks, 14x14 px, after the painted wooden tile (r729_tiles, second row): a
# hairline, the whole crack, the crack with pieces missing. Reduced by machine they fell to dots.
CRACKS = [m.split() for m in ('''
....#......... ....#......... .....#........ .....##....... ......#....... .....#........ ....#.........
.............. .............. .............. .............. .............. .............. ..............''', '''
....#......... ....#......... .....#....#... .....##..#.... ......###..... .....#..#..... ....#....#....
...#.....#.... ...#......#... ....#.....#... ....#....#.... .....#........ .....#........ ....#.........''', '''
....##..####.. ....#..####... .....#.####... .....####..... ......###..... .....#..##.... ..###....##...
.####.....#... ..###.....##.. ....#....####. ....##..####.. .....#..###... .....#........ ....##........''')]
CRACKS = [np.array([[q == '#' for q in r] for r in m]) for m in CRACKS]

def cracked(b, m):
    """crack in dark paint, with the light catching its lower right edge"""
    b = b.copy(); edge = np.zeros_like(m); edge[1:, 1:] = m[:-1, :-1]; edge &= ~m
    b[edge, :3] = np.clip(b[edge, :3] * 1.25 + 12, 0, 250); b[m, :3] = (12, 9, 12); return b

def tiles():
    c = [i for i, _ in cut.cells(f'{REF}/r729_tiles.png', 4, 4)]
    # crumbling ledges: whole, cracked, about to fall, four chunks
    for k, (name, gain) in enumerate((('serverroom', 1.25), ('keynote', 1.0), ('founder', 1.15))):
        row = [square(c[k * 4 + q]) for q in range(4)]
        for q in range(4): row[q][..., :3] = np.clip(row[q][..., :3] * gain, 0, 250)
        for q in range(3): row[q] = ring(row[q], 'LRBT')
        row[1][1:15, 1:15] = cracked(row[1][1:15, 1:15], CRACKS[1])
        png(np.concatenate(row, 1), f'{SPR}/crumble_{name}.png')
    # breakable walls
    rows = []
    for name, x, y in WALLS:
        b = half(rgb(f'{SRC}/bg/ground_{name}.png'))[y:y + 14, x:x + 14]; b = b * 92 / max(lum(b).mean(), 8)
        if name == 'founder': b = b * np.array([1.16, .98, .86])                    # as warm as the light there
        light = np.ones((14, 14, 1), np.float32); light[0] = 1.45; light[1:, 0] = 1.22; light[-1] = .58; light[:-1, -1] = .72; b = np.clip(b * light, 0, 235)
        cells = []
        for m in CRACKS:
            o = np.zeros((16, 16, 4), np.float32); o[..., :3] = DARK; o[..., 3] = 255; o[1:15, 1:15, :3] = cracked(b, m); cells.append(o)
        rows.append(np.concatenate(cells, 1))
    png(np.concatenate(rows), f'{SPR}/wall_break.png')
    # arcs: an insulator with a copper tip, and three short bolts
    png(cut.outline(cut.shrink(c[12], width=10)), f'{SPR}/arc_emitter.png')
    bolts = []
    for q in (13, 14, 15):
        a = np.asarray(c[q]).astype(np.float32); y = 60 if q < 15 else 30; a = a[y:y + 124, :73]
        a = np.asarray(cut.shrink(img(a), scale=.105, cut=.34)).astype(np.float32); o = np.zeros((13, 9, 4), np.float32); x = (9 - a.shape[1]) // 2
        o[:min(13, len(a)), x:x + a.shape[1]] = a[:13]; o[..., :3] = np.clip(o[..., :3] * 1.12, 0, 255); bolts.append(o)
    png(np.concatenate(bolts, 1), f'{SPR}/arc_bolt.png')
    # the switch that turns them off: up (armed) and down (spent), on a post, 16x32 each
    p = rgb(f'{REF}/r729_panels.png'); both = []
    for x in (36, 542):
        lamp, lever = half(p[122:162, x + 200:x + 260], 20), half(p[182:350, x + 180:x + 280], 14)
        plate = half(p[92:92 + 280, x + 90:x + 90 + 280], 20); steel = half(p[380:380 + 260, x + 170:x + 170 + 120], 20)
        o = np.zeros((32, 16, 4), np.float32); o[1:15, 1:15, :3] = plate * 1.3; o[1:15, 1:15, 3] = 255
        o[2:4, 6:9, :3] = lamp * 1.1; o[4:4 + min(10, len(lever)), 4:11, :3] = lever[:10] * 1.15
        o[15:30, 5:11, :3] = plate[4:5, 2:3] * 1.3 * np.array([1.25, 1.1, .95, .85, .7, .55])[None, :, None]; o[15:30, 5:11, 3] = 255
        stripe = half(p[424:484, x + 100:x + 340], 20); o[28:31, 2:14, :3] = stripe * 1.1; o[28:31, 2:14, 3] = 255
        both.append(np.asarray(cut.outline(img(o), pad=0)))
    png(np.concatenate(both, 1), f'{SPR}/arc_switch.png')


# ---------------------------------------------------------------- ladder, spikes, crate, door
def small():
    old = lambda n: rgba(f'{SRC}/bg/{n}.png')
    # Ladder: the black panes between the rungs go; wood where wood belongs, steel among machines.
    a = old('tile_ladder'); a[a[..., :3].max(-1) < 25, 3] = 0; a = hard(a, 91)
    png(a, f'{STAGE}/tile_ladder.png')
    v = lum(a)[..., None]; v = np.clip((v - 40) * 1.25 + 50, 24, 235)
    png(np.dstack([v * np.array([.80, .92, 1.06]), a[..., 3]]), f'{STAGE}/tile_ladder_steel.png')
    # Spikes: the picture was 23 px wide on a 16 px tile. Three of its four spikes, as wide as they hurt.
    a = old('tile_spike'); a = np.concatenate([a[:, 0:5], a[:, 6:11], a[:, 12:18]], 1)
    a[..., :3] = np.clip((a[..., :3] - 20) * 1.35 + 24, 0, 245); a = hard(a, 120)
    edge = nd.binary_dilation(a[..., 3] > 0, np.array([[0, 0, 0], [1, 1, 1], [0, 0, 0]])) & (a[..., 3] == 0); edge[:3] = False
    a[edge] = (*DARK, 255); png(a, f'{STAGE}/tile_spike.png')
    # Crate: solid to its edges instead of fading out.
    a = old('tile_crate'); k = a[..., 3:] / 255; a[..., :3] = a[..., :3] / np.maximum(k, .5); a[..., :3] = np.clip(a[..., :3] * 1.45 - 6, 0, 240); a[..., 3] = 255
    o = np.zeros((14, 14, 4), np.float32); o[:, :13] = a[:14]; o[:, 13] = o[:, 12]; o = ring(o, 'LRBT'); png(o, f'{STAGE}/tile_crate.png')
    # Exit: from the full-size original, taller than Clippy, with the light left inside the arch.
    d = rgb(f'{REF}/exit_door_1.png'); rows = np.flatnonzero((d.min(-1) <= 236).sum(1) > 40)
    d = d[rows[0]:rows[-1]]; white = d.min(-1) > 236                    # cut off level with its feet, so the paper cannot run in from below
    lab, _ = nd.label(white); out = white & np.isin(lab, np.unique(np.concatenate([lab[0], lab[:, 0], lab[:, -1]])))
    lab, n = nd.label(~out); out |= lab != 1 + np.argmax(nd.sum(~out, lab, range(1, n + 1)))      # specks in the paper
    xs = np.flatnonzero((~out).any(0)); a = np.dstack([d, np.where(out, 0, 255)])[:, xs[0]:xs[-1] + 1]
    i = np.asarray(cut.outline(cut.shrink(img(a), height=44))).astype(np.float32)[:-1, 1:-1]      # dark edge over the arch, its posts are dark themselves
    pale = i[..., :3].min(-1) > 150; i[pale, :3] = i[pale, :3] * np.array([.80, .93, .98])       # a bright doorway, not a white hole
    png(i, f'{STAGE}/tile_exit.png'); print(f'exit {i.shape[1]}x{i.shape[0]}')


# ---------------------------------------------------------------- water
def water():
    """r729_water: four moments of a swamp surface, 96 px each made to loop at 80 px along one and the same line"""
    w = rgb(f'{REF}/r729_water.png'); lines = np.flatnonzero(lum(w).max(1) > 60); tops = [lines[0]] + [b for a, b in zip(lines, lines[1:]) if b - a > 30]
    xs = np.flatnonzero(lum(w[tops[0]:tops[0] + 100]).max(0) > 40); x0, x1 = xs[0], xs[-1] + 1
    strips = [np.asarray(img(w[t:t + 160, x0:x1]).resize((98, 16), Image.BOX)).astype(np.float32) for t in tops[:4]]
    path, _ = seam(np.concatenate(strips, 2)[..., :3], 18, 2)
    out = [np.clip(loop(q, 18, 2, path) * 1.25, 0, 250) for q in strips]
    png(np.concatenate(out), f'{SPR}/water.png'); print('water', [q.shape for q in out], tops[:4], x0, x1)


# ---------------------------------------------------------------- fallen comrades, lightning
def props():
    """the hero's own death poses in the grey of old wire, with what is left of the red in the bandana"""
    for name in ('buckle', 'collapse', 'settled'):
        a = rgba(f'{ROOT}/assets/sprites/r725/player/clippy_death_{name}.png'); ys, xs = np.where(a[..., 3] > 0); a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        v = lum(a)[..., None]; red = ((a[..., 0] - np.maximum(a[..., 1], a[..., 2])) > 50)[..., None]
        grey = v * np.array([.70, .72, .74]) + 6; faded = grey * .35 + a[..., :3] * np.array([.42, .42, .42])
        a[..., :3] = np.where(red, faded, grey); png(hard(a, 100), f'{SPR}/fallen_{"dead" if name == "settled" else name}.png')
    # Far away in the sky a bolt is thin and long: two of the painted ones on end, a fifth of their size.
    c = [np.asarray(cut.shrink(i, scale=.205, cut=.38)).astype(np.float32) for i, _ in cut.cells(f'{REF}/r729_tiles.png', 4, 4)[13:]]
    at = lambda row: int(round(np.average(np.arange(row.shape[0]), weights=lum(row) * row[:, 3] + 1e-6)))
    out = np.zeros((96, 144, 4), np.float32)
    for k, (up, low) in enumerate(((c[0], c[1][:, ::-1]), (c[1], c[2]), (c[2][:, ::-1], c[0]))):
        x = k * 48 + 24 - at(up[1]); out[:48, x:x + up.shape[1]] = up[:48]
        x = x + at(up[46]) - at(low[1]); part = out[47:95, x:x + low.shape[1]]; part[:] = np.where(low[:48, :, 3:] > 0, low[:48], part)
    png(out, f'{SPR}/sky_bolt.png')


# ---------------------------------------------------------------- backdrops
# The paintings lie side by side behind a stage, but none of them continued from its right edge
# to its left one. Here each gets a strip of its right side laid over its left side, along the
# line where the two differ least, and is stored at the size it is shown at: 224 px high. A
# picture and its _dark twin are cut along one and the same line, or a second moon shows up.
BACKDROPS = [f'bg/bg_{n}' for n in ('jungle', 'breakroom', 'serverroom', 'boardroom', 'keynote', 'founder', 'cloud', 'reality_distortion', 'sewer', 'sewer_lab', 'apocalypse_crater')] \
    + [f'bg/bg_arena_{n}' for n in ('copier', 'shredder', 'cad', 'boardroom', 'keynote', 'founder', 'spindler', 'algorithm', 'jobs')] \
    + ['sprites/bg_apocalypse', 'sprites/bg_apocalypse_street', 'scenes/boss_intros/boss_intro_bossrush']
SHOWN = 224                                           # height of the game's picture
NARROW = 268                                          # a loop must stay wider than the screen (256)
CHOSEN = {'bg_breakroom': (48, 0, 100)}               # left away at the left and right edge, overlap: here the clock wall stays whole

def backdrops():
    for path in BACKDROPS:
        name = os.path.basename(path); a = rgb(f'{SRC}/{path}.png'); h, w = a.shape[:2]; k = h / SHOWN
        soft = half(a) if h > 300 else a; f = a.shape[1] // soft.shape[1]             # search at half size
        best = None; W = soft.shape[1]; need = int(np.ceil(NARROW * k / f))
        for left in range(0, 41, 8):                                                  # how much of either edge to leave away
            for right in range(0, 41, 8):
                for over in (int(W * .08), int(W * .12), int(W * .16), int(W * .19)):
                    if W - left - right - over < need: continue
                    _, cost = seam(soft[:, left:W - right], over, 5); cost *= 1 + (left + right) / W + over / W * .5
                    if best is None or cost < best[0]: best = (cost, left * f, right * f, over * f)
        cost, left, right, over = best
        if name in CHOSEN: left, right, over = CHOSEN[name]
        soft_edge = max(3, round(7 * k))
        line, _ = seam(a[:, left:w - right], over, soft_edge)
        for twin in ('', '_dark'):
            src = f'{SRC}/{path}{twin}.png'
            if not os.path.exists(src) or (twin and open(src, 'rb').read() == open(f'{SRC}/{path}.png', 'rb').read()): continue
            b = loop(rgb(src)[:, left:w - right], over, soft_edge, line)
            n = round(b.shape[1] / k); ring3 = img(np.concatenate([b, b, b], 1)).resize((3 * n, SHOWN), Image.LANCZOS)      # reduced as part of an endless row
            out = f'{LOOP}/{name}{twin}.webp'; webp(np.asarray(ring3.crop((n, 0, 2 * n, SHOWN))).astype(np.float32), out, 95)
        print(f'{name}: {n}x{SHOWN}, {left}+{right} px left away, {over} px overlap, difference {cost:.0f}, {os.path.getsize(f"{LOOP}/{name}.webp") // 1024} KB')


STEPS = [ground, platforms, scenery, covers, tiles, small, water, props, backdrops]
if __name__ == '__main__':
    want = sys.argv[1:]
    for d in (STAGE, LOOP, SPR): os.makedirs(d, exist_ok=True)
    for s in STEPS:
        if not want or s.__name__ in want: s()
