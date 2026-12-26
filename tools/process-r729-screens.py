#!/usr/bin/env python3
"""R729: the pictures of the screens outside the action, cut from their full-size paintings.

  python -I tools/process-r729-screens.py [logo] [scenes] [cards] [reply] [relics] [bonzi] [horizon] [preview] [icon]

Run from the repository root; without a name it makes all of them. Needs numpy,
pillow and scipy. Masters go to sourceart/ (then: npm run art:encode), small
sprites straight to assets/. Every file is written fresh from its pixels, so
nothing the paintings carry with them gets into the repository.
"""
import io, os, subprocess, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__))))
import numpy as np
from PIL import Image
import r729_cut as cut

GENAI = '_reference/genai/'
SCENES = 'sourceart/scenes/'


# Masters that are repaired here are always taken as they were in R728, so that
# running this again does not repair a repair.
R728 = '3c46152'


def r728(path):
    return Image.open(io.BytesIO(subprocess.check_output(['git', 'show', f'{R728}:{path}']))).convert('RGB')


def save(im, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    Image.fromarray(np.asarray(im)).save(path, optimize=True)
    print(f'{path}  {im.width}x{im.height}  {os.path.getsize(path) / 1024:.1f} KB')


def logo():
    """The painted name of the game, for the title and small for the main menu. The
    painted outline and the black in the stencil gaps of FIRST BLOOD are taken out
    first and one clean line put round the result: mixed with black, the gold rim
    goes olive."""
    full, _, _ = cut.key(GENAI + 'r729_logo.png')
    a = np.asarray(cut.peel(full.crop(full.getbbox()), depth=12, dark=60)).copy()
    ink = (a[..., :3] * np.array([.299, .587, .114])).sum(-1) < 46
    ink[:int(a.shape[0] * .62)] = False              # the second line only
    a[ink] = 0
    bare = Image.fromarray(a, 'RGBA')
    save(cut.outline(cut.shrink(bare, width=178)), SCENES + 'title_logo.png')
    save(cut.outline(cut.shrink(bare, width=110, cut=0.55)), SCENES + 'title_logo_small.png')


def scenes():
    """Bonzi's team-up scene: the night sky stopped at a straight line behind the two.
    Let it sink into the dark of the ground instead. Only sky pixels are touched:
    blue with as much red as green, which the purple fur and the outlines are not."""
    a = np.asarray(r728(SCENES + 'scene_bonzi_teamup.png')).astype(np.float32)
    top, line = 160, 239
    part = a[top:line, :905]                         # up to his gun; the city has a ragged edge
    r, g, b = part[..., 0], part[..., 1], part[..., 2]
    sky = (np.abs(r - g) < 18) & (b > 38) & (b < 170) & (b > np.maximum(r, g) + 24)
    t = np.linspace(0, 1, line - top)[:, None]
    t = (t * t * (3 - 2 * t)) * sky
    a[top:line, :905] = part * (1 - t[..., None]) + np.array([2, 3, 33]) * t[..., None]
    save(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)), SCENES + 'scene_bonzi_teamup.png')


def headgear():
    """Bandana, brows and eyes of the Clippy in the title painting, full size, cut out."""
    from scipy import ndimage as nd
    x0, y0, x1, y1 = 490, 405, 850, 552
    c = np.asarray(Image.open(GENAI + 'scene-title.png').convert('RGB').crop((x0, y0, x1, y1))).astype(int)
    yy, xx = np.mgrid[y0:y1, x0:x1]
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    red = (r - np.maximum(g, b) > 24) & (r > 1.9 * g) & ~((yy > 508) & (xx < 518))
    red = nd.minimum_filter(nd.maximum_filter(red, 5), 3)          # close the folds, keep the dark edge
    lab, n = nd.label(red, np.ones((3, 3)))
    red = lab == 1 + int(np.argmax(nd.sum(red, lab, range(1, n + 1))))
    from PIL import ImageDraw
    m = Image.fromarray((red * 255).astype(np.uint8)); d = ImageDraw.Draw(m)
    at = lambda *p: [(x - x0, y - y0) for x, y in p]
    d.ellipse(at((703, 462), (761, 521)), fill=255); d.ellipse(at((782, 468), (838, 528)), fill=255)
    d.polygon(at((699, 452), (714, 447), (748, 463), (768, 473), (766, 485), (752, 484), (722, 467), (702, 460)), fill=255)
    d.polygon(at((780, 478), (806, 466), (836, 461), (844, 468), (840, 476), (806, 484), (784, 489)), fill=255)
    out = Image.fromarray(c.astype(np.uint8)).convert('RGBA'); out.putalpha(m)
    return out


# Where the wire loop of the old Clippy is on each card (left, top, width), the
# light there, and the red glow to put out (boxes).
OLD_CLIPPY = {
    'card_stage2_breakroom': (135, 145, 32, (.86, .80, .62), [(161, 185, 179, 200)]),
    'card_stage3_serverroom': (247, 185, 26, (.72, .80, .95), [(250, 217, 267, 230)]),
    'card_stage4_boardroom': (115, 158, 38, (.95, .74, .66), [(131, 198, 158, 215)]),
    'card_stage5_keynote': (163, 201, 31, (.86, .86, 1.0), [(181, 226, 203, 243)]),
    'card_stage7_bossrush': (249, 186, 19, (.88, .92, 1.05), [(245, 196, 272, 208)]),
    'card_stage8_cloud': (144, 115, 28, (.90, .88, 1.0), [(138, 136, 147, 151), (158, 139, 164, 152)]),
}


def green(im):
    """The blue cloud card in the colours of its stage. Greys and whites stay."""
    a = np.asarray(im).astype(np.float32)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    top = np.maximum(a.max(-1), 1)
    w = np.clip(((top - a.min(-1)) / top - .15) / .42, 0, 1)[..., None]
    to = np.dstack([.28 * r, .80 * b + .17 * g, .27 * b + .5 * g])
    return Image.fromarray(np.clip(a * (1 - w) + to * w, 0, 255).astype(np.uint8))


def cards():
    """Stage cards on which Clippy had no bandana and glowing red eyes, like his rival
    CLIPPY 2.0. He gets both from the title painting, tinted to the scene."""
    kit = headgear()
    for name, (left, top, width, light, glow) in OLD_CLIPPY.items():
        im = r728(f'{SCENES}{name}.png')
        if name == 'card_stage8_cloud':
            im = green(im)
        a = np.asarray(im).astype(np.float32); was = a.copy()
        for x0, y0, x1, y1 in glow:                   # carry the wire on from above the glow to below it
            for x in range(x0, x1):
                f = (np.arange(y0, y1) - y0 + 1)[:, None] / (y1 - y0 + 1)
                soft = min(1, min(x - x0, x1 - 1 - x) / 2 + .34)
                a[y0:y1, x] = was[y0:y1, x] * (1 - soft) + (was[y0 - 1, x] * (1 - f) + was[y1, x] * f) * soft
        if name == 'card_stage3_serverroom':          # his black hood: carry the inner wire on up to the eyes
            for y in range(209, 235):
                a[y, 249:269] = was[236 + (y - 209) % 9, 249:269]
        out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).convert('RGBA')
        s = width / 126
        k = np.asarray(kit.resize((round(kit.width * s), round(kit.height * s)), Image.LANCZOS)).astype(np.float32)
        k[..., :3] *= np.array(light)
        k[..., 3] = np.where(k[..., 3] < 70, 0, k[..., 3] * 1.25)
        out.alpha_composite(Image.fromarray(np.clip(k, 0, 255).astype(np.uint8), 'RGBA'), (round(left - 208 * s), round(top + 40 * s)))
        save(out.convert('RGB'), f'{SCENES}{name}.png')


def off_black(path, dark=(), paper=6, window=900, trim=True):
    """Cut a figure off its black paper. Boots and gun metal are nearly as dark, but not
    quite: the paper is 0 or 1. The openings of the wire are opened as well, pupils
    are not (black in white), nor is anything inside the boxes of `dark`."""
    from scipy import ndimage as nd
    a = np.asarray(Image.open(path).convert('RGB')).astype(int)
    lum = (a * [.299, .587, .114]).sum(-1)
    ink = nd.binary_closing(np.pad(a.max(-1) >= paper, 9), iterations=3)[9:-9, 9:-9]
    lab, _ = nd.label(~ink)
    solid = np.ones(lum.shape, bool)
    for i, (y, x) in enumerate(nd.find_objects(lab)):
        near = (slice(max(0, y.start - 9), y.stop + 9), slice(max(0, x.start - 9), x.stop + 9))
        hole = lab[near] == i + 1
        ring = nd.binary_dilation(hole, iterations=8) & ~nd.binary_dilation(hole, iterations=2)
        inside = any(x.start >= b[0] and y.start >= b[1] and x.stop <= b[2] and y.stop <= b[3] for b in dark)
        if hole.sum() >= window and not inside and (lum[near][ring] > 190).mean() < .4:
            solid[near] &= ~hole
    lab, n = nd.label(solid)
    size = nd.sum(solid, lab, range(1, n + 1))
    solid = np.isin(lab, [i + 1 for i, s in enumerate(size) if s > 150])       # no specks
    im = Image.fromarray(np.dstack([a, solid * 255]).astype(np.uint8), 'RGBA')
    return im.crop(im.getbbox()) if trim else im


def no_pinholes(im, most=3):
    from scipy import ndimage as nd
    a = np.asarray(im).copy()
    lab, _ = nd.label(a[..., 3] == 0)
    for i, box in enumerate(nd.find_objects(lab)):
        hole = lab[box] == i + 1
        if hole.sum() <= most:
            a[box][hole] = (10, 10, 16, 255)
    return Image.fromarray(a, 'RGBA')


def empty_handed():
    """The Clippy who holds a purple gun in the r199 paintings, without it: his body, the
    hand at the trigger and the fingers under the barrel, each a layer of the whole sheet."""
    from PIL import ImageDraw
    from scipy import ndimage as nd
    a = np.asarray(off_black('_staging/r199/clippy_thunder_raw.png', trim=False)).astype(np.float32)
    H, W = a.shape[:2]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    top, low = a[..., :3].max(-1), a[..., :3].min(-1)
    # Wire and gloves are bluish grey or white; the gun is purple, copper, brown and yellow.
    steel = ((b - r >= 3) & (r - g < 14) & (b - g < 52) & (top > 18)) | ((low > 175) & (top - low < 30))

    def inside(*p):
        m = Image.new('L', (W, H)); ImageDraw.Draw(m).polygon(p, fill=255)
        return np.asarray(m) > 0
    fist = inside((196, 806), (232, 798), (252, 798), (264, 810), (332, 812), (346, 824), (344, 842), (312, 848), (308, 866),
                  (302, 882), (290, 894), (258, 896), (228, 888), (208, 866), (196, 848))
    fingers = inside((468, 836), (500, 832), (600, 832), (604, 884), (560, 886), (530, 898), (476, 884))
    loop = inside((374, 844), (376, 838), (410, 838), (408, 872), (392, 908), (366, 942), (342, 970), (300, 994), (222, 966),
                  (186, 900), (214, 896), (240, 926), (300, 958), (330, 930), (362, 896), (374, 862))
    legs = inside((0, 940), (1023, 940), (1023, 1535), (0, 1535)) | inside((360, 895), (400, 900), (430, 945), (360, 945))
    above = inside((0, 0), (1023, 0), (1023, 560), (420, 560), (400, 690), (0, 722)) | inside((0, 0), (195, 0), (195, 1535), (0, 1535))
    boots = inside((0, 1000), (600, 1000), (600, 1535), (0, 1535))
    his = (((fist | fingers | loop | legs) & steel) | above | boots) & (a[..., 3] > 0)
    his[520:, 601:] = False

    def layer(mask):
        lab, n = nd.label(mask, np.ones((3, 3)))
        size = nd.sum(mask, lab, range(1, n + 1))
        out = a.copy(); out[~np.isin(lab, [i + 1 for i, s in enumerate(size) if s >= 260])] = 0      # no specks
        return out
    body, hand, tips = layer(his & ~fingers), layer(his & fist), layer(his & fingers)
    # Two wires went on behind the old gun: his back straight down, the loop on up at a slant.
    for y in range(712, 808):
        on = (body[704 + (y - 712) % 8, 196:217, 3] > 0) & (body[y, 196:217, 3] == 0)
        body[y, 196:217][on] = body[704 + (y - 712) % 8, 196:217][on]
    for y in range(849, 745, -1):
        k = -(-(850 - y) // 30); x = np.arange(362 - 13 * (k - 1), 404)
        x = x[body[y + 30 * k, x, 3] > 0]
        body[y, x + round(13.5 * k)] = body[y + 30 * k, x]
    return body, hand, tips


def armed(gun, scale, grip, up):
    """He holds the gun he carries in the game: the r155 painting in the colours of the
    small one (process-r729-hero.py), its grip in his fist, his fingers raised by `up`."""
    import importlib.util
    from scipy import ndimage as nd
    spec = importlib.util.spec_from_file_location('hero', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'process-r729-hero.py'))
    hero = importlib.util.module_from_spec(spec); spec.loader.exec_module(hero)
    f, on = hero.painted_gun(gun)
    if gun == 'homing':
        on = nd.binary_erosion(on, iterations=22)                            # a thin line is painted all round it
    y, x = np.where(on)
    y0, x0 = y.min(), x.min()
    piece = Image.fromarray(np.dstack([np.clip(f, 0, 255), on * 255]).astype(np.uint8), 'RGBA').crop((x0, y0, x.max() + 1, y.max() + 1))
    piece = cut.shrink(piece, scale)
    body, hand, tips = empty_handed()
    out = Image.new('RGBA', (body.shape[1] + 200, body.shape[0]))
    sheet = lambda l: Image.fromarray(np.clip(l, 0, 255).astype(np.uint8), 'RGBA')
    out.alpha_composite(sheet(body))
    out.alpha_composite(piece, (round(272 - (grip[0] - x0) * scale), round(846 - (grip[1] - y0) * scale)))
    out.alpha_composite(sheet(tips), (0, 0), (0, up))
    out.alpha_composite(sheet(hand))
    return out.crop(out.getbbox())


def reply():
    """Clippy on his reply card before every boss, with the gun he carries: the full-size
    r199 paintings, all brought to the same height. Three of them show other guns than the
    game has; there he gets the right one into his hands."""
    dark = {'shotgun': [(860, 610, 1000, 770)]}      # muzzles
    own = {'SPREAD': ('spread', .73, (190, 640), 66), 'THUNDER': ('thunder', .73, (152, 662), 74), 'HOMING': ('homing', .70, (172, 705), 76)}
    for weapon, painting in {'MG': 'jump', 'SHOTGUN': 'shotgun', 'SPREAD': None, 'LASER': 'laser', 'FLAME': 'flame',
                             'HOMING': None, 'THUNDER': None, 'CHAINSAW': 'chainsaw'}.items():
        im = armed(*own[weapon]) if weapon in own else off_black(f'_staging/r199/clippy_{painting}_raw.png', dark.get(painting, ()))
        save(no_pinholes(cut.outline(cut.shrink(im, height=132, cut=.42))), f'{SCENES}clippy_card_{weapon.lower()}.png')


def bonzi():
    """His boss painting: the lower quarter was plain black and showed as a stripe on every
    card. It becomes the polished floor he stands on, a dim reflection of the painting.
    His portrait: the white parts had been taken for background, so there was one eye
    and no teeth. They are filled in under the outline, which had survived."""
    from PIL import ImageDraw, ImageFilter
    a = np.asarray(r728('assets/sprites/bonzi_boss_plate.png')).astype(np.float32)
    edge, h = 104, a.shape[0]
    up = Image.fromarray(a[edge - (h - edge):edge][::-1].astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8))
    up = np.asarray(up).astype(np.float32)
    for k in range(h - edge):
        ripple = int(round(np.sin(k * 1.9) * .9))
        a[edge + k] = np.roll(up[k], ripple, axis=0) * (.56 * (1 - k / (h - edge)) ** 1.1 + .03)
    a[edge] *= .45                                       # where wall and floor meet
    save(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)), 'assets/sprites/bonzi_boss_plate.png')

    raw = subprocess.check_output(['git', 'show', f'{R728}:assets/sprites/bonzi_portrait.png'])
    im = Image.open(io.BytesIO(raw)).convert('RGBA')
    under = Image.new('RGBA', im.size, (0, 0, 0, 0)); d = ImageDraw.Draw(under)
    d.polygon([(31, 46), (35, 42), (45, 41), (52, 44), (61, 44), (64, 38), (82, 38), (85, 43), (88, 49), (89, 59),
               (84, 62), (67, 62), (55, 59), (49, 55), (41, 57), (33, 55)], fill=(193, 145, 229, 255))          # muzzle
    d.polygon([(43, 57), (49, 57), (56, 60), (67, 62), (85, 62), (88, 66), (86, 74), (80, 79), (60, 79), (52, 75),
               (47, 68)], fill=(246, 240, 250, 255))                                                            # teeth
    d.ellipse((68, 19, 81, 39), fill=(255, 255, 255, 255))                                                      # second eye
    d.ellipse((72, 27, 78, 37), fill=(12, 8, 16, 255)); d.rectangle((73, 29, 74, 31), fill=(255, 255, 255, 255))
    under.alpha_composite(im)
    a = np.asarray(under).copy()                                                                                # specks of the nose
    speck = (a[..., :3].astype(int).sum(-1) < 470) & (a[..., 3] > 0)
    speck[:40] = speck[50:] = False; speck[:, :59] = speck[:, 82:] = False; speck[40:42, 59:62] = False
    a[speck] = (193, 145, 229, 255)
    under = Image.fromarray(a, 'RGBA'); d = ImageDraw.Draw(under)
    for x in (62, 71):
        d.ellipse((x, 40, x + 9, 46), fill=(172, 120, 214, 255)); d.line((x + 2, 40, x + 6, 40), fill=(214, 178, 242, 255))
        d.rectangle((x + 2, 43, x + 6, 44), fill=(74, 28, 112, 255)); d.line((x + 3, 42, x + 5, 42), fill=(74, 28, 112, 255))
    save(under, 'assets/sprites/bonzi_portrait.png')


def relics():
    """One picture for each relic of the choice between stages."""
    names = ['glass_edge', 'hair_trigger', 'adrenaline', 'juggernaut', 'berserker', 'featherfoot']
    for name, (im, _) in zip(names, cut.cells(GENAI + 'r729_relics.png', 3, 2)):
        small = cut.shrink(im, scale=34 / max(im.size))
        if name == 'hair_trigger':                       # black steel on a black card
            a = np.asarray(small).astype(np.float32).copy()
            a[..., :3] = np.clip(a[..., :3] * 1.35 + 10 * (a[..., :3] > 24), 0, 255)
            small = Image.fromarray(a.astype(np.uint8), 'RGBA')
        save(small, f'{SCENES}relic_{name}.png')


def horizon():
    """The helicopter card of the Mecha arc: a human soldier crouched on the rubble. He is
    painted out against the flat smoke behind him and Clippy stands there instead, as
    dark as the soldier was, with the red bandana."""
    from PIL import ImageDraw
    im = r728(SCENES + 'card_chopper_horizon.png')
    smoke, glow = im.getpixel((66, 224)), im.getpixel((100, 268))
    body = Image.new('L', im.size, 0)
    ImageDraw.Draw(body).polygon([(47, 236), (60, 230), (80, 230), (82, 250), (99, 249), (99, 262), (88, 266), (86, 281), (74, 283),
                                  (66, 290), (52, 289), (52, 262), (46, 250)], fill=255)
    sky = Image.new('RGB', im.size, smoke)               # grey smoke above this line, lit smoke below
    ImageDraw.Draw(sky).polygon([(40, 253), (48, 248), (55, 244), (61, 238), (69, 234), (79, 233), (100, 250), (100, 300), (40, 300)], fill=glow)
    im.paste(sky, (0, 0), body)

    big = np.asarray(off_black('_staging/r199/clippy_shotgun_raw.png', [(860, 610, 1000, 770)]))
    small = np.asarray(cut.shrink(Image.fromarray(big, 'RGBA'), height=64, cut=.4)).astype(np.float32).copy()
    r, g, b = small[..., 0], small[..., 1], small[..., 2]
    lum = small[..., :3].max(-1)
    red = (r > 90) & (r > 2.2 * g)
    dark = np.dstack([12 + lum * .13, 4 + lum * .06, 6 + lum * .06])
    small[..., :3] = np.where(red[..., None], np.dstack([r * .85 + 20, g * .7, b * .7]), dark)
    eye = (lum > 225) & (np.arange(small.shape[0])[:, None] < 24) & (np.arange(small.shape[0])[:, None] > 13) & (r - b < 40)
    small[eye] = (138, 94, 82, 255)
    out = im.convert('RGBA')
    out.alpha_composite(Image.fromarray(np.clip(small, 0, 255).astype(np.uint8), 'RGBA'), (48, 228))
    save(out.convert('RGB'), SCENES + 'card_chopper_horizon.png')


def preview():
    """The picture that links to the game show: the painted logo instead of the lettering.
    The card is the title painting at 110%, darkened towards the left with #0a0612. That
    is measured column by column and put back where the lettering was."""
    from scipy import ndimage as nd
    raw = subprocess.check_output(['git', 'show', f'{R728}:assets/social/og-card.jpg'])
    card = np.asarray(Image.open(io.BytesIO(raw)).convert('RGB')).astype(np.float32).copy()
    t = Image.open(GENAI + 'scene-title.png').convert('RGB')
    t = np.asarray(t.resize((round(t.width * 1.1), round(t.height * 1.1)), Image.LANCZOS).crop((0, 354, 1200, 984))).astype(np.float32)
    ink = np.array([10, 6, 18], np.float32)
    free = np.r_[0:90, 306:338, 422:476, 516:630]         # rows without words
    a, b = card[free] - ink, t[free] - ink
    left = nd.gaussian_filter1d((a * b).sum((0, 2)) / (b * b).sum((0, 2)), 14)      # how much painting is left
    x0, y0, x1, y1 = 40, 92, 546, 306
    clean = ink + (t - ink) * left[None, :, None]
    m = np.zeros(card.shape[:2], np.float32); m[y0:y1, x0:x1] = 1
    m = np.clip(nd.gaussian_filter(m, 4) * 2 - .5, 0, 1)[..., None]
    out = Image.fromarray(np.clip(card * (1 - m) + clean * m, 0, 255).astype(np.uint8)).convert('RGBA')
    logo, _, _ = cut.key(GENAI + 'r729_logo.png')
    logo = logo.crop(logo.getbbox())
    a = np.asarray(logo).astype(np.float32); al = a[..., 3:] / 255
    w, h = 492, round(492 * logo.height / logo.width)
    small = [np.asarray(Image.fromarray(c).resize((w, h), Image.LANCZOS)) for c in (*np.moveaxis(a[..., :3] * al, -1, 0), al[..., 0])]
    al = np.clip(small[3], 0, 1)
    rgb = np.dstack(small[:3]) / np.maximum(al, .02)[..., None]
    out.alpha_composite(Image.fromarray(np.dstack([np.clip(rgb, 0, 255), al * 255]).astype(np.uint8), 'RGBA'), (44, 78))
    out.convert('RGB').save('assets/social/og-card.jpg', quality=88, optimize=True, progressive=True)
    print('assets/social/og-card.jpg', out.size, f"{os.path.getsize('assets/social/og-card.jpg') / 1024:.1f} KB")


def icon():
    """The browser tab: his head out of the painted app icon."""
    from PIL import ImageFilter
    head = Image.open('assets/social/icon-512.png').convert('RGB').crop((120, 30, 380, 290))
    save(head.resize((32, 32), Image.LANCZOS).filter(ImageFilter.UnsharpMask(.6, 80, 1)), 'assets/social/favicon-32.png')


ALL = {'logo': logo, 'scenes': scenes, 'cards': cards, 'reply': reply, 'relics': relics, 'bonzi': bonzi,
       'horizon': horizon, 'preview': preview, 'icon': icon}
if __name__ == '__main__':
    for name in sys.argv[1:] or ALL:
        ALL[name]()
