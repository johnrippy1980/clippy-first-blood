#!/usr/bin/env python3
"""R730: the chainsaw comes alive. Makes two pictures from the hero's painted parts (R729):

  clippy_legs_lunge.png    the stance he cuts in: the rear leg of his stride pushes, the
                           front boot stands flat a step ahead, the bandana streams
  weapon_chainsaw_b.png    the saw with its chain moved on by a tooth; shown in turn with
                           weapon_chainsaw.png the chain runs

Needs pillow. Run from the project folder after changing one of the parts.
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PARTS = os.path.join(ROOT, 'assets/sprites/r729/player/')
OUT = os.path.join(ROOT, 'assets/sprites/r730/player/')
part = lambda name: Image.open(PARTS + name + '.png').convert('RGBA')


ANCHOR = 24         # where the middle of his body lies in the leg pictures (src/r720-locomotion-data.js)


def lunge():
    stride, stand = part('clippy_legs_run_1'), part('clippy_legs_idle')
    w, h = stride.size
    out = Image.new('RGBA', (w, h))
    out.alpha_composite(stride.crop((0, 0, ANCHOR - 1, h)))             # bandana and rear leg
    boot = stand.crop((ANCHOR + 1, h - 9, w - 6, h))                    # front boot, sole on the floor
    out.alpha_composite(boot, (ANCHOR + 1 + 3, h - 9))
    shin = stride.crop((ANCHOR - 1, 0, ANCHOR + 8, h - 9))              # and the shin of the stride down to it
    out.alpha_composite(shin, (ANCHOR, 0))
    return out


def chain():
    """Teeth and the bright line under them move by one pixel: out along the top, back below."""
    saw = part('weapon_chainsaw')
    out = saw.copy()
    first, last = 17, 33            # where the bar carries teeth
    for rows, step in (((4, 5, 6), 1), ((10, 11, 12), -1)):
        for y in rows:
            line = [saw.getpixel((x, y)) for x in range(first, last)]
            for i in range(len(line)):
                out.putpixel((first + i, y), line[(i - step) % len(line)])
    return out


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, im in (('clippy_legs_lunge', lunge()), ('weapon_chainsaw_b', chain())):
        im.save(OUT + name + '.png', optimize=True)
        print(name, im.size)
