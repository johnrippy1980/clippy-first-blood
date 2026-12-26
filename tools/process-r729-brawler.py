#!/usr/bin/env python3
"""R729: art of the turret stage (25, played as 3B) and the street brawls (7, 20, 22).

Run from the repository root:  python -I tools/process-r729-brawler.py [room nest gun crt crtron small ...]
Needs numpy, pillow and scipy. Reads sourceart/ and the full-size sheets in _reference/ and _staging/.

The turret stage is built from its own two paintings, both real pixel art at 320x224: the stage card (hall,
sandbags, gun, walking monitors) and CRTRON's card (his standing figure). Nothing in it is drawn by hand except
the floor tiles behind the sandbags, which continue the painting's own seams and colours.
"""
import io, os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from r729_cut import key, cells, shrink, outline, contact   # noqa: E402

OUT = os.path.join(ROOT, 'assets/sprites')
CARD = os.path.join(ROOT, 'sourceart/scenes/card_holdtheline.png')
TOWER = os.path.join(ROOT, 'sourceart/scenes/boss_intros/boss_intro_server_tower.png')
GENAI = os.path.join(ROOT, '_reference/genai')
INK = (10, 10, 16)


def old(name):
    """A small picture as it was in R728; its large painting no longer exists."""
    raw = subprocess.run(['git', '-C', ROOT, 'show', f'3c46152:assets/sprites/{name}'], capture_output=True, check=True).stdout
    return Image.open(io.BytesIO(raw)).convert('RGBA')


def save(img, name, colors=None):
    """Fresh file from pixels only: no metadata. `colors` packs it into a palette."""
    a = np.asarray(img.convert('RGBA')).copy()
    a[a[..., 3] == 0] = 0
    im = Image.fromarray(a, 'RGBA')
    solid = a[..., 3] > 0
    if colors and (a[solid][:, 3] == 255).all():
        # Palette from the solid pixels alone, entry 0 is see-through. Pillow's own way for pictures with
        # transparency spends too few entries on dark tones.
        q = Image.fromarray(a[solid][None, :, :3], 'RGB').quantize(colors - 1, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        idx = np.zeros(solid.shape, np.uint8)
        idx[solid] = np.asarray(q)[0] + 1
        im = Image.fromarray(idx, 'P')
        im.putpalette([0, 0, 0] + q.getpalette()[:3 * (colors - 1)])
        im.info['transparency'] = 0
    path = os.path.join(OUT, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path, optimize=True, **({'transparency': 0} if im.mode == 'P' else {}))
    print(f'{name:40s} {img.width}x{img.height} {os.path.getsize(path)} bytes')


# ---------------------------------------------------------------- the hall
VP = (160.0, 64.7)              # vanishing point of the painted floor
AISLE = 1.2                     # the aisle's edge, in px sideways per px below the vanishing point
SEAM = 0.43                     # the one lengthwise seam inside it
CROSS = (121, 136, 159, 193)    # cross seams of the painted tiles


def card():
    return np.asarray(Image.open(CARD).convert('RGB')).astype(int)


def monster_mask(side):
    """One of the card's two walking monitors: every beige piece of it, gaps closed, screen filled."""
    a = card()
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    x0, y0, x1, y1 = (88, 80, 146, 137) if side == 'left' else (174, 76, 232, 133)
    m = np.zeros(r.shape, bool)
    m[y0:y1, x0:x1] = ((g - b > 7) & (r - b > 14) & (g > 44) & (r - g < 45))[y0:y1, x0:x1]
    lab, n = nd.label(m, np.ones((3, 3)))
    size = nd.sum(m, lab, range(1, n + 1))
    m = np.isin(lab, [i + 1 for i, v in enumerate(size) if v >= 4])
    m |= nd.binary_closing(np.pad(m, 4), np.ones((3, 3)))[4:-4, 4:-4]
    return nd.binary_fill_holes(m)


def gun_mask():
    """The mounted gun with Clippy at its handles, seen from behind, trimmed to its own dark outline."""
    a = card()
    lum = a.mean(-1)
    half = [(160, 109), (162, 110), (163, 113), (165, 117), (165, 124), (168, 127), (169, 131), (171, 135), (173, 139),
            (176, 148), (178, 157), (178, 163), (181, 165), (182, 169), (186, 170), (186, 179), (184, 182), (187, 186),
            (190, 193), (190, 197), (187, 199), (181, 198), (176, 195), (160, 195)]
    im = Image.new('L', (a.shape[1], a.shape[0]), 0)
    ImageDraw.Draw(im).polygon(half + [(320 - x, y) for x, y in reversed(half)], fill=255)
    m = np.asarray(im) > 0
    for y in range(109, 200):                       # cut what lies outside the painted outline
        for xs in (range(128, 160), range(192, 160, -1)):
            xs = [x for x in xs if m[y, x]][:5]
            dark = next((k for k, x in enumerate(xs) if lum[y, x] < 24), 0)
            m[y, xs[:dark]] = False
    brown = (a[..., 0] - a[..., 2] > 8) & (a[..., 0] > 28)
    m[180:196, 132:144] &= ~brown[180:196, 132:144]     # the sandbag seen through his bent arms
    m[180:196, 177:189] &= ~brown[180:196, 177:189]
    tint = (a[..., 0] - a[..., 2] > 5) | (a[..., 1] - np.maximum(a[..., 0], a[..., 2]) > 5) | (a[..., 0] - a[..., 1] > 7)
    tint[163:178, 138:144] = tint[163:178, 176:182] = False                 # his wooden grips
    for _ in range(4):                              # bags, tarpaulin and red light along the edge
        edge = m & ~nd.binary_erosion(m, nd.generate_binary_structure(2, 1))
        m &= ~(edge & tint)
    return m


def hall():
    """The card's hall without monsters, sandbags and gun, floor continued down to y 262."""
    src = card().astype(np.float32)
    h, w = src.shape[:2]
    a = np.zeros((262, w, 3), np.float32)
    a[:h] = src
    # --- what the two monsters and the gun hide: pillars and racks go straight down to the aisle's edge
    grow = nd.generate_binary_structure(2, 2)
    hidden = nd.binary_dilation(monster_mask('left') | monster_mask('right') | gun_mask(), grow, iterations=2)
    clean = {}                                      # the red-lit tiles, row by row, from the free strip
    for y in range(80, 121):
        row = src[y, 156:165] if y < 109 else np.concatenate([src[y, 144:151], src[y, 169:174]])
        lum = row.mean(-1)
        clean[y] = row[np.abs(lum - np.median(lum)) < 9].mean(0)
    for y, x in zip(*np.nonzero(hidden)):
        if y >= 121:
            continue
        top = 81 if x < 160 else 77
        side = 160 - x if x < 160 else x - 159
        foot = VP[1] + side / AISLE
        if y < foot:
            rack = 14 if side >= 61 else 9 if 30 <= side <= 36 else 1      # shelves with lamps repeat, walls do not
            a[y, x] = src[y - rack * ((y - top) // rack + 1), x]
            if y + 1 >= foot:
                a[y, x] *= .35                                              # dark line where they meet the floor
        else:
            seam = abs(side - .5 - SEAM * (y - VP[1])) < .6
            a[y, x] = clean[y] * (.62 if seam else 1)
    # --- the plain tiles in front, continued under the sandbags
    tile = np.array([0x1f, 0x27, 0x32], np.float32)
    aside = np.array([0x15, 0x1d, 0x27], np.float32)
    dark = np.array([0x10, 0x15, 0x22], np.float32)
    keep = np.zeros((262, w), bool)
    keep[:h] = True
    keep[121:h] = False
    for y in range(121, 194):                       # the painted floor left and right of the sandbags stays
        lim = int(max(20, 100 - (y - 121) * 1.6 if y <= 150 else 43 - (y - 150) * 1.05))
        keep[y, :lim] = keep[y, w - lim:] = True
    keep[121:137] |= ~hidden[121:137] & (np.abs(np.arange(w) - 160) < 58)
    for y in range(121, 137):                       # but not the tarpaulin
        green = (src[y, :, 1] - src[y, :, 0] > 12) & (src[y, :, 1] > 52) & (np.abs(np.arange(w) - 160) < 66)
        keep[y] &= ~nd.binary_dilation(green, iterations=2)
    keep[130:] &= np.abs(np.arange(w) - 160) >= 58
    keep[:h] &= ~hidden
    keep[:121] = True
    for y in range(121, 262):
        for x in range(w):
            if not keep[y, x]:
                c = tile if abs(x + .5 - VP[0]) < AISLE * (y - VP[1]) else aside
                a[y, x] = c * (1 + 0.02 * np.sin(x * 12.9898 + y * 78.233))
    # seams: cross ones first, then lengthwise, 1 px with a soft neighbour like the painted ones
    for y in CROSS + (247,):
        for x in range(w):
            if not keep[y, x]:
                a[y, x] = dark
                a[y + 1, x] = a[y + 1, x] * .55 + dark * .45
    for s in (-AISLE, -SEAM, SEAM, AISLE):
        for y in range(121, 262):
            xi = int(np.floor(VP[0] + s * (y - VP[1])))
            for k in ((0, 1) if abs(s) > 1 else (0,)):
                if 0 <= xi + k < w and not keep[y, xi + k]:
                    a[y, xi + k] = dark if k == 0 else a[y, xi + k] * .6 + dark * .4
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), 'RGB')


# The hall is raised so that its floor starts where the monsters do (y 66); 16 and 8 px spare for screen shake.
ROOM = dict(x=16, y=14, w=288, h=240)


def room():
    r = hall().crop((ROOM['x'], ROOM['y'], ROOM['x'] + ROOM['w'], ROOM['y'] + ROOM['h']))
    q = r.quantize(200, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    path = os.path.join(OUT, 'r729_turret_hall.png')
    q.save(path, optimize=True)
    print('r729_turret_hall.png', r.size, os.path.getsize(path), 'bytes')


# The sandbags stand 32 px lower on the screen than on the card, so near monsters still look over them.
NEST = dict(x=16, y=126, w=288, h=78)


def nest():
    """Sandbags, tarpaulin and ammunition box, with the bags continued behind the gun."""
    a = card()
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    hull = Image.new('L', (a.shape[1], a.shape[0]), 0)
    d = ImageDraw.Draw(hull)
    d.polygon([(34, 224), (34, 178), (39, 168), (58, 155), (70, 146), (84, 145), (92, 138), (97, 130), (133, 130), (152, 138), (170, 138),
               (184, 127), (222, 128), (229, 139), (233, 145), (242, 145), (252, 149), (264, 158), (276, 168), (284, 180), (281, 193), (286, 224)], fill=255)
    d.polygon([(20, 224), (20, 206), (33, 193), (67, 193), (67, 224)], fill=255)
    d.polygon([(253, 224), (253, 193), (287, 193), (300, 206), (300, 224)], fill=255)
    hull = np.asarray(hull) > 0
    gun = nd.binary_dilation(gun_mask(), nd.generate_binary_structure(2, 2), iterations=1)
    feet = nd.binary_dilation(monster_mask('left') | monster_mask('right'), iterations=2)
    out = a.copy()
    # bags behind the gun: the right half of the wall, mirrored and set beside itself, the top one 5 px lower
    behind = np.zeros(gun.shape, bool)
    behind[143:204, 131:190] = gun[143:204, 131:190]
    behind[180:204, 131:146] = behind[180:204, 175:190] = True
    behind[143:204, 146:175] = True
    for y, x in zip(*np.nonzero(behind)):
        sx = 190 + (189 - x if x >= 160 else x - 131)
        sy = y - 5 if y < 163 else y
        out[y, x] = a[sy, sx]
    r, g, b = out[..., 0], out[..., 1], out[..., 2]
    brown = (r - b > 9) & (r > 36)
    green = (g - r > 8) & (g > 40) & (g - b > 2)
    olive = (r - b > 6) & (g > 36)
    steel = np.zeros(gun.shape, bool)
    steel[148:174, 110:146] = (b[148:174, 110:146] > 40)
    box = np.zeros(gun.shape, bool)
    box[193:, :67] = box[193:, 253:] = True
    m = hull & (brown | green | olive | steel | box) & ~(feet & ~brown & ~green)
    m[:143, 146:176] &= green[:143, 146:176]
    m &= ~(feet & (np.arange(m.shape[0])[:, None] < 131))
    m |= behind
    m = nd.binary_fill_holes(nd.binary_closing(np.pad(m, 6), np.ones((3, 3)), iterations=2)[6:-6, 6:-6] & (hull | behind) | m)
    lab, n = nd.label(m, np.ones((3, 3)))
    size = nd.sum(m, lab, range(1, n + 1))
    m = np.isin(lab, [i + 1 for i, v in enumerate(size) if v > 200])
    # the tarpaulin where a monster's foot stood on it
    for y in range(129, 138):
        for x in np.nonzero(m[y] & feet[y])[0]:
            row = np.nonzero(m[y] & ~feet[y] & green[y])[0]
            if len(row) and out[y, x].mean() > 0 and not green[y, x]:
                out[y, x] = out[y, row[np.argmin(np.abs(row - x))]]
    im = Image.fromarray(np.dstack([out, np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')
    im = im.crop((NEST['x'] + 1, NEST['y'] + 1, NEST['x'] + NEST['w'] - 1, NEST['y'] + NEST['h'] - 1))
    save(outline(im, INK), 'r729_turret_nest.png', 128)


def bandana(width):
    """Clippy's headband with knot and tails, from the new back-view sheet."""
    im = Image.open(os.path.join(GENAI, 'r729_clippy_back.png')).convert('RGB').crop((120, 55, 226, 165))
    a = np.asarray(im).astype(int)
    red = (a[..., 0] - a[..., 1] > 60) & (a[..., 0] > 90)
    m = nd.binary_closing(np.pad(red, 8), np.ones((3, 3)), iterations=3)[8:-8, 8:-8]
    m = nd.binary_fill_holes(m)
    lab, n = nd.label(m)
    m = lab == int(np.argmax(nd.sum(m, lab, range(1, n + 1)))) + 1
    band = Image.fromarray(np.dstack([a, np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')
    return outline(shrink(band.crop(band.getbbox()), width=width), INK)


def turned(img, deg, px, py, r, k=8):
    """`img` turned clockwise about (px, py), on a square of 2r: enlarged first, so no painted pixel gets lost."""
    big = img.resize((img.width * k, img.height * k), Image.NEAREST)
    cv = Image.new('RGBA', (2 * r * k, 2 * r * k), (0, 0, 0, 0))
    cv.paste(big, (round((r - px) * k), round((r - py) * k)))
    return shrink(cv.rotate(-deg, Image.NEAREST), scale=1 / k)


# Gun sheet: 7 x 3 cells of 84 px with the breech (turning point in the middle), below them 7 x 3 cells of 38 px
# with the barrel (its own middle, 49 px in front of the turning point). Step n is turned 4 n degrees to the right.
GUN_PIVOT = (160, 172)
GUN_CELL, BARREL_CELL, BARREL_AT = 84, 38, 49


def gun_parts(who='clippy'):
    a, m = card(), gun_mask()
    lum = a.mean(-1)
    # take the painted outline off; a fresh closed one goes on after turning
    edge = m & ~nd.binary_erosion(m, nd.generate_binary_structure(2, 1))
    m = m & ~(edge & (lum < 34))
    m[196:] = False
    if who == 'bonzi':                              # the bare gun: Clippy's wire becomes steel, his arms go
        wire = (lum > 96) & (a[..., 2] >= a[..., 0])
        wire[:146] = False
        a = a.copy()
        a[nd.binary_dilation(wire) & m] = (0x2b, 0x36, 0x3f)
        m[163:, :145] = m[163:, 176:] = False
    im = Image.fromarray(np.dstack([a, np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')
    breech, barrel = im.copy(), im.copy()
    breech.paste((0, 0, 0, 0), (0, 0, im.width, 136))
    barrel.paste((0, 0, 0, 0), (0, 137, im.width, im.height))
    if who == 'bonzi':
        back = old('bonzi_back_idle.png')
        k = np.asarray(back).copy()
        k[..., 3] = np.where(k[..., 3] > 110, 255, 0)
        breech.alpha_composite(outline(Image.fromarray(k, 'RGBA'), INK), (GUN_PIVOT[0] - back.width // 2 - 1, 149))
    else:
        band = bandana(33)
        breech.alpha_composite(band, (GUN_PIVOT[0] - band.width // 2, 151))
    return breech, barrel


def gun(who='clippy'):
    breech, barrel = gun_parts(who)
    c, b = GUN_CELL, BARREL_CELL
    sheet = Image.new('RGBA', (7 * c, 3 * c + 3 * b), (0, 0, 0, 0))
    for n in range(21):
        one = outline(turned(breech, 4 * n, GUN_PIVOT[0], GUN_PIVOT[1], c // 2 - 1), INK)
        two = outline(turned(barrel, 4 * n, GUN_PIVOT[0], GUN_PIVOT[1] - BARREL_AT, b // 2 - 1), INK)
        sheet.paste(one, (n % 7 * c, n // 7 * c))
        sheet.paste(two, (n % 7 * b, 3 * c + n // 7 * b))
    save(sheet, 'r729_turret_gun.png' if who == 'clippy' else 'r729_turret_gun_bonzi.png', 96)
    if who == 'clippy':
        gun('bonzi')


# ---------------------------------------------------------------- the walking monitors
# One sheet: a row per size, 9 cells in it: four screens (blue, warning, terminal, virus) times two steps, then the wreck.
CRT_SIZES = (16, 18, 20, 22, 24, 26, 28, 31, 34, 37, 40, 44, 48)     # height with outline; today's 48 x depth scale
SCREENS = {                 # screen, eyes, lettering
    'bsod': ((22, 62, 214), (255, 44, 40), (232, 240, 255)),
    'error': ((206, 132, 20), (120, 6, 6), (255, 236, 150)),
    'terminal': None,       # as painted
    'virus': ((112, 26, 150), (120, 255, 84), (255, 120, 226)),
}


def monsters():
    """The card's right monitor man: step 1 as painted, step 2 with feet and hands changed over."""
    a, m = card(), monster_mask('right')
    im = Image.fromarray(np.dstack([a, np.where(m, 255, 0)]).astype(np.uint8), 'RGBA').crop((174, 76, 230, 134))
    one = im
    # pieces, in the crop's own pixels: front foot, back foot, left hand, right hand
    foot, back = im.crop((16, 46, 27, 55)), im.crop((37, 43, 49, 53))
    left, right = im.crop((1, 33, 15, 45)), im.crop((44, 27, 54, 45))
    body = im.copy()
    for box in ((16, 47, 27, 58), (40, 45, 56, 58)):
        body.paste((0, 0, 0, 0), box)
    clear = np.asarray(body).copy()
    clear[33:46, 0:12] = 0                          # left hand
    clear[30:46, 45:56] = 0                         # right hand
    body = Image.fromarray(clear, 'RGBA')
    dark = lambda i, k: Image.fromarray(np.dstack([np.asarray(i)[..., :3] * k, np.asarray(i)[..., 3]]).astype(np.uint8), 'RGBA')
    two = Image.new('RGBA', im.size, (0, 0, 0, 0))
    two.alpha_composite(dark(foot, .62), (17, 42))                  # this foot goes back, behind the case
    two.alpha_composite(right, (43, 24))                            # and this hand up
    two.alpha_composite(body, (0, 0))
    two.alpha_composite(foot, (32, 46))
    two.alpha_composite(left, (2, 35))
    return one, two


def screened(im, kind):
    """The painted screen in other colours: background, eyes and lettering keep their own light and shade."""
    if not SCREENS[kind]:
        return im
    bg, eye, text = [np.array(c, np.float32) for c in SCREENS[kind]]
    a = np.asarray(im).astype(np.float32).copy()
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    ys, xs = np.mgrid[0:a.shape[0], 0:a.shape[1]]
    inside = (a[..., 3] > 0) & (xs >= 11 + (ys - 13) * .19) & (xs <= 34 + (ys - 13) * .19) & (ys >= 13) & (ys <= 31)
    red = inside & (r > 90) & (r > g * 1.6)
    green = inside & ~red & (g > 74)
    base = inside & ~red & ~green & ((g >= r) | (r < 60))
    lum = a[..., :3].mean(-1)
    for mask, col, ref in ((base, bg, 33.0), (green, text, 78.0), (red, eye, 92.0)):
        k = np.clip(lum / ref, .45, 1.12)[..., None]
        a[..., :3] = np.where(mask[..., None], np.clip(col * k, 0, 255), a[..., :3])
    return Image.fromarray(a.astype(np.uint8), 'RGBA')


def sized(im, h, bright=None):
    """Reduced to `h` px including a fresh outline. `bright` marks pixels that must not drown (eyes)."""
    s = (h - 2) / im.height
    w2, h2 = max(1, round(im.width * s)), h - 2
    a = np.asarray(im).astype(np.float32)
    al = a[..., 3] / 255
    wt = al * (1 + (2.2 * bright if bright is not None else 0))
    red = lambda x: np.asarray(Image.fromarray(x.astype(np.float32)).resize((w2, h2), Image.BOX))
    cov, ws = red(al), np.maximum(red(wt), 1e-5)
    rgb = np.dstack([red(a[..., k] * wt) / ws for k in range(3)])
    return outline(Image.fromarray(np.dstack([np.clip(rgb, 0, 255), np.where(cov >= .5, 255, 0)]).astype(np.uint8), 'RGBA'), INK)


def wreck():
    """What is left of one: his own monitor fallen on its side, with the cracked glass of CRTRON's dead head."""
    one = np.asarray(monsters()[0]).astype(np.float32).copy()
    one[35:] = 0                                    # monitor only, no case, no hands, no feet
    one[28:, 46:] = 0
    glass = Image.open(os.path.join(GENAI, 'r729_crtron.png')).convert('RGB').crop((752, 790, 856, 872)).resize((26, 20), Image.BOX)
    glass = np.clip(np.asarray(glass).astype(np.float32) * 1.5, 0, 255)
    ys, xs = np.mgrid[0:one.shape[0], 0:one.shape[1]]
    lum = one[..., :3].mean(-1)
    dark = (one[..., 3] > 0) & (xs >= 10 + (ys - 13) * .19) & (xs <= 35 + (ys - 13) * .19) & (ys >= 13) & (ys <= 31)
    dark &= ~((one[..., 0] > 110) & (one[..., 1] > 95))
    for y, x in zip(*np.nonzero(dark)):
        one[y, x, :3] = glass[min(19, y - 13), min(25, max(0, int(x - 10 - (y - 13) * .19)))]
    lab, n = nd.label(one[..., 3] > 0)
    one[lab != int(np.argmax(nd.sum(one[..., 3] > 0, lab, range(1, n + 1)))) + 1] = 0
    k = turned(Image.fromarray(one.astype(np.uint8), 'RGBA'), -98, 28, 18, 40)
    return k.crop(k.getbbox())


def crt():
    one, two = monsters()
    box = Image.alpha_composite(one, two).getbbox()
    frames = []
    for kind in SCREENS:
        for step in (one, two):
            f = screened(step, kind).crop(box)
            a = np.asarray(f).astype(int)
            eye = (a[..., 0] > 200) & (a[..., 1] < 90) if kind in ('bsod', 'terminal') else (a[..., 1] > 200) & (a[..., 0] < 150) if kind == 'virus' else (a[..., 0] < 135) & (a[..., 0] > 60) & (a[..., 1] < 20)
            frames.append((f, eye))
    dead = wreck()
    cw = max(sized(f, CRT_SIZES[-1]).width for f, _ in frames) + 1
    sheet = Image.new('RGBA', (cw * 9, sum(CRT_SIZES)), (0, 0, 0, 0))
    y = 0
    for h in CRT_SIZES:
        for n, (f, eye) in enumerate(frames):
            q = sized(f, h, eye)
            sheet.paste(q, (n * cw + (cw - q.width) // 2, y + h - q.height))
        q = sized(dead, max(9, round(h * .74)))
        sheet.paste(q, (8 * cw + (cw - q.width) // 2, y + h - q.height))
        y += h
    print('cell width', cw, 'box', box)
    save(sheet, 'r729_crt_walk.png', 128)


# ---------------------------------------------------------------- CRTRON
# Standing figure from his card, the other poses from the new sheet, both at one head width (45 px).
TOWER_SCALE, POSE_SCALE = .5625, .25
TOWER_HULL = [      # his boxes on the card, in thirds of a pixel
    [(365, 24), (597, 24), (604, 242), (361, 242)], [(238, 122), (352, 106), (366, 236), (248, 250)],
    [(226, 212), (302, 248), (278, 294), (212, 262)], [(188, 260), (285, 290), (262, 388), (163, 352)],
    [(148, 358), (252, 358), (252, 430), (190, 457), (143, 440)], [(608, 106), (725, 128), (714, 250), (598, 238)],
    [(658, 250), (737, 203), (752, 266), (690, 294)], [(688, 292), (777, 260), (803, 350), (703, 390)],
    [(713, 365), (792, 356), (824, 440), (780, 457), (713, 425)], [(348, 242), (480, 242), (480, 352), (358, 359)],
    [(488, 242), (614, 242), (614, 353), (488, 359)], [(476, 240), (492, 240), (492, 360), (476, 360)],
    [(366, 348), (602, 348), (602, 394), (520, 394), (520, 422), (446, 422), (446, 394), (366, 394)],
    [(326, 382), (432, 382), (422, 482), (312, 464)], [(296, 468), (422, 468), (420, 557), (298, 557)],
    [(270, 602), (290, 556), (417, 553), (414, 614), (360, 616)], [(536, 382), (642, 382), (655, 466), (543, 482)],
    [(546, 468), (671, 468), (670, 557), (550, 557)], [(550, 554), (674, 554), (697, 600), (600, 616), (550, 612)]]


def tower():
    im = Image.open(TOWER).convert('RGB')
    a = np.asarray(im).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    hull = Image.new('L', im.size, 0)
    d = ImageDraw.Draw(hull)
    for p in TOWER_HULL:
        d.polygon([(x / 3, y / 3) for x, y in p], fill=255)
    hull = np.asarray(hull) > 0
    beige = hull & (r - b > 22) & (g - b > 10) & (r > 70) & (r - g < 75) & ~((r > 235) & (g > 200) & (b < 205))
    seed = beige | hull & (g > 40) & (g - r > 25) & (g - b > 25) | hull & (b > 110) & (b - r > 80)
    lab, n = nd.label(seed, np.ones((3, 3)))
    size = nd.sum(seed, lab, range(1, n + 1))
    seed = np.isin(lab, [i + 1 for i, v in enumerate(size) if v >= 30])
    m = nd.binary_closing(np.pad(seed, 8), nd.generate_binary_structure(2, 2), iterations=3)[8:-8, 8:-8] & hull | seed
    m = nd.binary_fill_holes(m)
    spark = (a.min(-1) > 190) | (r > 200) & (g > 110) & (b < 105) | (b > 150) & (g > 150) & (r < 150)
    for _ in range(4):                              # red light and sparks along his edges belong to that other room
        edge = m & ~nd.binary_erosion(m, nd.generate_binary_structure(2, 1))
        m &= ~(edge & ((r > 90) & (g < r * .55) | spark))
    out = a.astype(np.float32)
    # the card is painted a little duller than the sheet with the other poses
    gain = 1 + .17 * np.clip((r - 70) / 80, 0, 1) * (r - b > 12) * (r - g < 75)
    out *= gain[..., None]
    lit = (g > 120) & (g - r > 60)
    out[lit] = np.clip(out[lit] * 1.15, 0, 255)
    head = (b > 110) & (b - r > 80)
    out[head] = out[head] * (1, 1, 1.28) + (0, 26, 6)
    return Image.fromarray(np.dstack([np.clip(out, 0, 255), np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')


def crtron():
    full = tower()
    # two more frames for his stride: one leg and the opposite arm lifted, the head a pixel lower
    def piece(poly, src):
        k = Image.new('L', src.size, 0)
        ImageDraw.Draw(k).polygon(poly, fill=255)
        q = src.copy()
        q.putalpha(Image.fromarray(np.minimum(np.asarray(k), np.asarray(src.getchannel('A')))))
        return q
    legs = {'l': [(88, 128), (146, 128), (146, 208), (88, 208)], 'r': [(174, 128), (232, 128), (232, 208), (174, 208)]}
    arms = {'l': [(44, 30), (121, 30), (121, 84), (104, 100), (100, 152), (44, 152)], 'r': [(199, 30), (276, 30), (276, 152), (220, 152), (216, 100), (199, 84)]}
    head = [(119, 4), (201, 4), (201, 81), (119, 81)]
    def stride(up):
        q = Image.new('RGBA', full.size, (0, 0, 0, 0))
        down = 'r' if up == 'l' else 'l'
        rest = full.copy()
        for p in list(legs.values()) + list(arms.values()) + [head]:
            k = Image.new('L', full.size, 255)
            ImageDraw.Draw(k).polygon(p, fill=0)
            rest.putalpha(Image.fromarray(np.minimum(np.asarray(k), np.asarray(rest.getchannel('A')))))
        for part, dy in ((legs[up], -4), (legs[down], 0), (None, 0), (arms[down], -2), (arms[up], 3), (head, 2)):
            q.alpha_composite(rest if part is None else piece(part, full), (0, 0)) if dy == 0 else q.alpha_composite(
                (rest if part is None else piece(part, full)).transform(full.size, Image.AFFINE, (1, 0, 0, 0, 1, -dy)))
        return q
    base = full.getbbox()
    frames = {'idle': full, 'step_1': stride('l'), 'step_2': stride('r')}
    for name, im in frames.items():
        im = im.crop((base[0], base[1] - 3, base[2], base[3]))
        q = outline(shrink(im, scale=TOWER_SCALE), INK)
        print(name, q.size, 'feet at', round((160 - base[0]) * TOWER_SCALE) + 1)
        save(q, f'r729_crtron_{name}.png', 96)
    sheet = os.path.join(GENAI, 'r729_crtron.png')
    # an open hand for before and after a throw: the thrower with the raised fist of the charging pose
    full = np.asarray(key(sheet)[0])
    fist = full.copy()
    fist[:, :838] = fist[270:] = 0
    k = Image.new('L', (1024, 1024), 0)
    ImageDraw.Draw(k).polygon([(890, 60), (1000, 60), (1000, 200), (930, 262), (870, 268), (842, 232), (842, 197), (882, 190)], fill=255)
    c = fist.astype(int)
    fist[(np.asarray(k) == 0) | (c[..., 2] > 170) & (c[..., 2] > c[..., 0] + 20)] = 0      # without the sparks
    body = full.copy()
    body[:, 480:] = body[510:] = 0
    k = Image.new('L', (1024, 1024), 0)
    ImageDraw.Draw(k).polygon([(330, 0), (480, 0), (480, 220), (386, 262), (350, 240), (350, 108), (330, 104)], fill=255)
    body[np.asarray(k) > 0] = 0
    out = Image.fromarray(body, 'RGBA')
    out.alpha_composite(Image.fromarray(fist, 'RGBA').crop((840, 60, 1000, 270)), (840 - 492, 60))
    box = out.getbbox()
    q = outline(shrink(out.crop(box), scale=POSE_SCALE), INK)
    print('open', q.size, 'feet at', round((264 - box[0]) * POSE_SCALE) + 1)
    save(q, 'r729_crtron_open.png', 96)
    for (im, box), name, mid in zip(cells(sheet, 2, 2), ('throw', 'charge', 'hurt', 'down'), (264, 756, 240, 748)):
        q = outline(shrink(im, scale=POSE_SCALE), INK)
        print(name, q.size, 'feet at', round((mid - box[0]) * POSE_SCALE) + 1)
        save(q, f'r729_crtron_{name}.png', 96)


# ---------------------------------------------------------------- small things of the turret stage
# One sheet, 8 x 4 cells of 24 px, each picture in the middle of its cell:
#   row 0  CRTRON's thrown monitor, 8 turns of 45 degrees      row 1  hand grenade, 8 turns
#   row 2  spent brass (4 turns), beige chip (4 turns)         row 3  sparks 21, 15, 9 px, smoke 15, 11, 8 px
def biggest(im):
    a = np.asarray(im).copy()
    lab, n = nd.label(a[..., 3] > 0, np.ones((3, 3)))
    a[lab != int(np.argmax(nd.sum(a[..., 3] > 0, lab, range(1, n + 1)))) + 1] = 0
    im = Image.fromarray(a, 'RGBA')
    return im.crop(im.getbbox())


def small():
    c = 24
    sheet = Image.new('RGBA', (8 * c, 4 * c), (0, 0, 0, 0))

    def put(im, col, row):
        sheet.paste(im, (col * c + (c - im.width) // 2, row * c + (c - im.height) // 2))

    items, shots = [os.path.join(GENAI, f'r729_{n}.png') for n in ('items', 'shots')]
    full = tower()
    k = Image.new('L', full.size, 0)
    ImageDraw.Draw(k).polygon([(80, 41), (116, 36), (121, 76), (85, 80)], fill=255)
    box = full.copy()
    box.putalpha(Image.fromarray(np.minimum(np.asarray(k), np.asarray(full.getchannel('A')))))
    box = biggest(box)
    bomb = np.asarray(biggest(cells(items, 3, 3)[8][0])).astype(np.float32)
    bomb[..., :3] = np.clip(bomb[..., :3] * 1.45, 0, 255)
    bomb = Image.fromarray(bomb.astype(np.uint8), 'RGBA')
    brass = np.asarray(key(Image.open(items).crop((838, 212, 892, 230)))[0]).astype(np.float32).copy()
    lum = brass[..., :3].mean(-1)
    olive = (brass[..., 1] >= brass[..., 0] * .92)
    for i, f in enumerate((1.5, 1.12, .42)):
        brass[..., i] = np.where(olive, np.clip(lum * f, 0, 255), brass[..., i])
    brass[(lum < 40)] = 0
    rows = np.asarray(shrink(biggest(Image.fromarray(brass.astype(np.uint8), 'RGBA')), width=30))[..., :3]
    rod = np.zeros((14, 26, 4), np.uint8)           # case only: a solid rod, lit from above
    for y in range(14):
        q = rows[min(len(rows) - 1, y * len(rows) // 14), 3:12].astype(np.float32)
        rod[y, :, :3] = np.clip(q[q.sum(-1) > 90].mean(0) if (q.sum(-1) > 90).any() else (190, 130, 40), 0, 255)
    rod[..., 3] = 255
    rod[:, :5, :3] = (rod[:, :5, :3] * .72).astype(np.uint8)
    brass = Image.fromarray(rod, 'RGBA')
    chip = biggest(key(os.path.join(GENAI, 'r729_crtron.png'))[0].crop((548, 944, 602, 974)))
    a = np.asarray(chip).copy()
    a[a[..., :3].astype(int).sum(-1) < 190] = 0          # its blue-black outline
    chip = biggest(Image.fromarray(a, 'RGBA'))

    def spin(im, w, turns, row, col=0, of=360):
        s = w / im.width
        r = int(np.ceil(np.hypot(im.width, im.height) / 2)) + 1
        for n in range(turns):
            t = turned(im, n * of / turns, im.width / 2, im.height / 2, r, 2)
            q = outline(shrink(t.crop(t.getbbox()), scale=s), INK)
            put(q, col + n, row)

    spin(box, 17, 8, 0)
    spin(bomb, 9, 8, 1)
    spin(brass, 5, 4, 2, 0, 180)
    spin(chip, 6, 4, 2, 4)
    star = biggest(cells(shots, 4, 4)[14][0])
    puff = np.asarray(biggest(cells(shots, 4, 4)[15][0])).copy()
    puff[puff[..., :3].mean(-1) < 70] = 0
    puff = biggest(Image.fromarray(puff, 'RGBA'))
    for n, h in enumerate((21, 15, 9)):
        put(shrink(star, height=h, cut=.34), n, 3)
    for n, h in enumerate((15, 11, 8)):
        put(shrink(puff, height=h), 3 + n, 3)
    save(sheet, 'r729_turret_bits.png', 128)

    # the crosshair at the size it is shown: the painted corners moved together, on a dark edge
    im = old('turret_crosshair.png')
    q = Image.new('RGBA', (22, 22), (0, 0, 0, 0))
    for x in (0, 1):
        for y in (0, 1):
            q.paste(im.crop((5 + x * 15, 4 + y * 16, 12 + x * 15, 10 + y * 16)), (x * 15, y * 16))
    q.paste(im.crop((15, 15, 17, 16)), (10, 10))
    q.paste(im.crop((15, 15, 17, 16)), (10, 11))
    save(outline(q, INK), 'r729_crosshair.png')


# ---------------------------------------------------------------- the brawlers' enemies
def mended(im):
    """Cut from black, these lost every dark pixel inside them and their outline: fill, make solid, add the rim."""
    a = np.asarray(im).copy()
    v = a[..., 3] > 100
    lab, n = nd.label(v, np.ones((3, 3)))
    size = nd.sum(v, lab, range(1, n + 1))
    v = np.isin(lab, [i + 1 for i, s in enumerate(size) if s > 12])     # stray specks go
    near = nd.binary_closing(np.pad(v, 3), np.ones((3, 3)))[3:-3, 3:-3]
    fill = (nd.binary_fill_holes(v) | near) & ~v
    a[~(v | fill)] = 0
    a[fill] = (14, 13, 18, 255)
    a[v, 3] = 255
    return outline(Image.fromarray(a, 'RGBA'), (8, 7, 11))


def foes():
    for base in ('scavenger', 'brawler', 'boss_mecha_gates'):
        for n in (1, 2, 3):
            im = old(f'{base}_{n}.png')
            if base == 'scavenger':         # his camouflage is as dark as the streets he walks on
                a = np.asarray(im).astype(np.float32).copy()
                a[..., :3] = np.clip((a[..., :3] / 255) ** .85 * 255 * 1.12, 0, 255)
                im = Image.fromarray(a.astype(np.uint8), 'RGBA')
            im = mended(im)
            save(im, f'r729_{base.removeprefix("boss_")}_{n}.png', 96)
    # The drone: a third smaller, so it is not wider than two men, and the second picture is the same body with
    # the four rotor discs turned edge-on. The old one was another drawing, a fifth narrower.
    one = old('drone_1.png')
    a = np.asarray(one).copy()
    two = a.copy()
    for x0, x1, y0, y1, mid in ((5, 39, 0, 6, 21), (54, 87, 0, 6, 70), (0, 17, 9, 15, 10), (77, 91, 9, 15, 82)):
        disc = a[y0:y1, x0:x1].copy()
        two[y0:y1, x0:x1] = 0
        half = max(2, int((x1 - x0) * .29))
        q = np.asarray(Image.fromarray(disc, 'RGBA').resize((2 * half, y1 - y0), Image.NEAREST))
        keep = a[y0:y1, x0:x1].copy()
        two[y0:y1, mid - half:mid + half] = np.where(q[..., 3:] > 0, q, two[y0:y1, mid - half:mid + half])
    for n, im in ((1, one), (2, Image.fromarray(two, 'RGBA'))):
        q = np.asarray(mended(im)).copy()
        q = q[1:-1, 1:-1]
        r = outline(shrink(Image.fromarray(q, 'RGBA'), scale=.7), (8, 7, 11))
        save(r, f'r729_drone_{n}.png', 64)


def downs():
    """Falling and lying pictures from the new sheet, each at the scale of the standing figure."""
    sheet = os.path.join(GENAI, 'r729_brawler_down.png')
    names = ('scavenger_fall', 'scavenger_down', 'brawler_fall', 'brawler_down', 'drone_down', 'scrap')
    scale = (.122, .122, .142, .142, .148, .15)
    for (im, box), name, k in zip(cells(sheet, 2, 3), names, scale):
        a = np.asarray(im).copy()
        lab, n = nd.label(a[..., 3] > 0, np.ones((3, 3)))
        size = nd.sum(a[..., 3] > 0, lab, range(1, n + 1))
        a[np.isin(lab, [i + 1 for i, s in enumerate(size) if s < 40])] = 0
        im = Image.fromarray(a, 'RGBA')
        save(outline(shrink(im.crop(im.getbbox()), scale=k), (8, 7, 11)), f'r729_{name}.png', 64)


def chopper():
    """The helicopter at the one size it is shown at, without the paper between skids and blades, two rotor positions."""
    a = np.asarray(old('helicopter.png')).copy()
    a[..., 3] = np.where(a[..., 3] > 110, 255, 0)
    white = (a[..., :3].min(-1) > 222) & (a[..., 3] > 0)
    lab, n = nd.label(white)
    size = nd.sum(white, lab, range(1, n + 1))
    a[np.isin(lab, [i + 1 for i, s in enumerate(size) if s > 5 and not 14 <= s <= 40]) & (np.arange(128)[:, None] < 36)] = 0
    a[np.isin(lab, [i + 1 for i, s in enumerate(size) if s > 40])] = 0
    two = a.copy()                                  # blades turned: seen shorter
    for x0, x1, hub in ((42, 130, 130), (147, 240, 147)):
        blade = a[2:31, x0:x1].copy()
        if x1 > 200:
            blade[:, :0] = 0
        w = int((x1 - x0) * .46)
        two[2:31, x0:x1] = 0
        q = np.asarray(Image.fromarray(blade, 'RGBA').resize((w, 29), Image.NEAREST))
        at = hub - w if x0 < 100 else hub
        two[2:31, at:at + w] = np.where(q[..., 3:] > 0, q, two[2:31, at:at + w])
    for n, im in ((1, a), (2, two)):
        save(outline(shrink(Image.fromarray(im, 'RGBA'), scale=.675, cut=.42), (8, 7, 11)), f'r729_chopper_{n}.png', 64)


def suit(name, head, tall, drop=0, clean=False, leg=None):
    """A boss from his large original, his head `head` px high in it, reduced to `tall` px for a 240 px head.
    `leg` (x, y, dx, dy) lifts the leg right of x and below y: the other half of his walk."""
    im = Image.open(os.path.join(GENAI, name)).convert('RGBA')
    a = np.asarray(im).copy()
    a[a[..., 3] < 128] = 0
    lab, n = nd.label(a[..., 3] > 0, np.ones((3, 3)))
    size = nd.sum(a[..., 3] > 0, lab, range(1, n + 1))
    a[np.isin(lab, [i + 1 for i, s in enumerate(size) if s < 900])] = 0     # generator crumbs
    if clean:       # a few drops of blood on suit and face: take the colour next to them
        r, g, b = [a[..., i].astype(int) for i in range(3)]
        ys, xs = np.mgrid[0:a.shape[0], 0:a.shape[1]]
        tie = (xs > 285) & (xs < 385) & (ys > 210) & (ys < 480)
        eyes = (ys > 90) & (ys < 150)
        red = (a[..., 3] > 0) & (r > 80) & (g < r * .42) & (b < r * .55) & ~tie & ~eyes
        red = nd.binary_dilation(red, iterations=2) & ~tie & ~eyes & (a[..., 3] > 0)
        idx = nd.distance_transform_edt(red, return_distances=False, return_indices=True)
        a[red] = a[idx[0][red], idx[1][red]]
    if drop:
        a[:, drop:] = 0
    box = Image.fromarray(a, 'RGBA').getbbox()
    if leg:
        x, y, dx, dy = leg
        part = a.copy()
        part[:y] = part[:, :x] = 0
        a[y + 1:, x:] = 0
        up = np.zeros_like(part)
        up[:part.shape[0] + dy, :part.shape[1] + dx] = part[-dy:, -dx:]
        a = np.where(a[..., 3:] > 0, a, up)
    im = Image.fromarray(a, 'RGBA').crop(box)
    return outline(shrink(im, scale=tall / head), (8, 7, 11))


def bosses():
    # Ballmer: 72 px, one head size in all pictures. The picture with the pool of blood is not used.
    save(suit('boss_ballmer_idle.png', 240, 19.4), 'r729_ballmer.png', 96)
    save(suit('boss_ballmer_idle.png', 240, 19.4, leg=(415, 590, -14, -40)), 'r729_ballmer_step.png', 96)
    save(suit('boss_ballmer_fire.png', 196, 19.4), 'r729_ballmer_fire.png', 96)
    save(suit('boss_ballmer_hurt.png', 240, 19.4, drop=478, clean=True), 'r729_ballmer_hurt.png', 96)
    # The pilot of Mecha-Gates, 66 px
    for pose, head in (('idle', 310), ('fire', 320), ('hurt', 318), ('death', 290)):
        save(suit(f'boss_founder_{pose}.png', head, 23.5), f'r729_pilot{"" if pose == "idle" else "_" + pose}.png', 96)
    save(suit('boss_founder_idle.png', 310, 23.5, leg=(182, 560, -8, -42)), 'r729_pilot_step.png', 96)


# ---------------------------------------------------------------- street and small things of the brawlers
def street():
    """What stands at the very front of the burning street, to be laid over the fighters: same size, same place."""
    from PIL import ImageFilter
    k = Image.new('L', (512, 341), 0)
    d = ImageDraw.Draw(k)
    d.polygon([(2, 341), (2, 318), (5, 307), (22, 303), (31, 295), (41, 284), (50, 279), (62, 275), (80, 272), (99, 272), (102, 268), (108, 268),
               (110, 273), (114, 273), (116, 269), (120, 270), (122, 274), (138, 278), (147, 280), (153, 285), (161, 296), (170, 304), (180, 305),
               (183, 299), (188, 290), (191, 291), (194, 299), (199, 301), (202, 309), (213, 313), (221, 319), (224, 326), (224, 341)], fill=255)
    m = np.asarray(k) > 0
    for name, out in (('bg_apocalypse_street', 'r729_street_front'), ('bg_apocalypse_street_dark', 'r729_street_front_dark')):
        a = np.asarray(Image.open(os.path.join(ROOT, f'sourceart/sprites/{name}.png')).convert('RGB'))
        im = Image.fromarray(np.dstack([a, np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')
        q = shrink(im, height=224)
        print(q.size, q.getbbox())
        save(q.crop((0, 170, 152, 224)), f'{out}.png', 200)


# One sheet, 8 x 3 cells of 24 px:
#   row 0  hit stars 21, 15, 9 px, enemy shot, 4 turns of Gates' disc
#   row 1  thrown rubble, 8 turns        row 2  the machine gun (two cells wide)
def brawl():
    c = 24
    sheet = Image.new('RGBA', (8 * c, 3 * c), (0, 0, 0, 0))

    def put(im, col, row, wide=1):
        sheet.paste(im, (col * c + (c * wide - im.width) // 2, row * c + (c - im.height) // 2))

    shots = cells(os.path.join(GENAI, 'r729_shots.png'), 4, 4)
    star, orb = biggest(shots[14][0]), biggest(shots[9][0])
    for n, h in enumerate((21, 15, 9)):
        put(shrink(star, height=h, cut=.34), n, 0)
    put(outline(shrink(orb, height=6), (40, 4, 8)), 3, 0)
    disc = Image.open(os.path.join(GENAI, 'boss_founder_hurt.png')).convert('RGBA').crop((520, 670, 684, 796))
    disc = biggest(disc)
    for n in range(4):
        r = int(np.ceil(np.hypot(*disc.size) / 2)) + 1
        t = turned(disc, n * 45, disc.width / 2, disc.height / 2, r, 2)
        put(outline(shrink(t.crop(t.getbbox()), scale=13 / disc.width), INK), 4 + n, 0)
    # a boulder from the crater painting itself
    rock = Image.open(os.path.join(ROOT, 'sourceart/bg/bg_apocalypse_crater.png')).convert('RGB')
    k = Image.new('L', rock.size, 0)
    ImageDraw.Draw(k).polygon([(22, 325), (37, 316), (55, 320), (66, 335), (67, 350), (60, 359), (40, 356), (22, 350), (20, 337)], fill=255)
    a = np.clip(np.asarray(rock).astype(np.float32) * 2.1 + 8, 0, 255)
    rock = Image.fromarray(np.dstack([a, np.asarray(k)]).astype(np.uint8), 'RGBA').crop((20, 316, 68, 360))
    for n in range(8):
        t = turned(rock, n * 45, 24, 22, 34, 2)
        put(outline(shrink(t.crop(t.getbbox()), scale=13 / 48), INK), n, 1)
    # the machine gun, painted near-black on black
    im = Image.open(os.path.join(ROOT, '_staging/r155/weapon_mg_raw.png')).convert('RGB')
    a = np.asarray(im).astype(np.float32)
    m = nd.binary_closing(np.pad(a.max(-1) > 18, 12), np.ones((3, 3)), iterations=6)[12:-12, 12:-12]
    m = nd.binary_opening(nd.binary_fill_holes(m), np.ones((3, 3)), iterations=3)
    lab, n = nd.label(m)
    m = lab == int(np.argmax(nd.sum(m, lab, range(1, n + 1)))) + 1
    a = np.clip((a - 12) * 2.7 + 30, 0, 250)
    gun = Image.fromarray(np.dstack([a, np.where(m, 255, 0)]).astype(np.uint8), 'RGBA')
    gun = gun.crop(gun.getbbox())
    put(outline(shrink(gun, width=30), INK), 0, 2, 2)
    save(sheet, 'r729_brawl_bits.png', 128)


STEPS = {'foes': foes, 'chopper': chopper, 'downs': downs, 'bosses': bosses, 'street': street, 'brawl': brawl, 'room': room, 'nest': nest, 'gun': gun, 'crt': crt, 'crtron': crtron, 'small': small}

if __name__ == '__main__':
    for step in sys.argv[1:] or list(STEPS):
        STEPS[step]()
