# Иконка «Созвона»: янтарный скруглённый квадрат с четырьмя полосками звука.
# python tools/make_icon.py  -> build/icon.ico, build/icon.png, renderer/img/icon.png, renderer/img/tray.png
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024

def draw(size, tray=False):
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    pad = 40 if not tray else 0
    # мягкий вертикальный градиент янтарного
    top, bot = (255, 168, 94), (233, 120, 42)
    grad = Image.new('RGBA', (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / (S - 1)
        gd.line([(0, y), (S, y)], fill=tuple(int(top[i] * (1 - t) + bot[i] * t) for i in range(3)) + (255,))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, S - pad, S - pad], radius=int(S * 0.24), fill=255)
    im.paste(grad, (0, 0), mask)
    # полоски звука
    ink = (27, 16, 6, 255)
    bars = [(0.29, 0.13), (0.43, 0.27), (0.57, 0.19), (0.71, 0.08)]  # (x, половина высоты)
    w = int(S * (0.085 if not tray else 0.10))
    for x, hh in bars:
        cx, cy, h = int(S * x), S // 2, int(S * hh)
        d.rounded_rectangle([cx - w // 2, cy - h, cx + w // 2, cy + h], radius=w // 2, fill=ink)
    return im.resize((size, size), Image.LANCZOS)

big = draw(512)
os.makedirs(os.path.join(ROOT, 'build'), exist_ok=True)
os.makedirs(os.path.join(ROOT, 'renderer', 'img'), exist_ok=True)
big.save(os.path.join(ROOT, 'build', 'icon.png'))
big.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, 'renderer', 'img', 'icon.png'))
draw(256).save(os.path.join(ROOT, 'build', 'icon.ico'), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
draw(32, tray=True).save(os.path.join(ROOT, 'renderer', 'img', 'tray.png'))
print('ok')
