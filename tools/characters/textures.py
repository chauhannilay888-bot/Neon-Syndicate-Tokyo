import sys, glob, os
from PIL import Image, ImageOps
src, out, hero = sys.argv[1], sys.argv[2], len(sys.argv) > 3
for f in glob.glob(src + "/*.tga"):
    stem = os.path.basename(f)[:-4]
    bits = stem.split("_")  # <id>_<part>_<kind>
    if len(bits) != 3:
        continue  # extra maps such as the wrinkle normal
    part, kind = bits[1], bits[2]
    im = Image.open(f)
    size = (1024 if hero else 512) if kind != "specular" else 256
    im.thumbnail((size, size), Image.LANCZOS)
    if kind == "specular":
        # roughness from the specular map: skin/fabric stay matte, only highlights tighten
        lo, hi = (0.48, 0.72) if part == "head" else (0.62, 0.92)
        g = im.convert("L").point(lambda v: int(255 * (hi - (hi - lo) * v / 255)))
        Image.merge("RGB", (g, g, Image.new("L", g.size, 0))).save(f"{out}/{part}_rough.webp", quality=80)
    elif kind == "normal":
        im.convert("RGB").save(f"{out}/{part}_normal.webp", quality=92)
    else:
        im.convert("RGBA" if part == "opacity" else "RGB").save(f"{out}/{part}_color.webp", quality=86)
