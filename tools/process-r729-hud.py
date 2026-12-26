#!/usr/bin/env python3
"""R729: the small pictures of the HUD, cut from paintings. Run from the repository root:

    python3 tools/process-r729-hud.py            writes assets/sprites/r729/hud/*.png
    python3 tools/process-r729-hud.py look.png   also an enlarged sheet of them

  grenade, tag, key, life   icons for the bars at the top, no taller than a row of them
  chair, rubble             what Clippy throws in the brawls
  status_*                  Clippy in the status bar of the first-person stages, from fresh to
                            nearly dead, furious and berserk (r729_faces.png)
  face_clippy_*             the same heads, a little smaller, for the other stages
  face_bonzi_*              Bonzi's: the head of the pose his body strikes in the game
The weapon icons beside them (r729/player/weapon_icon_*) are made by process-r729-hero.py.
"""
import io, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw
from r729_cut import cells, key, shrink, outline, contact

SHEETS, SPRITES, OUT = '_reference/genai/', 'assets/sprites/', 'assets/sprites/r729/hud/'
made = {}

def save(name, img):
    a = np.asarray(img.convert('RGBA')).copy()
    a[a[..., 3] == 0] = 0
    made[name] = Image.fromarray(a, 'RGBA')
    colours, at = np.unique(a.reshape(-1, 4), axis=0, return_inverse=True)
    if len(colours) > 256:
        made[name].save(f'{OUT}{name}.png', optimize=True)
        return
    p = Image.fromarray(at.reshape(a.shape[:2]).astype(np.uint8), 'P')  # the same pixels, a third of the bytes
    p.putpalette(colours[:, :3].tobytes())
    p.save(f'{OUT}{name}.png', optimize=True, transparency=colours[:, 3].tobytes())

def lit(img, gain=1.25, lift=8):
    """small things on a dark bar: a little brighter than the painting"""
    a = np.asarray(img).astype(np.float32).copy()
    a[..., :3] = np.clip(a[..., :3] * gain + lift, 0, 255)
    return Image.fromarray(a.astype(np.uint8), 'RGBA')

def icon(img, height, cut=0.5, gain=1.25):
    return shrink(lit(img, gain), height=height, cut=cut)

# ---- icons
# Clippy's head, 8x10. Shrunk this far the painting is mush (the eyes run into the wire), so
# the head is set pixel by pixel in the painting's own colours, like any icon of this size.
HEAD = """
..lggl..
.lg..gl.
Rrrrrrr.
DRRRRRr.
.gWW.WW.
.gWK.WK.
.gWK.WK.
.gWW.WW.
.d....g.
..gllg..
"""

def icons():
    items = cells(SHEETS + 'r729_items.png', 3, 3)
    save('grenade', icon(items[8][0], 11, .42))
    shots = cells(SHEETS + 'r729_shots.png', 4, 4)
    save('tag', icon(shots[11][0], 11, .42, 1.1))
    # The key lies on its side here: the painting stands at about 57 degrees.
    k = key(SHEETS + 'exit_key_2.png')[0]
    k = k.crop(k.getbbox()).rotate(-57, Image.BICUBIC, expand=True)
    k = k.crop(k.getbbox()).transpose(Image.FLIP_LEFT_RIGHT)
    save('key', icon(k, 6, .4, 1.15))
    him = np.asarray(cells(SHEETS + 'r729_clippy_poses.png', 3, 3)[0][0]).astype(int)
    px = him[him[..., 3] > 0][:, :3]
    grey, red = px[np.ptp(px, axis=1) < 30], px[(px[:, 0] > 90) & (px[:, 1] < 60) & (px[:, 2] < 60)]
    tone = lambda a, q: tuple(int(v) for v in a[np.argsort(a.sum(1))][int(len(a) * q)])
    colours = {'l': tone(grey[grey.sum(1) > 330], .55), 'g': tone(grey[grey.sum(1) > 330], .15), 'd': tone(grey[grey.sum(1) > 200], .02),
               'r': tone(red, .95), 'R': tone(red, .6), 'D': tone(red, .1), 'W': (246, 246, 250), 'K': (14, 10, 20)}
    head = np.zeros((10, 8, 4), np.uint8)
    for y, row in enumerate(HEAD.split()):
        for x, c in enumerate(row):
            if c != '.': head[y, x] = (*colours[c], 255)
    save('life', Image.fromarray(head, 'RGBA'))
    c = Image.open(SPRITES + 'chair_1.png').convert('RGBA').crop((9, 0, 26, 24))
    save('chair', icon(c.crop(c.getbbox()), 10, .5, 1.7))
    # A boulder of the crater the last brawl is fought in, as in process-r729-brawler.py.
    rock = Image.open('sourceart/bg/bg_apocalypse_crater.png').convert('RGB')
    m = Image.new('L', rock.size, 0)
    ImageDraw.Draw(m).polygon([(22, 325), (37, 316), (55, 320), (66, 335), (67, 350), (60, 359), (40, 356), (22, 350), (20, 337)], fill=255)
    rock.putalpha(m)
    save('rubble', icon(rock.crop((20, 316, 68, 360)), 9, .5, 2.6))

# ---- faces
W, H = 28, 26
R728 = '3c46152'                     # his poses at their first size; R729 made some of them smaller
def face(name, src, x, y):
    c = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    old = subprocess.run(['git', 'show', f'{R728}:{SPRITES}{src}'], capture_output=True, check=True).stdout
    c.paste(Image.open(io.BytesIO(old)).convert('RGBA').crop((x, y, x + W, y + H)), (0, 0))
    a = np.asarray(c).astype(np.float32).copy()
    a[..., 3] = np.where(a[..., 3] > 110, 255, 0)
    save('face_' + name, Image.fromarray(a.astype(np.uint8), 'RGBA'))

# Nine heads, painted at one size and place, three to a row. The window is laid so that the
# wire stands in the same spot in every one: nothing jumps when his mood changes.
LOOP_X, FOOT_Y, LOOP_H, CELL = (88, 428, 770), (310, 651, 992), 267, 1024 / 3
def portrait(sheet, n, w, h, scale, left, top):
    c, r = n % 3, n // 3
    alone = Image.new('RGBA', sheet.size, (0, 0, 0, 0))
    box = (int(CELL * c), int(CELL * r) - (22 if r == 2 else 0), int(CELL * (c + 1)), int(CELL * (r + 1)))   # the flames reach up
    alone.paste(sheet.crop(box), box[:2])
    x, y, k = LOOP_X[c] - left / scale, FOOT_Y[r] - LOOP_H - top / scale, 1 / (scale * 8)
    q = np.asarray(alone.transform((w * 8, h * 8), Image.AFFINE, (k, 0, x, 0, k, y), Image.BICUBIC)).astype(np.float32)
    solid = (q[..., 3:] > 127).astype(np.float32); q[..., :3] *= solid
    cover = solid.reshape(h, 8, w, 8).mean((1, 3))
    rgb = q[..., :3].reshape(h, 8, w, 8, 3).mean((1, 3)) / np.maximum(cover, 1e-3)[..., None]
    rgb = np.clip((rgb - 118) * 1.28 + 124, 8, 255)                      # eyes and brows have to survive at this size
    return Image.fromarray(np.dstack([rgb, np.where(cover > .45, 255, 0)]).astype(np.uint8), 'RGBA')

def faces():
    sheet = key(SHEETS + 'r729_faces.png')[0]
    for n, name in enumerate(('full', 'left', 'right', 'hurt1', 'hurt2', 'bloody_med', 'bloody_heavy', 'rage', 'berserk')):
        save('status_' + name, portrait(sheet, n, 34, 29, .118, 9, 2))
    for n, name in ((5, 'hurt'), (6, 'low'), (7, 'rage')):
        save('face_clippy_' + name, portrait(sheet, n, W, H, .104, 5, 2))
    face('bonzi_hurt', 'r725/player/bonzi_hurt_recoil.png', 8, 17)
    face('bonzi_low', 'r725/player/bonzi_death_buckle.png', 23, 20)
    face('bonzi_rage', 'r723/bonzi/scream_release.png', 31, 27)

if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    icons(); faces()
    if len(sys.argv) > 1: contact(list(made.values()), sys.argv[1], k=8, bg=(14, 8, 20), per=6, labels=list(made))
    print(len(made), 'pictures,', sum(os.path.getsize(f'{OUT}{n}.png') for n in made), 'bytes')
