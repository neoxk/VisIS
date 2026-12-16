#!/usr/bin/env python3
"""Generate print-shop test files with known defects, plus manifest.json.

manifest.json lists, per file, the issues a preflight check SHOULD report. Use it
as the test oracle for the real file-check code.

Issue vocabulary (keep your checker's codes aligned or map them):
  no_bleed, rgb_image, rgb_vector, low_resolution, font_not_embedded,
  mixed_page_sizes, nonstandard_size, spot_color:<name>, encrypted, corrupt,
  empty, wrong_type, junk, unicode_nfd, case_collision, long_name
"""
import json
import os
import shutil
import sys
import unicodedata
from pathlib import Path

import pikepdf
from PIL import Image, ImageDraw
from reportlab.lib.colors import CMYKColor, CMYKColorSep, Color
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "/fixtures")
TMP = OUT / ".tmp"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
pdfmetrics.registerFont(TTFont("DejaVu", FONT))  # TTF -> embedded subset

A4 = (210, 297)
A3 = (297, 420)
BLEED = 3
manifest = []


def add(rel, expect, note):
    manifest.append({"file": rel, "expect": sorted(expect), "note": note})


def img(name, mode, px, color):
    """Write a test image; returns its path."""
    im = Image.new("RGB", px, color)
    d = ImageDraw.Draw(im)
    for i in range(0, px[0], max(px[0] // 12, 1)):
        d.line([(i, 0), (px[0] - i, px[1])], fill=(255, 255, 255), width=max(px[0] // 150, 1))
    if mode == "CMYK":
        im = im.convert("CMYK")
    p = TMP / name
    im.save(p, quality=90)
    return p


def pdf(rel, pages, *, bleed=True, font="DejaVu", fill=None, image=None, spot=None):
    """pages: list of (w_mm, h_mm) trim sizes. image: (path, w_mm, h_mm)."""
    path = OUT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    b = BLEED if bleed else 0
    c = Canvas(str(path), initialFontName=font)  # no stray unembedded Helvetica
    c.setTitle(Path(rel).stem)
    for w, h in pages:
        W, H = (w + 2 * b) * mm, (h + 2 * b) * mm
        c.setPageSize((W, H))
        c.setFillColor(fill or CMYKColor(0.1, 0.0, 0.0, 0.0))
        c.rect(0, 0, W, H, stroke=0, fill=1)  # background runs into the bleed
        c.setFillColor(CMYKColor(0, 0, 0, 1))
        c.setFont(font, 28)
        c.drawString((b + 15) * mm, H - (b + 30) * mm, Path(rel).stem[:40])
        c.setFont(font, 11)
        c.drawString((b + 15) * mm, H - (b + 40) * mm, f"trim {w}x{h} mm, bleed {b} mm")
        if image:
            ip, iw, ih = image
            c.drawImage(str(ip), (b + 15) * mm, (b + 15) * mm, iw * mm, ih * mm)
        if spot:
            c.setStrokeColor(CMYKColorSep(1, 0, 1, 0, spotName=spot))
            c.setLineWidth(0.5)
            c.roundRect((b + 5) * mm, (b + 5) * mm, (w - 10) * mm, (h - 10) * mm, 5 * mm, stroke=1, fill=0)
        c.showPage()
    c.save()
    # Explicit page boxes, as a print-ready PDF from InDesign/Illustrator would carry.
    with pikepdf.open(path, allow_overwriting_input=True) as p:
        for page, (w, h) in zip(p.pages, pages):
            W, H = (w + 2 * b) * mm, (h + 2 * b) * mm
            page.obj.TrimBox = pikepdf.Array([b * mm, b * mm, W - b * mm, H - b * mm])
            page.obj.BleedBox = pikepdf.Array([0, 0, W, H])
        p.save(path)
    return path


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.iterdir():  # OUT itself may be a mount point: empty it, don't remove it
        shutil.rmtree(old) if old.is_dir() else old.unlink()
    TMP.mkdir()

    cmyk300 = img("cmyk300.jpg", "CMYK", (591, 591), (200, 60, 40))   # 50mm @ 300dpi
    rgb300 = img("rgb300.jpg", "RGB", (591, 591), (40, 120, 220))
    cmyk_low = img("cmyklow.jpg", "CMYK", (283, 283), (60, 160, 60))  # 100mm @ 72dpi

    # --- PDFs --------------------------------------------------------------
    pdf("pdf/OK_A4_bleed3mm_CMYK.pdf", [A4], image=(cmyk300, 50, 50))
    add("pdf/OK_A4_bleed3mm_CMYK.pdf", [], "Reference good file: A4 + 3 mm bleed, CMYK, embedded font, 300 dpi image")

    pdf("pdf/OK_vizitke_90x50_x2.pdf", [(90, 50), (90, 50)])
    add("pdf/OK_vizitke_90x50_x2.pdf", [], "Business card, front+back, 90x50 + bleed")

    pdf("pdf/no_bleed_A4.pdf", [A4], bleed=False)
    add("pdf/no_bleed_A4.pdf", ["no_bleed"], "TrimBox == MediaBox")

    pdf("pdf/rgb_image_A4.pdf", [A4], image=(rgb300, 50, 50))
    add("pdf/rgb_image_A4.pdf", ["rgb_image"], "DeviceRGB raster image")

    pdf("pdf/rgb_vector_A4.pdf", [A4], fill=Color(0.9, 0.2, 0.2))
    add("pdf/rgb_vector_A4.pdf", ["rgb_vector"], "Background filled with DeviceRGB")

    pdf("pdf/lowres_image_A4.pdf", [A4], image=(cmyk_low, 100, 100))
    add("pdf/lowres_image_A4.pdf", ["low_resolution"], "CMYK image at ~72 dpi effective")

    pdf("pdf/font_not_embedded_A4.pdf", [A4], font="Helvetica")
    add("pdf/font_not_embedded_A4.pdf", ["font_not_embedded"], "Base-14 Helvetica, not embedded")

    pdf("pdf/mixed_sizes_A4_A3.pdf", [A4, A3, A4])
    add("pdf/mixed_sizes_A4_A3.pdf", ["mixed_page_sizes"], "Pages: A4, A3, A4")

    pdf("pdf/nonstandard_200x290.pdf", [(200, 290)])
    add("pdf/nonstandard_200x290.pdf", ["nonstandard_size"], "Almost-A4 trim size")

    pdf("pdf/nalepka_CutContour_100x100.pdf", [(100, 100)], spot="CutContour")
    add("pdf/nalepka_CutContour_100x100.pdf", ["spot_color:CutContour"],
        "Sticker with CutContour spot stroke: should route to the cutter")

    src = pdf("pdf/encrypted_A4.pdf", [A4])
    with pikepdf.open(src, allow_overwriting_input=True) as p:
        p.save(src, encryption=pikepdf.Encryption(user="geslo", owner="owner"))
    add("pdf/encrypted_A4.pdf", ["encrypted"], "User password 'geslo'")

    good = (OUT / "pdf/OK_A4_bleed3mm_CMYK.pdf").read_bytes()
    (OUT / "pdf/corrupt_truncated.pdf").write_bytes(good[: len(good) // 2])
    add("pdf/corrupt_truncated.pdf", ["corrupt"], "First half of a valid PDF (interrupted upload). NOTE: qpdf/pikepdf silently repair-open it - check for trailing %EOF / pdf.check() warnings")

    (OUT / "pdf/empty.pdf").write_bytes(b"")
    add("pdf/empty.pdf", ["empty"], "0 bytes")

    shutil.copy(rgb300, OUT / "pdf/actually_a_jpeg.pdf")
    add("pdf/actually_a_jpeg.pdf", ["wrong_type"], "JPEG data with a .pdf extension")

    # --- raster ------------------------------------------------------------
    (OUT / "raster").mkdir()
    Image.new("RGB", (800, 600), (230, 120, 30)).save(OUT / "raster/foto_rgb_72dpi.jpg", dpi=(72, 72))
    add("raster/foto_rgb_72dpi.jpg", ["rgb_image", "low_resolution"], "800x600 RGB, 72 dpi")
    Image.new("CMYK", (2953, 1181), (0, 80, 200, 0)).save(
        OUT / "raster/banner_250x100_cmyk_300dpi.tif", dpi=(300, 300), compression="tiff_lzw")
    add("raster/banner_250x100_cmyk_300dpi.tif", [], "250x100 mm CMYK at 300 dpi")

    # --- file naming edge cases ---------------------------------------------
    (OUT / "names").mkdir()
    nfc = unicodedata.normalize("NFC", "Plakat čšž ĆĐ – končna (2).pdf")
    shutil.copy(OUT / "pdf/OK_A4_bleed3mm_CMYK.pdf", OUT / "names" / nfc)
    add(f"names/{nfc}", [], "Slovenian diacritics, en dash, spaces, parentheses (NFC, as Windows sends)")
    nfd = unicodedata.normalize("NFD", "Letak_Šentjur_café.pdf")
    shutil.copy(OUT / "pdf/OK_A4_bleed3mm_CMYK.pdf", OUT / "names" / nfd)
    add(f"names/{nfd}", ["unicode_nfd"], "Decomposed unicode, as macOS clients send it")
    for n in ("Letak.pdf", "letak.pdf"):
        shutil.copy(OUT / "pdf/OK_A4_bleed3mm_CMYK.pdf", OUT / "names" / n)
        add(f"names/{n}", ["case_collision"],
            "Distinct on ext4; COLLIDE on a TrueNAS SMB dataset (case-insensitive)")
    long = "Narocilo_" + "zelo_dolgo_ime_datoteke_" * 9 + "konec.pdf"
    shutil.copy(OUT / "pdf/OK_A4_bleed3mm_CMYK.pdf", OUT / "names" / long)
    add(f"names/{long}", ["long_name"], f"{len(long)} chars; full path may exceed Windows MAX_PATH")

    # --- junk that clients drag along ---------------------------------------
    (OUT / "junk").mkdir()
    for n, data in {".DS_Store": b"\0\0\0\1Bud1", "._Plakat.pdf": b"\0\5\x16\7AppleDouble",
                    "Thumbs.db": b"\xd0\xcf\x11\xe0", "desktop.ini": b"[.ShellClassInfo]\r\n",
                    "~$narocilo.docx": b"\x06owner"}.items():
        (OUT / "junk" / n).write_bytes(data)
        add(f"junk/{n}", ["junk"], "OS/Office artefact, should be ignored")

    shutil.rmtree(TMP)
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    print(f"{len(manifest)} fixtures -> {OUT}")


if __name__ == "__main__":
    os.umask(0o022)
    main()
