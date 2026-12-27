#!/usr/bin/env python3
"""R734: Bonzi's bananas, yellow at last. Until R733 he fired purple goo.

  python3 tools/process-r734-bananas.py <folder with r734_bonzi_bananas.png>

One painted sheet, three by three: whole, whole with streaks, a bunch / stuck, swollen, about
to blow / burst, splash, drops. The flying one is turned in the large painting, a sixteenth at
a time, and only then made small, so that every step is drawn as cleanly as the first; the game
turns those four by quarters. The bananas of his copy in P8 are the boss's own four pictures
turned green, for when a Bonzi is on the player's side.
Writes fresh pixels only: the paintings carry hidden data that does not belong in here.
"""
import sys, os, colorsys
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from r729_cut import cells, shrink, outline

src = os.path.join(sys.argv[1] if len(sys.argv) > 1 else '_reference/genai', 'r734_bonzi_bananas.png')
OUT, BOSS = 'assets/sprites/r734/bonzi/', 'assets/sprites/r724/boss-projectiles/'
os.makedirs(OUT, exist_ok=True)
EDGE = (52, 24, 8)
sheet = [img for img, _ in cells(src, 3, 3)]
def save(img, name, edge=True):
    img = outline(img, EDGE) if edge else img
    a = np.asarray(img.convert('RGBA')).copy(); a[a[..., 3] < 128] = 0; a[a[..., 3] >= 128, 3] = 255
    Image.fromarray(a, 'RGBA').save(OUT + name + '.png', optimize=True); print(name, img.size)
def top(img):                                   # without what the splash below it threw up here
    rows = np.nonzero(~(np.asarray(img)[..., 3] > 0).any(1))[0]
    return img.crop((0, 0, img.width, rows[0])) if len(rows) else img
def square(img, size):
    o = Image.new('RGBA', (size, size)); o.paste(img, ((size - img.width) // 2, (size - img.height) // 2)); return o

SMALL = 15 / sheet[0].width                     # the flying one is 15 pixels long, 17 with its edge
for i in range(4):
    turned = square(sheet[0], int(sheet[0].width * 1.5)).rotate(-22.5 * i, Image.BICUBIC)
    save(square(shrink(turned, scale=SMALL), 23), f'banana_{i + 1}')       # one size, turned about its middle
save(shrink(sheet[3], scale=SMALL), 'stuck')
save(shrink(top(sheet[4]), scale=SMALL * 1.08), 'swollen')
save(shrink(sheet[5], scale=SMALL * 1.16), 'hot')
save(shrink(sheet[6], width=26), 'burst_1', edge=False)
save(shrink(sheet[7], width=42), 'burst_2')
save(shrink(sheet[8], width=44), 'burst_3')

for name in [f'flight_{i}' for i in (1, 2, 3, 4)] + [f'impact_{i}' for i in (1, 2, 3)]:
    a = np.asarray(Image.open(BOSS + f'banana_{name}.png').convert('RGBA')).copy()
    for y, x in zip(*np.nonzero(a[..., 3])):
        h, s, v = colorsys.rgb_to_hsv(*(a[y, x, :3] / 255))
        if v > .3 and .06 < h < .2: a[y, x, :3] = np.round(np.array(colorsys.hsv_to_rgb(h + .115, s * .84, v * .8)) * 255)
    Image.fromarray(a, 'RGBA').save(OUT + f'green_{name}.png', optimize=True)
