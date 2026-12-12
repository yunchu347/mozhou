from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(r"C:\Users\chuyu\Documents\deepseek-harness\default-workspace\03-Projects\Mozhou\resources")
OUT.mkdir(parents=True, exist_ok=True)

SCALE = 4
SIZE = 256
CANVAS = SIZE * SCALE


def cubic(p0, p1, p2, p3, steps=96):
    points = []
    for i in range(steps + 1):
        t = i / steps
        u = 1 - t
        x = u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]
        points.append((x * SCALE, y * SCALE))
    return points


def gradient(size, top, bottom):
    image = Image.new("RGB", (size, size))
    pixels = image.load()
    for y in range(size):
        t = y / max(1, size - 1)
        red = round(top[0] * (1 - t) + bottom[0] * t)
        green = round(top[1] * (1 - t) + bottom[1] * t)
        blue = round(top[2] * (1 - t) + bottom[2] * t)
        for x in range(size):
            pixels[x, y] = (red, green, blue)
    return image


img = gradient(CANVAS, (26, 59, 46), (10, 16, 13)).convert("RGBA")
mask = Image.new("L", (CANVAS, CANVAS), 0)
mask_draw = ImageDraw.Draw(mask)
mask_draw.rounded_rectangle(
    (8 * SCALE, 8 * SCALE, 248 * SCALE, 248 * SCALE),
    radius=62 * SCALE,
    fill=255,
)
img.putalpha(mask)

draw = ImageDraw.Draw(img)

# Thin jade rim inside the tile.
draw.rounded_rectangle(
    (9 * SCALE, 9 * SCALE, 247 * SCALE, 247 * SCALE),
    radius=61 * SCALE,
    outline=(58, 105, 82, 255),
    width=max(2, 2 * SCALE),
)

# Seal-red sun / accent.
draw.ellipse(
    (177 * SCALE, 48 * SCALE, 201 * SCALE, 72 * SCALE),
    fill=(124, 24, 35, 255),
)

# Boat hull: a calm, tapered crescent.
hull_top_left = (49, 151)
hull_top_right = (207, 151)
hull = cubic(hull_top_left, (78, 171), (178, 171), hull_top_right)
hull += cubic(hull_top_right, (174, 195), (82, 195), (62, 177))
draw.polygon(hull, fill=(241, 240, 237, 255))

# Mast: a brushed vertical stroke, slightly tapered at both ends.
mast = [
    (126, 65), (132, 66), (136, 129), (131, 145),
    (125, 145), (120, 129), (121, 66)
]
draw.polygon([(x * SCALE, y * SCALE) for x, y in mast], fill=(241, 240, 237, 255))

# Sail: one jade triangular plane, offset to the right.
sail = [(137, 80), (184, 128), (137, 128)]
draw.polygon([(x * SCALE, y * SCALE) for x, y in sail], fill=(27, 167, 132, 255))

# Ink ripples beneath the hull.
draw.line(
    cubic((74, 206), (104, 216), (152, 216), (182, 206)),
    fill=(59, 122, 87, 220),
    width=max(2, 3 * SCALE),
    joint="curve",
)
draw.line(
    cubic((94, 222), (116, 229), (140, 229), (162, 222)),
    fill=(46, 91, 72, 180),
    width=max(1, 2 * SCALE),
    joint="curve",
)

img = img.resize((SIZE, SIZE), Image.Resampling.LANCZOS)
img.save(OUT / "icon.png")
img.save(
    OUT / "icon.ico",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print(OUT / "icon.ico")
