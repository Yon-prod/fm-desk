"""Generate PNG app icons (needs Pillow). Usage: python3 scripts/make_icons.py <out_dir>"""
import sys
from PIL import Image, ImageDraw

out = sys.argv[1] if len(sys.argv) > 1 else 'icons'

def make(size, pad_ratio, name):
    S = size * 4
    im = Image.new('RGBA', (S, S), (18, 21, 26, 255))
    d = ImageDraw.Draw(im)
    p = S * pad_ratio
    sc = (S - 2 * p) / 512
    P = lambda x, y: (p + x * sc, p + y * sc)
    d.rounded_rectangle([*P(96, 104), *P(416, 408)], radius=28 * sc, fill=(27, 31, 38, 255), outline=(242, 163, 58, 255), width=int(16 * sc))
    d.line([P(96, 184), P(416, 184)], fill=(242, 163, 58, 255), width=int(16 * sc))
    for x in (168, 344):
        d.line([P(x, 76), P(x, 132)], fill=(242, 163, 58, 255), width=int(20 * sc))
    d.line([P(164, 292), P(208, 336), P(304, 232)], fill=(232, 230, 225, 255), width=int(26 * sc), joint='curve')
    im.resize((size, size), Image.LANCZOS).convert('RGB').save(f'{out}/{name}')

make(192, 0.0, 'icon-192.png')
make(512, 0.0, 'icon-512.png')
make(512, 0.1, 'icon-maskable-512.png')
