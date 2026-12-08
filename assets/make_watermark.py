"""Render the Peakclips watermark lockup (Split Apex Prism + wordmark) to a PNG.

Pre-rendered at 4x so it downscales cleanly onto any clip size, with a soft
dark shadow so it stays legible over bright footage.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

S = 4                      # supersampling
H = 64 * S                 # lockup height
PAD = 6 * S


def _cubic(p0, p1, p2, p3, steps=14):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1.0 - t
        x = (mt**3) * p0[0] + 3 * (mt**2) * t * p1[0] + 3 * mt * (t**2) * p2[0] + (t**3) * p3[0]
        y = (mt**3) * p0[1] + 3 * (mt**2) * t * p1[1] + 3 * mt * (t**2) * p2[1] + (t**3) * p3[1]
        pts.append((x, y))
    return pts


def _split_apex_polygons():
    """Exact cubic-sampled Split Apex Prism geometry in 256x256 design units."""
    # Irradiation-calibrated white-on-dark contour matching Peakclips identity system
    left_wing = (
        [(27.0, 202.6), (121.0, 39.8)]
        + _cubic((121.0, 39.8), (123.1, 36.1), (128.0, 36.1), (130.1, 39.8))[1:]
        + [(158.6, 89.2), (93.1, 202.6)]
        + _cubic((93.1, 202.6), (91.7, 205.1), (89.0, 206.6), (86.0, 206.6))[1:]
        + [(30.2, 206.6)]
        + _cubic((30.2, 206.6), (27.0, 206.6), (25.3, 204.2), (27.0, 202.6))[1:]
    )
    right_peak = (
        [(122.0, 202.6), (171.6, 116.7)]
        + _cubic((171.6, 116.7), (173.7, 113.0), (178.5, 113.0), (180.6, 116.7))[1:]
        + [(229.0, 200.6)]
        + _cubic((229.0, 200.6), (230.9, 203.8), (228.6, 206.6), (224.8, 206.6))[1:]
        + [(125.2, 206.6)]
        + _cubic((125.2, 206.6), (122.0, 206.6), (120.3, 204.2), (122.0, 202.6))[1:]
    )
    return left_wing, right_peak


root = Path(__file__).resolve().parent.parent
font_candidates = [
    root / "dashboard" / "public" / "fonts" / "Montserrat-ExtraBold.ttf",
    root / "fonts" / "ArchivoBlack-Regular.ttf",
]
font_path = next((p for p in font_candidates if p.exists()), None)
font = ImageFont.truetype(str(font_path), int(36 * S)) if font_path else ImageFont.load_default()
text = "Peakclips"

tmp = Image.new("RGBA", (10, 10))
tb = ImageDraw.Draw(tmp).textbbox((0, 0), text, font=font)
tw, th = tb[2] - tb[0], tb[3] - tb[1]

# Match mark height (~36*S) optically to wordmark cap height and baseline
sym_h_u = 206.6 - 36.1
sym_min_x, sym_max_x = 25.3, 230.9
target_h = 37 * S
scale = target_h / sym_h_u
mark_w = int(round((sym_max_x - sym_min_x) * scale))
gap = int(12 * S)
W = mark_w + gap + tw + PAD * 2

img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

mx = PAD - sym_min_x * scale
my = (H - target_h) / 2.0 - 36.1 * scale
for poly in _split_apex_polygons():
    pts = [(mx + px * scale, my + py * scale) for px, py in poly]
    d.polygon(pts, fill=(255, 255, 255, 255))

d.text((PAD + mark_w + gap - tb[0], (H - th) // 2 - tb[1]), text, font=font,
       fill=(255, 255, 255, 255))

# Soft shadow behind everything for contrast on light footage.
shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
shadow.paste((0, 0, 0, 170), (0, 0), img.split()[3])
shadow = shadow.filter(ImageFilter.GaussianBlur(int(2.5 * S)))
out = Image.alpha_composite(shadow, img)

out.save(root / "assets" / "watermark.png")
print("watermark.png", out.size)
