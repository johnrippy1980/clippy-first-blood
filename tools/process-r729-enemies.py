#!/usr/bin/env python3
"""R729: the enemies, the bosses and what they throw, cut again from the full-size paintings.

  python3 -I tools/process-r729-enemies.py [group ...]
  groups: bosses spindler jobs chopper bonzi grunts dark shots effects      (all of them without a name)

Needs numpy, pillow and scipy. The paintings lie in _reference/ and _staging/, which are not in git.
Everything goes to assets/sprites/r729/. Rules kept for every picture: a pixel is solid or clear, never in
between; one scale per character; the body on the middle column of the file and the feet on its last row,
because that is where the game puts them; a closed dark outline where the painting has none.
"""
import io
import math
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as nd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from r729_cut import cells, key  # noqa: E402

GENAI = os.path.join(ROOT, '_reference/genai/')
STAGING = os.path.join(ROOT, '_staging/')
SPRITES = os.path.join(ROOT, 'assets/sprites/')
INK = (10, 10, 16)
R728 = '3c46152'        # the release before: some pictures are made from ones it shipped and we no longer do


# ------------------------------------------------------------------ tools
def load(path):
    return np.array(Image.open(path).convert('RGBA'))


def shipped(name):
    data = subprocess.run(['git', '-C', ROOT, 'show', f'{R728}:assets/sprites/{name}'], check=True, capture_output=True).stdout
    return load(io.BytesIO(data))


def palette(px, most=255):
    """the colours of a picture; if there are more than fit, the commonest shades and then the ones they miss by most"""
    colors = np.unique(px, axis=0)
    if len(colors) <= most:
        return colors
    q = Image.fromarray(px.reshape(1, -1, 3)).quantize(most - 60, Image.Quantize.MEDIANCUT, kmeans=4, dither=Image.Dither.NONE)
    pal = np.array(q.getpalette()[:(most - 60) * 3]).reshape(-1, 3)
    miss = ((colors[:, None].astype(int) - pal[None]) ** 2).sum(2).min(1)
    for _ in range(60):
        worst = colors[miss.argmax()].astype(int)
        pal = np.vstack([pal, worst])
        miss = np.minimum(miss, ((colors.astype(int) - worst) ** 2).sum(1))
    return pal


def save(name, a):
    """pixels only: no camera, place or program notes travel with the file. A palette halves its size."""
    a = np.asarray(a).astype(np.uint8)
    solid = a[..., 3] >= 128
    px = a[solid][:, :3]
    pal = palette(px)
    index = np.zeros(solid.shape, np.uint8)
    index[solid] = 1 + ((px[:, None].astype(int) - pal[None].astype(int)) ** 2).sum(2).argmin(1)
    im = Image.fromarray(index, 'P')
    im.putpalette([0, 0, 0] + pal.astype(np.uint8).reshape(-1).tolist())
    path = os.path.join(SPRITES, 'r729', name + '.png')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, optimize=True, transparency=0)
    print(f'  r729/{name}.png {a.shape[1]}x{a.shape[0]}')


def lum(a):
    return (a[..., :3].astype(np.float32) * np.array([.299, .587, .114], np.float32)).sum(-1)


def tight(a, least=40):
    ys, xs = np.where(a[..., 3] > least)
    return a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]


def biggest(a):
    lab, n = nd.label(a[..., 3] > 0, np.ones((3, 3)))
    size = nd.sum(a[..., 3] > 0, lab, range(1, n + 1))
    a = a.copy()
    a[lab != int(np.argmax(size)) + 1] = 0
    return a


def poly(shape, points):
    im = Image.new('L', (shape[1], shape[0]), 0)
    ImageDraw.Draw(im).polygon([tuple(p) for p in points], fill=255)
    return np.array(im) > 0


def neighbours(m):
    g = np.zeros_like(m)
    g[1:] |= m[:-1]
    g[:-1] |= m[1:]
    g[:, 1:] |= m[:, :-1]
    g[:, :-1] |= m[:, 1:]
    return g


def ring(a, color=INK):
    """one pixel of outline round the whole shape"""
    a = np.pad(a, ((1, 1), (1, 1), (0, 0)))
    s = a[..., 3] > 0
    a[neighbours(s) & ~s] = (*color, 255)
    return a


def closed(a, dark=46):
    """outline only where the figure's own edge is light. Fire, sparks and glowing cable ends stay open."""
    a = np.pad(a, ((1, 1), (1, 1), (0, 0)))
    s = a[..., 3] > 0
    r, g, b = (a[..., k].astype(int) for k in range(3))
    fire = (b < 80) & (r > 150) & (r > 2 * b)
    glow = (b > 150) & (r < 90) & (g > 120)
    body, n = nd.label(s, np.ones((3, 3)))
    size = nd.sum(s, body, range(1, n + 1))
    main = body == int(np.argmax(size)) + 1
    want = main & (lum(a) >= dark) & ~fire & ~glow
    a[neighbours(want) & ~s] = (*INK, 255)
    return a


def lift(a, gain, gamma=1.0, base=0.0, top=235):
    """lighter by a curve; colours keep their hue and nothing burns out"""
    o = a.astype(np.float32)
    v = lum(a)
    k = ((np.clip(v / 255, 0, 1) ** gamma) * gain * 255 + base) / np.maximum(v, 1)
    c = o[..., :3] * k[..., None]
    o[..., :3] = c / np.maximum(c.max(-1) / top, 1)[..., None]
    return o.clip(0, 255).astype(np.uint8)


def premultiplied(a):
    f = a.astype(np.float32)
    return np.dstack([f[..., :3] * (f[..., 3:] / 255), f[..., 3]])


def straight(planes):
    alpha = np.clip(planes[3], 0, 255)
    return np.dstack([*[np.where(alpha > 1, planes[k] * 255 / np.maximum(alpha, 1), 0) for k in range(3)], alpha]).clip(0, 255)


def average(a, size, box=None):
    """area average of a painting (or of `box` in it) at `size`: float RGB and coverage"""
    pm = premultiplied(a)
    return straight([np.asarray(Image.fromarray(pm[..., k]).resize(size, Image.BOX, box=box)) for k in range(4)])


def hard(a, cut=.5, sharp=0):
    rgb = a[..., :3].astype(np.uint8)
    if sharp:
        rgb = np.asarray(Image.fromarray(rgb).filter(ImageFilter.UnsharpMask(0.8, sharp, 0)))
    return np.dstack([rgb, np.where(a[..., 3] >= 255 * cut, 255, 0)]).astype(np.uint8)


def small(a, scale, cut=.5, sharp=40, gain=1.0):
    a = tight(a)
    q = average(a, (max(1, round(a.shape[1] * scale)), max(1, round(a.shape[0] * scale))))
    q[..., :3] = np.clip(q[..., :3] * gain, 0, 255)
    return hard(q, cut, sharp)


def turn(a, deg):
    """turned at full size, before it is reduced, so every step is drawn afresh and stays crisp"""
    if not deg:
        return a
    pm = premultiplied(a)
    return straight([np.asarray(Image.fromarray(pm[..., k]).rotate(-deg, Image.BILINEAR, expand=True)) for k in range(4)]).astype(np.uint8)


def spread(a, grown):
    """fill the mask `grown` with the colour of the nearest painted pixel"""
    s = a[..., 3] > 0
    at = nd.distance_transform_edt(~s, return_distances=False, return_indices=True)
    o = a.copy()
    o[grown] = a[at[0][grown], at[1][grown]]
    o[grown, 3] = 255
    return o


def unlined(a, depth=9, dark=60):
    """the painted black line off, so it does not grey the colours; a line of exactly one pixel goes on afterwards"""
    s = a[..., 3] > 40
    d = nd.distance_transform_edt(np.pad(s, 1))[1:-1, 1:-1]
    a = a.copy()
    a[s & (d <= depth) & (lum(a) < dark)] = 0
    return a


def centred(a, anchor):
    """clear columns on one side, so column `anchor` of the picture becomes the middle of the file"""
    h, w = a.shape[:2]
    left, right = max(0, round(w - 2 * anchor)), max(0, round(2 * anchor - w))
    o = np.zeros((h, w + left + right, 4), np.uint8)
    o[:, left:left + w] = a
    return o


def standing(a, anchor, below=0):
    """the same, with the feet on the last row of the file (or `below` rows above it)"""
    rows = np.where(a[..., 3].any(1))[0]
    return np.pad(centred(a[rows[0]:rows[-1] + 1], anchor), ((0, below), (0, 0), (0, 0)))


# ------------------------------------------------------------------ bosses
# These paintings are pixel art on a coarse grid of their own. One painted pixel becomes one game pixel,
# and one grid serves all poses of a boss, so he keeps his size whatever he does.
GRID = {'ballmer': 10.92, 'founder': 10.2, 'clippy2': 9.42, 'copier': 9.15, 'shredder': 9.8, 'bsod': 10.75, 'algorithm': 9.05}
NAME = {'founder': 'gates', 'bsod': 'cad'}
# The middle of the body, in each picture's own pixels, so nobody hops sideways when his pose changes.
BODY = {
    'ballmer': {'idle': 33, 'fire': 43, 'hurt': 24},
    'founder': {'idle': 16.5, 'fire': 25, 'hurt': 26},
    'clippy2': {'idle': 44, 'fire': 44.5, 'hurt': 47, 'death': 53},
    'copier': {'idle': 57, 'fire': 60, 'hurt': 60, 'death': 50.5},
    'shredder': {'idle': 46, 'fire': 46, 'hurt': 45, 'death': 54.5},
    'bsod': {'idle': 36, 'fire': 36.5, 'hurt': 37, 'death': 45},
    'algorithm': {'idle': 45.5, 'fire': 54, 'hurt': 45.5, 'death': 40},
}
# The image generator's four-pointed star: white at 80/255 over the painting. Taking it off again gives the paint back.
STAR = {'algorithm': (618, 594), 'clippy2': (796, 404), 'bsod': (825, 707), 'copier': (734, 695), 'shredder': (805, 550)}


def unstar(a, cx, cy, r=46.5, p=0.71, white=80 / 255):
    y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    m = (np.abs(x - cx - .5) / r) ** p + (np.abs(y - cy - .5) / r) ** p < 1
    a = a.astype(np.float32)
    a[..., :3][m] = np.clip((a[..., :3][m] - 255 * white) / (1 - white), 0, 255)
    return a


def grid_lines(edge, p, n):
    """the borders between painted pixels along one side: start from the average phase, then follow the strongest edges"""
    phase = (np.angle((edge * np.exp(2j * np.pi * np.arange(len(edge)) / p)).sum()) / (2 * np.pi) * p) % p
    s = nd.gaussian_filter1d(edge, 0.8)
    out, pos = [], phase
    while pos < n + p:
        lo, hi, at = int(max(0, pos - .28 * p)), int(min(n - 1, pos + .28 * p)), pos
        if hi > lo and s[lo:hi + 1].max() > 0.1 * s.max():
            at = lo + int(np.argmax(s[lo:hi + 1]))
        out.append(at)
        pos = 0.35 * at + 0.65 * pos + p
    return [0] + [int(round(e)) for e in out if 2 < e < n - 2] + [n]


def on_grid(a, p, specks):
    """one game pixel per painted pixel: the median of its middle. Loose bits under `specks` painted pixels go."""
    a = a.astype(np.float32)
    lab, n = nd.label(a[..., 3] > 128, np.ones((3, 3)))
    size = nd.sum(a[..., 3] > 128, lab, range(1, n + 1))
    a[..., 3][np.isin(lab, [i + 1 for i, s in enumerate(size) if s < p * p * specks])] = 0
    a = tight(a, 128)
    m = a[..., :3] * (a[..., 3:] / 255)
    gx, gy = np.abs(np.diff(m, axis=1)).sum(2), np.abs(np.diff(m, axis=0)).sum(2)
    gx[gx < 30] = 0
    gy[gy < 30] = 0
    ex, ey = grid_lines(gx.sum(0), p, a.shape[1]), grid_lines(gy.sum(1), p, a.shape[0])
    o = np.zeros((len(ey) - 1, len(ex) - 1, 4), np.uint8)
    for j in range(len(ey) - 1):
        for i in range(len(ex) - 1):
            y0, y1, x0, x1 = ey[j], ey[j + 1], ex[i], ex[i + 1]
            my, mx = max(1, int((y1 - y0) * .22)), max(1, int((x1 - x0) * .22))
            c = a[y0 + my:max(y0 + my + 1, y1 - my), x0 + mx:max(x0 + mx + 1, x1 - mx)].reshape(-1, 4)
            v = c[c[:, 3] > 128]
            if len(v) and len(v) * 2 >= len(c):
                o[j, i] = [*np.median(v[:, :3], 0).round(), 255]
    return tight(o)


def boss_picture(boss, pose):
    a = load(f'{GENAI}boss_{boss}_{pose}.png')
    if pose == 'death' and boss in STAR:
        a = unstar(a, *STAR[boss])
    return on_grid(a, GRID[boss], 6 if pose in ('idle', 'fire') else 1.5)


def energy(a):
    """THE ALGORITHM at rest: paper was left between its arms. It becomes the glow of a machine that is running,
    so rest and fire both read as energy, and a hit, where the gaps are open, as energy failing."""
    y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    dx, dy = np.abs(x - 45), np.abs(y - 42)
    r = np.hypot(dx, dy)
    low = a[..., :3].min(2).astype(int)
    grey = a[..., :3].max(2).astype(int) - low
    paper = (r > 10.5) & (r < 38) & (a[..., 3] > 0) & ((low >= 150) | ((low >= 88) & (grey < 48))) & ~((np.abs(dx - dy) < 5) & (r > 30))
    f = (.5 + .5 * np.clip((low - 110) / 140, 0, 1))[..., None]
    out = np.clip((r - 10) / 28, 0, 1)[..., None]                 # brightest round the core
    light = np.array([150, 226, 255]) * (1 - out) + np.array([58, 112, 226]) * out
    a = a.copy()
    a[..., :3] = np.where(paper[..., None], light * f, a[..., :3])
    return a


def no_blood(a):
    """the red specks on Ballmer's suit become suit again; his tie, his eyes and the shirt stay"""
    y, x = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    r, g, b = (a[..., k].astype(int) for k in range(3))
    tie = (x >= 20) & (x <= 33) & (y >= 20) & (y <= 45)
    spots = (a[..., 3] > 0) & (r > 84) & (g < 62) & (b < 62) & ~tie & (y > 12)
    clean = a.copy()
    clean[spots] = 0
    return np.where(spots[..., None], spread(clean, spots), a)


def passing(a, hip, between, knee, trail, lead):
    """the other half of a run: the legs, apart in `a`, pass each other under him. They start at row `hip`, on either
    side of column `between`, and are moved row by row in whole pixels: the trailing knee `trail` px forward, its foot
    off the ground, and the leading foot `lead` px back"""
    h, up = len(a), 0
    back, front = np.zeros_like(a), np.zeros_like(a)
    for y in range(hip, h):
        far = a[y].copy()
        far[:between] = 0
        front[y] = np.roll(far, -round(lead * (y - hip) / (h - 1 - hip)), 0)
        if knee < y <= knee + 8 and (y - knee) % 2 == 0:
            up += 1                 # every second row of the shin goes
            continue
        near = a[y].copy()
        near[between:] = 0
        back[y - up] = np.roll(near, round(trail * min(1, (y - hip) / (knee - hip))), 0)
    out = a.copy()
    out[hip:] = 0
    for part in (back, front):
        under = (out[..., 3] == 0) & (part[..., 3] > 0)
        out[under] = part[under]
    return out


def bosses():
    for boss in GRID:
        for pose in ('idle', 'fire', 'hurt', 'death'):
            if pose == 'death' and boss in ('ballmer', 'founder'):
                continue            # they get away, or are gone in a flash of light: no corpse, no blood
            a = boss_picture(boss, pose)
            if boss == 'algorithm' and pose == 'idle':
                a = energy(a)
            if boss == 'ballmer' and pose == 'hurt':
                a = no_blood(a)
                chair = a.copy()
                chair[:, :40] = 0
                man = a.copy()
                man[:, 44:] = 0
                man[46:69, 40:] = 0
                run = standing(closed(biggest(man)), BODY[boss][pose] + 1)
                save('bosses/ballmer_run', run)
                save('bosses/ballmer_run_2', passing(run, 47, 53, 60, 14, 12))
                save('bosses/ballmer_chair', closed(tight(biggest(chair))))
            if boss == 'founder' and pose == 'hurt':
                run = standing(closed(biggest(a)), BODY[boss][pose] + 1)
                save('bosses/gates_run', run)
                save('bosses/gates_run_2', passing(run, 48, 46, 61, 18, 12))
            if boss == 'algorithm':
                # It hangs in the air: the core stays at one height, 50 px above the lowest point. Light needs no outline.
                if pose == 'hurt':                               # the scan line of paper that ran round it
                    thin = a[..., :3].astype(int)
                    a[(thin.max(2) - thin.min(2) < 34) & (lum(a) > 70) & (nd.uniform_filter((a[..., 3] > 0).astype(float), 3) < .62)] = 0
                a = closed(a) if pose == 'idle' else np.pad(a, ((1, 1), (1, 1), (0, 0)))
                save(f'bosses/algorithm_{pose}', standing(a, BODY[boss][pose] + 1, 6 if pose in ('idle', 'hurt') else 0))
                continue
            save(f'bosses/{NAME.get(boss, boss)}_{pose}', standing(closed(a), BODY[boss][pose] + 1))


def spindler():
    """whole figures by connected parts: cut at columns, each picture had held a slice of its neighbour"""
    a = np.array(Image.open(os.path.join(ROOT, '_reference/r225/spindler_sheet_raw.png')).convert('RGB')).astype(int)
    light = (a.min(2) >= 222) & (a.max(2) - a.min(2) < 9)
    lab, _ = nd.label(light)
    rim = set(lab[0]) | set(lab[-1]) | set(lab[:, 0]) | set(lab[:, -1])
    figure = ~np.isin(lab, [x for x in rim if x])
    lab, n = nd.label(figure, np.ones((3, 3)))
    size = nd.sum(figure, lab, range(1, n + 1))
    where = nd.find_objects(lab)
    parts = sorted(np.argsort(size)[::-1][:4], key=lambda i: where[i][1].start)
    # the middle of his hips in each picture
    for pose, i, middle in zip(('idle', 'fire', 'hurt', 'death'), parts, (9, 17, 16, 26)):
        q = where[i]
        full = np.dstack([a[q], np.where(lab[q] == i + 1, 255, 0)]).astype(np.uint8)
        save(f'bosses/spindler_{pose}', standing(closed(small(full, .125, cut=.45, sharp=70)), middle + 1))


def jobs():
    """the standing figure from the black paper. His sweater is black too, but never as black as the paper."""
    im = np.array(Image.open(STAGING + 'r199/jobs_enemy_raw.png').convert('RGB'))
    m = nd.binary_closing(np.pad(im.max(2) >= 5, 20), iterations=8)[20:-20, 20:-20]
    m = nd.binary_fill_holes(biggest(np.dstack([im, np.where(nd.binary_opening(m, iterations=3), 255, 0)]).astype(np.uint8))[..., 3] > 0)
    f = im.astype(np.float32)
    y = np.mgrid[0:im.shape[0], 0:im.shape[1]][0]
    v, grey = f.max(2), f.max(2) - f.min(2) < 26
    knit = m & grey & (v < 120) & (y > 255) & (y < 700)
    f[knit] = f[knit] * 1.75 + np.array([12, 13, 20])
    denim = m & (f[..., 2] > f[..., 0] + 12) & (y > 600)
    f[denim] *= 1.12
    a = tight(np.dstack([f.clip(0, 255), np.where(m, 255, 0)]).astype(np.uint8))
    a = ring(small(a, 88 / a.shape[0], cut=.48, sharp=90))
    save('bosses/jobs', standing(a, 23))


def chopper():
    """white paper was left between the blades, in the rotor hub and under the belly"""
    a = shipped('helicopter.png')
    low = a[..., :3].min(2).astype(int)
    grey = a[..., :3].max(2).astype(int) - low
    solid = a[..., 3] > 0
    lab, n = nd.label(solid & (low >= 215) & (grey < 18))
    size, where = nd.sum(lab > 0, lab, range(1, n + 1)), nd.find_objects(lab)
    gone = np.zeros_like(solid)
    for i, q in enumerate(where):
        x, y = q[1].start, q[0].start
        hub, scrap = 128 <= x <= 148 and 18 <= y <= 30, 130 <= x <= 142 and 100 <= y <= 110
        if size[i] >= 40 or hub or scrap:           # everything smaller elsewhere is a lamp or a glint
            gone |= lab == i + 1
    for _ in range(3):                              # and the pale rim it left on the metal
        gone |= nd.binary_dilation(gone, np.ones((3, 3))) & solid & (low >= 95) & (grey < 26)
    a[gone] = 0
    save('bosses/chopper', a)


def bonzi():
    """his resting picture had lost its dark lines. This is the calm stance he falls into after an attack."""
    save('bosses/bonzi', shipped('r723/bonzi/popup_recover.png')[24:88, 26:90])


# ------------------------------------------------------------------ the four small ones
# One painting each. It is taken apart at the joints, the parts are turned, and the whole is reduced once, so all
# poses are the same creature at the same size, looking left as the game expects.
PAD = 300
Y, X = np.mgrid[0:1024, 0:1024]


def disc(cx, cy, rx, ry):
    return ((X - cx) / rx) ** 2 + ((Y - cy) / ry) ** 2


def off_paper(path):
    a = np.array(Image.open(path).convert('RGB')).astype(int)
    low, grey = a.min(2), a.max(2) - a.min(2)
    lab, _ = nd.label((low > 214) & (grey < 26))
    rim = set(lab[0]) | set(lab[-1]) | set(lab[:, 0]) | set(lab[:, -1])
    out = np.isin(lab, [x for x in rim if x])
    windows, n = nd.label((low > 228) & (grey < 12) & ~out)      # paper shut in between chain links
    size = nd.sum(windows > 0, windows, range(1, n + 1))
    out |= np.isin(windows, [i + 1 for i, s in enumerate(size) if s >= 250])
    out |= nd.binary_dilation(out) & (low > 150) & (grey < 40)
    return biggest(np.dstack([a, np.where(out, 0, 255)]).astype(np.uint8))


def split(a, *shapes):
    """the painting without these parts, then the parts, all on a wider canvas so that they have room to turn"""
    parts, rest = [], a.copy()
    for points in shapes:
        m = poly(a.shape, points)
        p = a.copy()
        p[~m] = 0
        rest[m] = 0
        parts.append(p)
    return rest, parts


def wide(a):
    return np.pad(a, ((PAD, PAD), (PAD, PAD), (0, 0)))


def move(a, joint, deg=0, sx=1, sy=1, dx=0, dy=0):
    """turn, stretch and shift one part round its joint"""
    if not (deg or dx or dy) and sx == sy == 1:
        return a
    px, py = joint[0] + PAD, joint[1] + PAD
    c, s = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    ox, oy = px + dx, py + dy
    back = (c / sx, s / sx, px - (c * ox + s * oy) / sx, -s / sy, c / sy, py + (s * ox - c * oy) / sy)
    pm = premultiplied(a)
    size = (a.shape[1], a.shape[0])
    return straight([np.asarray(Image.fromarray(pm[..., k]).transform(size, Image.AFFINE, back, Image.BILINEAR)) for k in range(4)]).astype(np.uint8)


def over(*layers):
    o = Image.fromarray(layers[0], 'RGBA')
    for one in layers[1:]:
        o.alpha_composite(Image.fromarray(one, 'RGBA'))
    return np.array(o)


def frame(a, scale, corner, size, **kw):
    """reduce the part of the canvas that starts at painting point `corner`, so all poses share one frame"""
    x, y = corner[0] + PAD, corner[1] + PAD
    return hard(average(a, size, (x, y, x + size[0] / scale, y + size[1] / scale)), **kw)


def dab(a, mask, color):
    a[mask & (a[..., 3] > 0)] = (*color, 255)


def folder():
    a = off_paper(GENAI + 'enemy_folder_v2.png')
    f = a[..., :3].astype(int)
    # At game size a tooth is one pixel: they have to be whiter, and the eyes larger, than on the painting.
    gums = poly(a.shape, [(150, 480), (350, 540), (350, 590), (150, 560)]) \
        | poly(a.shape, [(165, 655), (265, 630), (340, 650), (400, 660), (385, 720), (270, 800), (180, 770)])
    teeth = gums & (lum(a) > 118) & (f.max(2) - f.min(2) < 95)
    dab(a, nd.binary_dilation(nd.binary_opening(teeth), iterations=4) & gums, (250, 238, 210))
    for ex, ey, rx, ry in ((192, 424, 30, 30), (300, 458, 46, 36)):
        dab(a, disc(ex, ey, rx, ry) < 1.5, (60, 6, 8))
        dab(a, disc(ex, ey, rx, ry) < 1, (255, 34, 30))
        dab(a, disc(ex - 4, ey - 4, rx * .42, ry * .42) < 1, (255, 190, 170))
    body, (far, near, jaw) = split(
        a, [(80, 100), (110, 105), (300, 215), (362, 280), (372, 378), (312, 392), (262, 330), (150, 310), (80, 190)],
        [(538, 262), (560, 235), (700, 130), (930, 55), (975, 68), (900, 115), (885, 180), (965, 210), (960, 255), (905, 250), (950, 360),
         (870, 445), (812, 482), (700, 512), (640, 500), (588, 562), (510, 552), (496, 540), (508, 472), (565, 430), (590, 385), (552, 285)],
        [(160, 752), (168, 675), (205, 660), (262, 640), (330, 650), (372, 612), (405, 640), (425, 690), (290, 845), (270, 840)])
    root = poly(a.shape, [(500, 460), (560, 430), (585, 455), (620, 600), (560, 620), (500, 560)]) & (body[..., 3] == 0)
    body = spread(body, root)                                    # card where the wing had covered it
    throat = poly(a.shape, [(255, 600), (330, 560), (400, 640), (420, 690), (330, 740), (270, 690)]) & (body[..., 3] == 0)
    body[throat] = (70, 14, 16, 255)
    body, far, near, jaw = map(wide, (body, far, near, jaw))

    def pose(shut, wing=1, far_wing=1, flick=0, tilt=0, dy=0):   # a wing at -1 beats down
        o = over(move(far, (338, 380), flick * .75, sy=far_wing), body, move(jaw, (402, 668), shut), move(near, (536, 522), flick, sy=wing))
        return ring(lift(frame(move(o, (420, 560), tilt, dy=dy), .0335, (40, -20), (34, 32), sharp=60), 1.08))
    yield 'folder', pose(14)
    yield 'folder_walk_2', pose(20, .38, .4, dy=-12)
    yield 'folder_walk_3', pose(26, -.6, -.42, dy=-24)
    yield 'folder_attack', pose(-8, flick=-8)
    yield 'folder_hurt', pose(30, -.3, .35, tilt=16)


def stapler():
    a = off_paper(GENAI + 'enemy_stapler_v2.png')
    grey = a[..., :3].astype(int).max(2) - a[..., :3].astype(int).min(2) < 60
    gums = poly(a.shape, [(125, 305), (305, 340), (300, 440), (190, 440), (120, 400)]) \
        | poly(a.shape, [(165, 530), (600, 495), (600, 560), (300, 680), (165, 650)])
    dab(a, gums & grey, (40, 34, 34))
    for x0, x1, upper in ((132, 160, 1), (196, 224, 1), (266, 296, 1), (172, 198, 0), (238, 264, 0), (334, 358, 0), (398, 422, 0), (470, 494, 0), (540, 564, 0)):
        lane = (X >= x0 - 3) & (X <= x1 + 3)                     # every second tooth, or they run together
        dab(a, nd.binary_dilation(gums & lane & grey & ((Y < 460) if upper else (Y > 480)), iterations=2) & lane, (240, 236, 224))
    for ex, ey, rx, ry in ((214, 256, 40, 40), (128, 248, 22, 30)):
        dab(a, disc(ex, ey, rx, ry) < 1.35, (24, 10, 10))
        dab(a, disc(ex, ey, rx, ry) < .9, (255, 214, 64))
        dab(a, disc(ex, ey, rx, ry) < .2, (255, 255, 230))
    base, (arm, front, back, end) = split(
        a, [(95, 110), (260, 110), (600, 195), (820, 325), (948, 450), (948, 525), (905, 580), (852, 556), (705, 474), (700, 502), (640, 500),
            (312, 392), (302, 440), (190, 440), (120, 405), (95, 310)],
        [(405, 690), (430, 664), (500, 662), (505, 780), (440, 802), (442, 885), (300, 908), (222, 888), (238, 818), (392, 738)],
        [(652, 628), (740, 606), (765, 700), (872, 688), (908, 842), (792, 880), (702, 848), (698, 742)],
        [(700, 470), (852, 556), (905, 580), (948, 525), (948, 430), (860, 370), (760, 420)])
    base = over(end, base)                                       # the hinge end stays when the arm swings
    base, arm, front, back = map(wide, (base, arm, front, back))

    def pose(shut, f=(0, 0, 0), b=(0, 0, 0), tilt=0, dy=0):      # legs: turn, dx, dy
        o = over(move(back, (705, 640), b[0], dx=b[1], dy=b[2]), move(front, (462, 680), f[0], dx=f[1], dy=f[2]), base, move(arm, (892, 524), -shut))
        return ring(lift(frame(move(o, (520, 700), tilt, dy=dy), .0292, (68, 60), (28, 25), sharp=50), 1.25))
    yield 'stapler', pose(7)
    yield 'stapler_walk_1', pose(2, (14, 0, 0), (-10, 0, 0))
    yield 'stapler_walk_2', pose(15, (-14, 10, -30), (14, 0, -20), dy=20)
    yield 'stapler_attack', pose(-5, (-24, 0, -20), (-26, 20, -20))
    yield 'stapler_hurt', pose(17, (18, 0, -10), (-18, 0, -10), tilt=-9)


def cabinet():
    a = off_paper(GENAI + 'enemy_cabinet_v2.png')
    f = a[..., :3].astype(int)
    fire = poly(a.shape, [(310, 230), (560, 230), (560, 560), (310, 560)]) & (f[..., 0] > 110) & (f[..., 1] < 90) & (f[..., 2] < 90) & (a[..., 3] > 0)
    body, (far, near, left, right) = split(
        a, [(285, 340), (306, 345), (302, 372), (296, 400), (306, 470), (298, 500), (262, 560), (270, 690), (235, 712), (210, 742), (128, 735),
            (120, 600), (175, 500), (262, 420), (290, 400)],
        [(655, 275), (700, 258), (785, 258), (845, 380), (866, 540), (892, 600), (885, 700), (835, 740), (785, 705), (742, 668), (738, 600),
         (780, 480), (768, 410), (700, 352), (655, 352)],
        [(372, 640), (470, 640), (476, 770), (490, 850), (352, 882), (268, 862), (272, 802), (350, 786), (362, 700)],
        [(562, 640), (690, 630), (705, 770), (750, 858), (632, 910), (526, 892), (526, 832), (585, 788), (572, 720)])
    body = spread(body, poly(a.shape, [(650, 262), (740, 262), (742, 360), (650, 360)]) & (body[..., 3] == 0))
    body[poly(a.shape, [(300, 630), (745, 630), (745, 662), (300, 662)]) & (body[..., 3] == 0)] = (18, 16, 18, 255)

    def lit(k):
        o = body.astype(np.float32)
        m = nd.binary_dilation(fire, iterations=3) & (body[..., 3] > 0)
        o[..., 0][m] = np.clip(o[..., 0][m] * k + 40 * (k - .4), 0, 255)
        o[..., 1:3][m] *= min(1, k * .7)
        return wide(o.clip(0, 255).astype(np.uint8))

    def solid(p):                                                # chain links are thinner than a game pixel
        s = p[..., 3] > 0
        return wide(spread(p, nd.binary_closing(np.pad(s, 40), iterations=14)[40:-40, 40:-40] | nd.binary_dilation(s, iterations=7)))
    warm, hot, cold = lit(1.5), lit(2.3), lit(.35)
    far, near, left, right = solid(far), solid(near), wide(left), wide(right)

    def pose(l=(0, 0, 0), r=(0, 0, 0), arms=(0, 0), tilt=0, dy=0, case=None):
        top = over(move(far, (302, 352), arms[0]), warm if case is None else case, move(near, (690, 312), arms[1]))
        o = over(move(right, (630, 660), r[0], dx=r[1], dy=r[2]), move(left, (420, 660), l[0], dx=l[1], dy=l[2]), move(top, (520, 650), tilt, dy=dy))
        return ring(lift(frame(o, .0425, (20, 40), (44, 37), sharp=70), 1.36))
    yield 'cabinet', pose()
    yield 'cabinet_walk_1', pose((12, -34, 0), (-12, 30, 0), (-14, 16))
    yield 'cabinet_walk_2', pose((0, 20, -34), (0, -10, 0), dy=-22)
    yield 'cabinet_walk_3', pose((-12, 48, 0), (12, -46, 0), (14, -14))
    yield 'cabinet_walk_4', pose((0, 14, 0), (0, -10, -34), dy=-22)
    yield 'cabinet_attack', pose((6, -20, 0), (-8, 20, 0), (62, 104), tilt=6, case=hot)
    yield 'cabinet_hurt', pose((-6, 10, 0), (-10, 10, 0), (-30, -34), tilt=13, case=cold)


def holepunch():
    a = off_paper(GENAI + 'enemy_holepunch_v2.png')
    a[(Y > 566) & poly(a.shape, [(440, 560), (625, 560), (625, 620), (440, 620)])] = 0      # falling paper dots: specks at game size
    body, blades = split(
        a, [(335, 112), (500, 112), (500, 195), (335, 195)], [(546, 120), (700, 120), (700, 200), (546, 200)],
        [(690, 158), (826, 158), (826, 232), (690, 232)], [(866, 165), (998, 165), (998, 235), (866, 235)])
    f = body.astype(np.float32)
    # The steel plate with its punch holes is what tells you what this thing is.
    plate = poly(a.shape, [(236, 262), (360, 240), (432, 262), (436, 570), (360, 588), (240, 560)]) & (body[..., 3] > 0)
    f[plate, :3] = f[plate, :3] * .45 + np.array([66, 71, 82])
    for hy in (322, 414, 506):
        f[disc(337, hy, 34, 32) < 1, :3] = (4, 4, 8)
    c = body[..., :3].astype(int)
    belt = (c.max(2) - c.min(2) > 38) & (lum(body) > 70) & (X > 500) & (Y > 250)
    f[belt, :3] = f[belt, :3] * .6 + np.array([37, 30, 21])
    body = f.clip(0, 255).astype(np.uint8)

    def blade(p):
        o = spread(p, nd.binary_dilation(p[..., 3] > 0, np.ones((3, 1)), iterations=5)).astype(np.float32)
        o[o[..., 3] > 0, :3] = o[o[..., 3] > 0, :3] * .35 + np.array([84, 90, 100])
        return wide(o.clip(0, 255).astype(np.uint8))

    def lens(look):
        o, eye = body.copy(), disc(122, 385, 52, 72)
        if look == 'on':
            dab(o, eye < 1.2, (150, 8, 14))
            dab(o, eye < .75, (236, 30, 28))
            dab(o, disc(140, 372, 22, 30) < 1, (255, 220, 200))
        elif look == 'hot':
            dab(o, eye < 1.9, (255, 60, 40))
            dab(o, eye < 1, (255, 150, 96))
            dab(o, disc(126, 382, 34, 50) < 1, (255, 255, 236))
        else:
            dab(o, eye < 1.1, (58, 12, 16))
        return wide(o)
    blades = [blade(b) for b in blades]

    def pose(span, look='on', tilt=0, dx=0):
        o = over(lens(look), *[move(b, (523, 158) if i < 2 else (845, 196), sx=span) for i, b in enumerate(blades)])
        return ring(lift(frame(move(o, (520, 400), tilt, dx=dx), .0335, (30, 80), (35, 20), cut=.42), 1.45, .92))
    yield 'holepunch', pose(1)
    yield 'holepunch_walk_2', pose(.4)
    yield 'holepunch_attack', pose(1, 'hot', dx=14)
    yield 'holepunch_hurt', pose(.4, 'off', tilt=-13)


def grunts():
    """All poses of one kind get one canvas: the body on its middle column, and the feet, or the lowest point of the
    resting picture for those who fly, on its last row."""
    for kind, middle in ((folder, 15), (stapler, 15), (cabinet, 21.5), (holepunch, 18)):
        poses = list(kind())
        rest = poses[0][1]
        floor = int(np.where(rest[..., 3].any(1))[0].max()) + 1
        for name, a in poses:
            a = a.copy()
            if a[floor:, :, 3].any():                            # a pose that hangs lower moves up to stand on the row
                drop = int(np.where(a[..., 3].any(1))[0].max()) + 1 - floor
                a = np.roll(a, -drop, 0)
            save('enemies/' + name, centred(a[:floor], middle))


# ------------------------------------------------------------------ the dark ones
def dark():
    """sapper, turret, mortar and summoner were as dark as the rooms they stand in: their inner pixels get light"""
    for name, gain, gamma, top in (
            ('sapper', 1.75, .9, 215), ('sapper_walk', 1.75, .9, 215), ('sapper_attack', 1.75, .9, 215),
            ('turret', 1.6, .88, 205), ('turret_attack', 1.6, .88, 205), ('turret_cool', 1.6, .88, 205),
            ('mortar', 1.6, .9, 210), ('mortar_attack', 1.6, .9, 210), ('mortar_fire', 1.6, .9, 210),
            ('summoner', 1.5, .85, 250), ('summoner_attack', 1.5, .85, 250), ('summoner_cast', 1.5, .85, 250)):
        a = shipped(f'r720/enemies/{name}.png')
        a[..., 3] = np.where(a[..., 3] >= 110, 255, 0)
        inner = lum(a) > 14                                      # the black line round the figure stays black
        o = lift(a, gain, gamma, 6, top)
        save('enemies/' + name, np.where(inner[..., None], o, a))


# ------------------------------------------------------------------ what they throw
def shots():
    sheet = GENAI + 'r729_shots.png'
    names = ('paper_1', 'paper_2', 'staple', 'ink', 'strip_1', 'strip_2', 'shard', 'clip', 'bolt', 'round', 'apple', 'tag', 'saw', 'saw_sparks', 'star', 'puff')
    raw = {n: np.array(c[0]) for n, c in zip(names, cells(sheet, 4, 4, min_area=30))}
    out = lambda name, a: save('shots/' + name, a)               # noqa: E731
    for n in (1, 2):
        out(f'paper_{n}', ring(small(unlined(raw[f'paper_{n}']), .075)))
    for n, deg in enumerate((0, 45), 1):
        out(f'staple_{n}', ring(small(turn(unlined(raw['staple']), deg), .068, gain=1.12)))
    for n in (1, 2):
        out(f'strip_{n}', ring(small(unlined(raw[f'strip_{n}']), .068)))
        out(f'strip_{n + 2}', ring(small(turn(unlined(raw[f'strip_{n}']), 45), .068)))
    for n, deg in enumerate((0, 22.5, 45, 67.5), 1):
        out(f'shard_{n}', ring(small(turn(unlined(raw['shard']), deg), .07)))
    # The pink clip: cut from the untouched sheet, because taking the magenta out of it turns pink into red.
    sheet_rgb = np.array(Image.open(sheet).convert('RGB'))
    clip = np.dstack([sheet_rgb, np.array(key(sheet)[0])[..., 3]])[256:512, 768:1024]
    clip[lum(clip) <= 60] = 0
    clip = spread(clip, nd.binary_dilation(clip[..., 3] > 0, iterations=2))
    for n, deg in enumerate((0, 45), 1):
        out(f'clip_{n}', ring(small(turn(clip, deg), .078, cut=.42, gain=1.1)))
    out('bolt', small(raw['bolt'], .072))
    # The general round: painted orange like Clippy's own bullets, so its rim goes to crimson.
    ball = small(unlined(raw['round']), .062).astype(np.float32)
    red = np.clip((ball[..., 0] - ball[..., 1]) / 255, 0, 1)
    ball[..., 0] *= 1 - .12 * red
    ball[..., 1] = ball[..., 1] * (1 - .55 * red) - 20 * red
    ball[..., 2] += 95 * red + 40 * ((ball[..., 1] > 150) & (ball[..., 2] < 200))
    out('round', ring(ball.clip(0, 255).astype(np.uint8)))
    out('apple', ring(small(unlined(raw['apple']), .085)))

    # A falling drop: dark ink with a pale rim for the dark rooms, and the same drop as Ballmer's sweat.
    def tinted(a, low, mid, high):
        k = np.clip(lum(a) / 255, 0, 1)[..., None]
        low, mid, high = (np.array(c, float) for c in (low, mid, high))
        a = a.copy()
        a[..., :3] = np.where(k < .5, low + (mid - low) * k * 2, mid + (high - mid) * (k - .5) * 2).clip(0, 255)
        return a
    drop = biggest(turn(raw['ink'], 90))
    out('ink', ring(small(tinted(drop, (14, 18, 44), (40, 70, 150), (235, 245, 255)), .066), (126, 170, 232)))
    out('sweat', ring(small(tinted(drop, (70, 150, 230), (120, 200, 250), (245, 252, 255)), .06)))

    # The Shredder's floor: a row of blades half sunk into the ground, in two positions.
    saw = raw['saw'].copy()
    saw[:, 72:] = 0                                              # the first of the three
    saw = biggest(saw)
    for n, deg in enumerate((0, 20), 1):
        one = ring(small(unlined(turn(saw, deg), 4), 16 / 78, cut=.45))
        row = np.zeros((12, 48, 4), np.uint8)
        for k in range(3):
            x = round(8 + k * 16 - one.shape[1] / 2)
            part = one[:12, max(0, -x):48 - x]
            spot = row[:part.shape[0], max(0, x):max(0, x) + part.shape[1]]
            spot[part[..., 3] > 0] = part[part[..., 3] > 0]
        out(f'saws_{n}', row)

    # Jobs: the first iPod of the row without its blue haze, and four painted views of the iMac.
    im = np.array(Image.open(STAGING + 'r175/ipod_proj_raw.png').convert('RGB'))[425:560, 40:128]
    v = im.astype(int)
    pod = nd.binary_fill_holes(nd.binary_closing(np.pad((v.min(2) > 70) & (v.max(2) - v.min(2) < 60), 12), iterations=6))[12:-12, 12:-12]
    pod = biggest(np.dstack([im, np.where(pod, 255, 0)]).astype(np.uint8))
    for n, deg in enumerate((0, 45), 1):
        out(f'ipod_{n}', ring(small(turn(pod, deg), .092, sharp=60, gain=1.05)))
    im = np.array(Image.open(STAGING + 'r175/cube_imac_raw.png').convert('RGB'))
    w = im.shape[1] // 3
    for n, view in enumerate((0, 1, 4, 2), 1):
        q = im[w * (view // 3):w * (view // 3) + w, w * (view % 3):w * (view % 3) + w]
        m = nd.binary_fill_holes(nd.binary_closing(np.pad(q.max(2) > 26, 10), iterations=4))[10:-10, 10:-10]
        out(f'imac_{n}', ring(lift(small(biggest(np.dstack([q, np.where(m, 255, 0)]).astype(np.uint8)), .062, sharp=70), 1.55, .9)))

    # Ballmer's chair and Gates's disc are the ones in their own paintings, the chair as light steel.
    chair = biggest(load(GENAI + 'boss_ballmer_hurt.png')[515:858, 446:840])
    grey = lum(chair)[..., None]
    chair[..., :3] = (chair[..., :3] * .35 + grey * .65).astype(np.uint8)
    for n, deg in enumerate((0, 45), 1):
        out(f'chair_{n}', ring(lift(small(turn(chair, deg), .047, sharp=60), 2.6, .8, 14)))
    plate = biggest(load(GENAI + 'boss_founder_hurt.png')[660:800, 520:690])
    for n, flat in enumerate((1, .55, .28), 1):                  # it spins, so we see it from the side as well
        h, w = tight(plate).shape[:2]
        out(f'disc_{n}', ring(hard(average(tight(plate), (round(w * .09), max(2, round(h * .09 * flat)))), .45, 30)))
    # The crisp half of the shipped floppy; the other half was a baked-in blur.
    disk = shipped('floppy_1.png')[:, 8:20]
    disk[..., 3] = np.where(disk[..., 3] > 127, 255, 0)
    out('floppy', ring(disk))
    # The missile on the chopper's own rack.
    rack = shipped('helicopter.png')[93:103, 83:125]
    keep = lum(rack) > 22
    rack[~nd.binary_opening(nd.binary_fill_holes(nd.binary_closing(np.pad(keep, 3), iterations=2)))[3:-3, 3:-3]] = 0
    rack = biggest(rack).repeat(8, 0).repeat(8, 1)
    for n, deg in enumerate((0, 22.5, 45, 67.5), 1):
        out(f'missile_{n}', ring(lift(small(turn(rack, deg), .43 / 8, sharp=30), 1.8, .85, 10)))


def effects():
    """dust at the heels of those who run for it, and the white light and paper Jobs goes up in (4 pictures each)"""
    sheet = [np.array(c[0]) for c in cells(GENAI + 'r729_shots.png', 4, 4, min_area=30)]
    star, puff = sheet[14], sheet[15]
    cloud = biggest(puff)
    cloud[..., :3] = (cloud[..., :3] * np.array([.86, .78, .66])).astype(np.uint8)
    size = 22
    for n, (scale, bright) in enumerate(((.07, 0), (.1, 0), (.125, .5), (.14, .8)), 1):
        a = small(cloud, scale)
        if bright:                                               # it thins out: only its lit tops are left
            soft = nd.uniform_filter(lum(a) * (a[..., 3] > 0), 3)
            a[soft < np.quantile(soft[a[..., 3] > 0], bright)] = 0
        o = np.zeros((size, size, 4), np.uint8)
        a = a[:size, :size]
        o[size - a.shape[0]:, (size - a.shape[1]) // 2:][:a.shape[0], :a.shape[1]] = a
        save(f'fx/dust_{n}', o)
    white = star.copy()
    v = lum(star)[..., None] / 255
    white[..., :3] = (np.array([150, 190, 255]) * (1 - v) + np.array([255, 255, 255]) * v).clip(0, 255)
    paper = [np.where((nd.label(puff[..., 3] > 0, np.ones((3, 3)))[0] == i)[..., None], puff, 0).astype(np.uint8)
             for i in range(1, nd.label(puff[..., 3] > 0, np.ones((3, 3)))[1] + 1)]
    paper = [ring(small(unlined(p), .085)) for p in paper if (p[..., 3] > 0).sum() > 400 and (p[..., 3] > 0).sum() < (cloud[..., 3] > 0).sum()]
    paper += [ring(small(unlined(s), .075)) for s in sheet[:2]]
    size = 112
    where = [(-.9, -.5), (.75, -.8), (-.55, .55), (.95, .25), (.15, -1), (-.2, .85), (-1, .1), (.55, .75)]
    for n, (light, out) in enumerate(((.42, 12), (.56, 26), (.3, 40), (0, 50)), 1):
        o = Image.new('RGBA', (size, size))
        if light:
            s = Image.fromarray(hard(average(tight(white), (round(tight(white).shape[1] * light), round(tight(white).shape[0] * light))), .4), 'RGBA')
            o.alpha_composite(s, ((size - s.width) // 2, (size - s.height) // 2))
        for i, (dx, dy) in enumerate(where):
            p = Image.fromarray(paper[(i + n) % len(paper)], 'RGBA')
            o.alpha_composite(p, (round(size / 2 + dx * out - p.width / 2), round(size / 2 + dy * out * .9 + (n - 1) * 1.5 - p.height / 2)))
        save(f'fx/vanish_{n}', np.array(o))


GROUPS = {f.__name__: f for f in (bosses, spindler, jobs, chopper, bonzi, grunts, dark, shots, effects)}
if __name__ == '__main__':
    for group in sys.argv[1:] or GROUPS:
        print(group)
        GROUPS[group]()
