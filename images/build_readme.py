#!/usr/bin/env python3
"""Build the README images from the screenshots in images/source.

Requires Pillow and the Liberation fonts. Run from the repository root:

    python3 images/build_readme.py
"""
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import os
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, "source")
OUT = HERE

BG = (11, 11, 15)
WHITE = (242, 243, 247)
MUTED = (156, 160, 171)
ACCENT = (139, 124, 246)
BORDER = (42, 42, 53)

LIB = "/usr/share/fonts/truetype/liberation/"
BOLD = "LiberationSans-Bold.ttf"
REG = "LiberationSans-Regular.ttf"

W, H = 1270, 760


def font(name, size):
    return ImageFont.truetype(LIB + name, size)


def rounded(im, radius):
    mask = Image.new("L", im.size, 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, im.size[0] - 1, im.size[1] - 1), radius=radius, fill=255)
    out = im.convert("RGBA")
    out.putalpha(mask)
    return out


def paste_card(canvas, shot, maxw, maxh, cy=492, radius=14, max_scale=1.0):
    sw, sh = shot.size
    scale = min(maxw / sw, maxh / sh, max_scale)
    nw, nh = int(sw * scale), int(sh * scale)
    img = rounded(shot.resize((nw, nh), Image.LANCZOS).convert("RGB"), radius)
    x = (W - nw) // 2
    y = cy - nh // 2

    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle((x + 6, y + 10, x + nw + 6, y + nh + 10), radius=radius, fill=(0, 0, 0, 170))
    canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))

    bd = ImageDraw.Draw(canvas)
    bd.rounded_rectangle((x - 1, y - 1, x + nw, y + nh), radius=radius + 1, outline=BORDER, width=2)
    canvas.alpha_composite(img, (x, y))


def header(canvas, kicker, title, subtitle):
    d = ImageDraw.Draw(canvas)
    d.rounded_rectangle((64, 62, 76, 82), radius=6, fill=ACCENT)
    d.text((90, 60), kicker, font=font(BOLD, 15), fill=ACCENT)
    d.text((64, 100), title, font=font(BOLD, 52), fill=WHITE)
    d.text((64, 172), subtitle, font=font(REG, 22), fill=MUTED)


def canvas():
    im = Image.new("RGBA", (W, H), BG + (255,))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((W - 520, -320, W + 240, 300), fill=(139, 124, 246, 26))
    im.alpha_composite(glow.filter(ImageFilter.GaussianBlur(120)))
    return im


def ui_languages():
    im = canvas()
    header(
        im,
        "OPENCODE VOICE DICTATION",
        "Six interface languages.",
        "Switch the whole plugin interface from Settings.",
    )
    shot = Image.open(os.path.join(SOURCE, "new-idioma", "Captura de pantalla 2026-12-02 105536.png"))
    crop = shot.crop((300, 120, 1163, 430))
    paste_card(im, crop, 1060, 360, cy=500, max_scale=1.25)
    im.convert("RGB").save(os.path.join(OUT, "readme-ui-languages.png"), "PNG")


def dictation_languages():
    im = canvas()
    header(
        im,
        "MULTILINGUAL DICTATION",
        "99 languages, one prompt.",
        "Whisper and whisper.cpp. Automatic follows OpenCode.",
    )
    shot = Image.open(os.path.join(SOURCE, "new-idioma", "Captura de pantalla 2026-12-02 104423.png"))
    crop = shot.crop((280, 520, 1059, 800))
    paste_card(im, crop, 1000, 340, cy=500, max_scale=1.3)
    im.convert("RGB").save(os.path.join(OUT, "readme-dictation-languages.png"), "PNG")


def copy_existing():
    shutil.copyfile(os.path.join(SOURCE, "assets", "gallery-1-hero.png"), os.path.join(OUT, "readme-hero.png"))
    shutil.copyfile(os.path.join(SOURCE, "assets", "gallery-3-states.png"), os.path.join(OUT, "readme-states.png"))
    shutil.copyfile(
        os.path.join(SOURCE, "assets", "gallery-4-tui-settings.png"), os.path.join(OUT, "readme-tui.png")
    )
    shutil.copyfile(os.path.join(SOURCE, "assets", "thumb.png"), os.path.join(OUT, "readme-icon.png"))


if __name__ == "__main__":
    copy_existing()
    ui_languages()
    dictation_languages()
    print("README images written to", OUT)
