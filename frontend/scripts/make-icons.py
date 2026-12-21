"""Dessine le logo Oqilo et toutes ses déclinaisons dans assets/.

Usage, depuis frontend/ : python scripts/make-icons.py (nécessite Pillow)
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw

YELLOW = '#FFD84D'
WHITE = '#FFFFFF'
INK = '#2A1526'
ASSETS = Path(__file__).resolve().parent.parent / 'assets'
OVERSAMPLE = 4

# Étiquette de prix, dans un repère centré : pointe en haut, trou, coche.
TAG = [(0, -300), (190, -130), (190, 290), (-190, 290), (-190, -130)]
TAG_RADII = [70, 60, 52, 52, 60]
HOLE = (0, -160, 38)
CHECK = [(-98, 78), (-28, 148), (104, 0)]
CHECK_WIDTH = 58
TILT = 14


def turn(x, y):
    a = math.radians(TILT)
    return x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a)


def corners():
    """Pour chaque sommet : début de l'arrondi, sommet, fin de l'arrondi."""
    out = []
    for i, (x, y) in enumerate(TAG):
        points = []
        for nx, ny in (TAG[i - 1], TAG[(i + 1) % len(TAG)]):
            d = math.hypot(nx - x, ny - y)
            r = TAG_RADII[i]
            points.append((x + (nx - x) * r / d, y + (ny - y) * r / d))
        out.append((points[0], (x, y), points[1]))
    return out


def outline():
    points = []
    for a, c, b in corners():
        for k in range(25):
            t = k / 24
            points.append(tuple(
                (1 - t) ** 2 * a[j] + 2 * t * (1 - t) * c[j] + t ** 2 * b[j] for j in (0, 1)
            ))
    return points


def draw(size, scale, background=None, tag=WHITE, detail=INK, radius=0):
    """`scale` : largeur du repère de 1024 rapportée à l'image. detail=None : ajouré."""
    n = size * OVERSAMPLE
    k = n / 1024 * scale
    image = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    if background:
        ImageDraw.Draw(image).rounded_rectangle((0, 0, n - 1, n - 1), radius * n, fill=background)

    def place(x, y):
        tx, ty = turn(x, y)
        return n / 2 + tx * k, n / 2 + ty * k

    pen = ImageDraw.Draw(image)
    pen.polygon([place(*p) for p in outline()], fill=tag)
    fill = detail or (0, 0, 0, 0)

    def dot(x, y, r):
        cx, cy = place(x, y)
        pen.ellipse((cx - r * k, cy - r * k, cx + r * k, cy + r * k), fill=fill)

    dot(*HOLE)
    half = CHECK_WIDTH / 2
    for (x1, y1), (x2, y2) in zip(CHECK, CHECK[1:]):
        d = math.hypot(x2 - x1, y2 - y1)
        nx, ny = (y1 - y2) / d * half, (x2 - x1) / d * half
        pen.polygon([place(x1 + nx, y1 + ny), place(x2 + nx, y2 + ny),
                     place(x2 - nx, y2 - ny), place(x1 - nx, y1 - ny)], fill=fill)
    for x, y in CHECK:
        dot(x, y, half)
    return image.resize((size, size), Image.LANCZOS)


def svg():
    path = ''
    for a, c, b in corners():
        path += f"{'L' if path else 'M'}{a[0]:.1f} {a[1]:.1f}Q{c[0]} {c[1]} {b[0]:.1f} {b[1]:.1f}"
    check = 'M' + 'L'.join(f'{x} {y}' for x, y in CHECK)
    x, y, r = HOLE
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-label="Oqilo">\n'
        f'  <rect width="1024" height="1024" rx="225" fill="{YELLOW}"/>\n'
        f'  <g transform="translate(512 512) rotate({TILT}) scale(1.28)">\n'
        f'    <path d="{path}Z" fill="{WHITE}"/>\n'
        f'    <circle cx="{x}" cy="{y}" r="{r}" fill="{INK}"/>\n'
        f'    <path d="{check}" fill="none" stroke="{INK}" stroke-width="{CHECK_WIDTH}" '
        'stroke-linecap="round" stroke-linejoin="round"/>\n'
        '  </g>\n</svg>\n'
    )


# L'icône iOS doit être opaque, sans coins arrondis : le système les découpe.
draw(1024, 1.28, YELLOW).convert('RGB').save(ASSETS / 'icon.png', optimize=True)
# Android peut rogner jusqu'aux deux tiers centraux : le dessin reste dedans.
draw(1024, 0.8).save(ASSETS / 'android-icon-foreground.png', optimize=True)
draw(1024, 0.8, detail=None).save(ASSETS / 'android-icon-monochrome.png', optimize=True)
draw(1024, 1.4).save(ASSETS / 'splash-icon.png', optimize=True)
draw(96, 1.3, YELLOW, radius=0.22).save(ASSETS / 'favicon.png', optimize=True)
(ASSETS / 'logo.svg').write_text(svg(), encoding='utf8', newline='\n')
