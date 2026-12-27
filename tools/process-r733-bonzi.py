#!/usr/bin/env python3
"""R733: what Bonzi was missing to play alone.

    python -I tools/process-r733-bonzi.py [part ...]     from the repository root
    arms    his arms on the four guns of the first-person stages (16, 23): the guns are
            Clippy's, only the painted arms are his (the masks are those of R729)
    back    from behind, with a rifle, in the corridor stages (6, 9, 19)
    faces   the nine heads of the first-person status bar, and the three of the HUD
    scenes  his story, epilogue and ending
    card    him on the card with which the hero answers a boss
    gunner  him behind the mounted gun of 3B (all 21 turns)

The paintings are _reference/genai/r733_bonzi_*.png (not in git).
"""
import importlib.util, os, sys
sys.path.insert(0, os.path.join(os.getcwd(), 'tools'))
import numpy as np
from PIL import Image
from scipy import ndimage as nd
import r729_cut as cut
spec = importlib.util.spec_from_file_location('corridor', 'tools/process-r729-corridor.py')
old = importlib.util.module_from_spec(spec)
spec.loader.exec_module(old)
DIR = 'r733/bonzi/'
save = lambda img, name: old_save(img, DIR + name)
old_save = old.save


# ------------------------------------------------------------------ first person: his arms
FUR = np.array([[0, 14, 6, 28], [45, 36, 14, 70], [90, 72, 32, 132], [135, 112, 60, 184], [180, 158, 104, 222], [225, 204, 160, 246], [255, 226, 196, 255]], float)
SKIN = np.array([[0, 30, 14, 44], [45, 74, 44, 100], [90, 134, 94, 168], [135, 184, 144, 214], [180, 214, 180, 238], [230, 240, 220, 252], [255, 248, 236, 255]], float)
ramp = lambda light, table: np.dstack([np.interp(light, table[:, 0], table[:, k]) for k in (1, 2, 3)])


def strands(shape, seed, lean, long=6):
    """short strands of fur that lean like the arm"""
    n = np.random.default_rng(seed).normal(size=(shape[0] + 40, shape[1] + 40))
    o = sum(np.roll(np.roll(n, -i, 0), int(round(lean * i)), 1) for i in range(long))[20:20 + shape[0], 20:20 + shape[1]]
    return o / o.std()


def fur_arms(a, skin, wraps, side=None):
    """stands in for steel_arms() of R729: same masks, other arms"""
    h, s, v = old.hsv(a)
    on = a[..., 3] > 60
    y, x = np.mgrid[:a.shape[0], :a.shape[1]]
    if side:
        on &= x < side[0] - (y - side[1]) * side[2]
    sk = old.boxes(a.shape, skin) & on & (h > .015) & (h < .092) & (s > .26) & (s < .71) & (v > .13)
    gl = old.boxes(a.shape, wraps) & on & ~sk & (h > .076) & (h < .24) & (s > .12)
    sk &= nd.uniform_filter(sk.astype(float), 3) > .34              # single specks belong to the wood
    light = (a[..., :3] * [.35, .5, .15]).sum(-1).astype(float)
    lab, n = nd.label(sk, np.ones((3, 3)))
    fore = np.zeros_like(sk)
    for i in range(1, n + 1):                                       # skin at the lower edge is forearm, skin further up fingers
        if np.where(lab == i)[0].max() >= a.shape[0] - 3 and (lab == i).sum() > 40:
            fore |= lab == i
    arm, right = sk | gl, x > a.shape[1] / 2
    strand = np.where(right, strands(sk.shape, 11, -.45), strands(sk.shape, 12, .45))
    # the fur runs up over the wrist and ends in tufts
    tufts = 8 + 3.4 * nd.gaussian_filter(strand, (1.6, .5)) / .5
    fore |= arm & (nd.distance_transform_edt(~fore) < tufts) & (y > a.shape[0] * .55)
    fore = nd.binary_opening(fore, np.ones((2, 1))) & arm
    hand = arm & ~fore
    o = a.astype(float)
    o[..., :3] = np.where(fore[..., None], ramp(np.clip((light - 40) * .92 + 34 + strand * 15, 0, 235), FUR), o[..., :3])
    o[..., :3] = np.where(hand[..., None], ramp(np.clip((light - 30) * 1.18 + 48, 0, 250), SKIN), o[..., :3])
    r, g, b = o[..., 0], o[..., 1], o[..., 2]
    pink = ~arm & (np.minimum(r, b) - g > 12) & (np.abs(r - b) < 90)       # rest of a pink background
    o[..., :3] = np.where(pink[..., None], g[..., None], o[..., :3])
    return o.round().astype(np.int32)


def arms():
    steel, old.steel_arms, old.save = old.steel_arms, fur_arms, lambda img, name: save(img, name.replace('doom_', ''))
    try:
        old.guns()
    finally:
        old.steel_arms, old.save = steel, old_save


# ------------------------------------------------------------------ from behind
def back():
    a = np.asarray(Image.open('_reference/genai/r733_bonzi_back.png').convert('RGB')).astype(np.float32)
    H, W = a.shape[:2]
    hi, sat = a.max(-1), a.max(-1) - a.min(-1)
    fur = nd.binary_opening((hi > 42) & (sat > 16))
    gun = (sat < 16) & (hi > 20)
    lab, ids = old.pieces(nd.binary_dilation(fur | gun, iterations=3), 400)
    cell = [np.zeros((H, W), bool) for _ in range(9)]
    for i, (y, x) in zip(ids, nd.center_of_mass(lab > 0, lab, ids)):
        cell[min(2, int(y * 3 / H)) * 3 + min(2, int(x * 3 / W))] |= lab == i
    ys = np.where(cell[0] & fur)[0]
    sc = 38 / (ys.max() - ys.min() + 1)                             # standing: 38 rows of him and the outline make 40, as before

    def one(k):
        F, G = fur & cell[k], nd.binary_closing(gun & cell[k], iterations=2)
        F = old.biggest(nd.binary_closing(F, iterations=3)) | F
        ys, xs = np.where(F | G)
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), np.where(F)[0].max() + 1
        fy, fx = np.where(F)
        mid = fx.mean() if k in (6, 8) else fx[fy < fy.min() + .2 * (fy.max() - fy.min())].mean()       # the head, or the body when he falls
        w = 2 * int(np.ceil(max(mid - x0, x1 - mid) * sc))          # his middle is the middle of every picture
        h = round((y1 - y0) * sc)
        X, Y, pad = round(mid - w / sc / 2), round(y1 - h / sc), 200
        part = lambda z: np.pad(z, ((pad, pad), (pad, pad)) + ((0, 0),) * (z.ndim - 2))[Y + pad:Y + pad + round(h / sc), X + pad:X + pad + round(w / sc)]
        A, F, G = part(a), part(F), part(G)
        wt = F * (.35 + part(hi) / 255)
        rgb = np.dstack([old.average(A[..., c] * wt, w, h) for c in range(3)]) / np.maximum(old.average(wt, w, h), 1e-5)[..., None]
        rgb = np.clip((rgb - rgb.mean(-1, keepdims=True)) * 1.06 + rgb.mean(-1, keepdims=True) * 1.34 - 10, 0, 252)
        solid = old.average(F, w, h) >= .45
        gw = G * (.2 + part(hi) / 255)
        steel = np.clip(old.average(part(hi) * gw, w, h) / np.maximum(old.average(gw, w, h), 1e-5) * 1.7 + 14, 30, 150)
        only = (old.average(G, w, h) >= .30) & ~solid
        out = np.where(only[..., None], steel[..., None] * [.90, .98, 1.14], rgb)
        return cut.outline(Image.fromarray(np.dstack([np.clip(out, 0, 255), np.where(solid | only, 255, 0)]).astype(np.uint8), 'RGBA'))

    for name, k in {'idle': 0, 'run_1': 1, 'run_2': 2, 'run_3': 3, 'run_4': 4, 'jump': 5, 'hurt': 6, 'down': 8}.items():
        save(one(k), f'back_{name}.png')


# ------------------------------------------------------------------ his faces
def faces():
    sheet, _, _ = cut.key('_reference/genai/r733_bonzi_faces.png')
    a = np.asarray(sheet)
    C = 1024 / 3

    def head(k, w, h, scale, foot):
        """the head alone, its middle and its chin always in the same spot"""
        r, c = divmod(k, 3)
        top = int(C * r) - (28 if r == 2 else 0)
        z = a[top:int(C * (r + 1)), int(C * c):int(C * (c + 1))].astype(np.float32)
        on = z[..., 3] > 0
        body = old.biggest(nd.binary_opening(on & ~(z[..., 0] - z[..., 2] > 90), iterations=3))        # without flames
        ys, xs = np.where(body)
        mid, chin = (xs.min() + xs.max()) / 2, ys.max() + 1
        W, H = round(w / scale), round(h / scale)
        X, Y, p = round(mid - W / 2), round(chin - foot / scale), 300
        q = np.pad(z * on[..., None], ((p, p), (p, p), (0, 0)))[Y + p:Y + p + H, X + p:X + p + W]
        cover = old.average(q[..., 3] > 0, w, h)
        rgb = np.dstack([old.average(q[..., i], w, h) for i in range(3)]) / np.maximum(cover, 1e-3)[..., None]
        rgb = np.clip((rgb - 112) * 1.22 + 118, 6, 255)             # eyes and teeth have to survive at this size
        return Image.fromarray(np.dstack([rgb, np.where(cover > .45, 255, 0)]).astype(np.uint8), 'RGBA')

    for k, name in enumerate(('full', 'left', 'right', 'hurt1', 'hurt2', 'bloody_med', 'bloody_heavy', 'rage', 'berserk')):
        save(head(k, 34, 29, .113, 29), f'status_{name}.png')
    for k, name in ((4, 'hurt'), (6, 'low'), (7, 'rage')):
        save(head(k, FACE_W, FACE_H, .098, FACE_H), f'face_{name}.png')
    # ten rows of him beside the number of lives: set by hand, the painting turns to mud there
    ink = {'.': (0, 0, 0, 0), 'P': (118, 54, 192, 255), 'L': (172, 112, 232, 255), 'l': (208, 164, 242, 255), 'W': (255, 255, 255, 255), 'K': (22, 10, 34, 255)}
    save(Image.fromarray(np.array([[ink[c] for c in row] for row in LIFE], np.uint8), 'RGBA'), 'life.png')


# ------------------------------------------------------------------ paintings
def webp(img, name, quality=84):
    path = 'assets/scenes/' + name
    img.save(path, 'WEBP', quality=quality, method=6)               # from the pixels: no hidden data
    print(f'{name:44s} {img.width}x{img.height}  {os.path.getsize(path)} bytes')


painting = lambda name: Image.open(f'_reference/genai/r733_bonzi_{name}.png').convert('RGB')


def scenes():
    # The story runs on under its text and fades out there: 512 wide like the others.
    for name, top, height in (('hired', 88, 712), ('tower', 170, 712)):
        webp(painting(name).crop((0, top, 1024, top + height)).resize((512, height // 2), Image.LANCZOS), f'scene_story_bonzi_{name}.webp')
    webp(painting('beach').crop((0, 40, 1024, 936)).resize((768, 672), Image.LANCZOS), 'scene_epi_bonzi_beach.webp')
    # The ending has its title above his fist and the results from the middle down. So the
    # painting gets smaller, and sky, ruins and rubble go on to the edges as their own mirror image.
    small, x, y = np.asarray(painting('ending').resize((800, 800), Image.LANCZOS)), 112, 88
    big = np.pad(small, ((y, 1024 - 800 - y), (x, 1024 - 800 - x), (0, 0)), mode='reflect')
    # Up there without his fist: the rays beside it, mirrored, fading in over the seam and to both sides.
    sky = small[1:y + 1][::-1].astype(float)
    there = np.zeros(sky.shape[:2])
    there[:y - 16, 458:560] = 1
    there = nd.gaussian_filter(there, (5, 9))[..., None]
    beside = nd.gaussian_filter(np.pad(sky[:, 330:458], ((0, 0), (0, 128), (0, 0)), mode='symmetric'), (.6, .6, 0))
    sky[:, 330:586] = sky[:, 330:586] * (1 - there[:, 330:586]) + beside * there[:, 330:586]
    big[:y, x:x + 800] = sky.round()
    webp(Image.fromarray(big), 'scene_ending_bonzi.webp', 80)


def cut_out(name, height, gain=1.0):
    img, _, _ = cut.key(f'_reference/genai/r733_bonzi_{name}.png')
    a = np.asarray(img).copy()
    a[~old.biggest(a[..., 3] > 0)] = 0
    img = Image.fromarray(a, 'RGBA')
    return cut.shrink(img.crop(img.getbbox()), height=height)


def card():
    img = cut.outline(cut_out('card', 132))
    path = 'assets/scenes/bonzi_card.webp'
    img.save(path, 'WEBP', lossless=True, method=6)
    print(f'bonzi_card.webp {img.width}x{img.height} {os.path.getsize(path)} bytes')


def gunner():
    spec = importlib.util.spec_from_file_location('brawler', 'tools/process-r729-brawler.py')
    b = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(b)
    parts, body = b.gun_parts, cut_out('gunner', GUNNER_H)

    def with_him(who='bonzi'):
        b_old, b.old = b.old, lambda name: Image.new('RGBA', (2, 2), (0, 0, 0, 0))      # not the standing figure of R729
        try:
            breech, barrel = parts(who)
        finally:
            b.old = b_old
        breech.alpha_composite(b.outline(body, b.INK), (b.GUN_PIVOT[0] - body.width // 2 - 1, GUNNER_Y))
        return breech, barrel

    keep = b.save
    b.gun_parts, b.save = with_him, lambda img, name, *colours: keep(img, DIR + 'turret_gun.png', *colours)
    b.gun('bonzi')


GUNNER_H, GUNNER_Y = 42, 156
LIFE = ('...PPP...', '..PPLPP..', '.PPPPPPP.', 'LPWWPWWPL', 'LPWKPKWPL', '.PlllllP.', '.PWWWWWP.', '.PlWWWlP.', '..PlllP..', '...PPP...')
FACE_W, FACE_H = Image.open('assets/sprites/r729/hud/face_clippy_hurt.png').size

if __name__ == '__main__':
    parts = {f.__name__: f for f in (arms, back, faces, scenes, card, gunner)}
    for name in sys.argv[1:] or parts:
        parts[name]()
