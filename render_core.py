"""Kita calendar renderer (adapted from render_cal.py of cal-gen): A3 portrait, top half artwork, bottom half month grid.

render_pdf() takes the project data as a dict and returns PDF bytes. It runs in CPython and in Pyodide.
Artwork folders under img_root: cover/ (1 image) and 01_januar ... 12_dezember (first 4 images, alphabetical).
"""
import calendar
import io
import json
import math
import os
import random
from datetime import date, timedelta

from PIL import Image, ImageOps
from reportlab import rl_config
from reportlab.lib.colors import HexColor, white
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

rl_config.useA85 = 0  # ASCII85 for image streams is pure Python (very slow, +25 % size); binary streams are valid PDF

MM = 72 / 25.4
PAGE_W, PAGE_H = 297 * MM, 420 * MM  # final (trimmed) size, DIN A3
BLEED = 3 * MM  # SAXOPRINT Monatskalender: data size 303 x 426 mm, edge-to-edge content runs into this
BINDING = 20 * MM  # SAXOPRINT: keep content this far from the Wire-O binding at the top edge
PHOTO_W, PHOTO_H = 105 * MM, 70 * MM  # month photo size on the page
PHOTO_ASPECT = PHOTO_W / PHOTO_H
COVER_W, COVER_H = PAGE_W + 2 * BLEED, PAGE_H / 2 + BLEED  # cover image incl. bleed
COVER_ASPECT = COVER_W / COVER_H
JPEG_QUALITY = 88  # quality of the photos embedded in the PDF
PHOTO_LAYOUTS = {}  # hand-placed photos per month (set by render_pdf)
PHOTO_FRAME = True  # white frame around the month photos (set by render_pdf)
PHOTO_FRAME_COLOR = white  # (set by render_pdf)
PREVIEW = False  # fast, low resolution rendering for the editor preview (set by render_pdf)
DEFAULT_PRINT = {"bleed_mm": 3, "binding_mm": 20, "jpeg_quality": 88, "min_dpi": 150}  # min_dpi is only used by the editor


def set_print(p):
    """Apply the print settings (missing keys use DEFAULT_PRINT): bleed, Wire-O clearance and photo JPEG quality."""
    global BLEED, BINDING, COVER_W, COVER_H, COVER_ASPECT, JPEG_QUALITY
    p = {**DEFAULT_PRINT, **(p or {})}
    BLEED, BINDING, JPEG_QUALITY = p["bleed_mm"] * MM, p["binding_mm"] * MM, int(p["jpeg_quality"])
    COVER_W, COVER_H = PAGE_W + 2 * BLEED, PAGE_H / 2 + BLEED
    COVER_ASPECT = COVER_W / COVER_H

MONTHS = ["JANUAR", "FEBRUAR", "MÄRZ", "APRIL", "MAI", "JUNI", "JULI", "AUGUST",
          "SEPTEMBER", "OKTOBER", "NOVEMBER", "DEZEMBER"]
WEEKDAYS = ["MONTAG", "DIENSTAG", "MITTWOCH", "DONNERSTAG", "FREITAG", "SAMSTAG", "SONNTAG"]
# weekday column colours (as in the example): Mo orange, Di yellow, Mi green, Do blue, Fr red, Sa/So grey
COL = ["#EE8A1E", "#F7D21E", "#7FB36B", "#3B7FC4", "#D1353A", "#8E8E8E", "#8E8E8E"]

# day bubble colours: Kita closing day grey-blue, public holiday orange-red, other notable day blue
BUBBLE = {"kita": "#D3D9E3", "holiday": "#F5A98A", "other": "#B3D0F0"}
DEFAULT_COLORS = {"weekdays": list(COL), "bubbles": dict(BUBBLE)}


def set_colors(colors):
    """Weekday column colours (Mo..So, also the letters of the title) and day bubble colours; edited in place."""
    COL[:] = colors["weekdays"]
    BUBBLE.update(colors["bubbles"])

SEASONS = {}  # season: (label, main colour, dark colour, light background); filled from the scenes by set_scenes()
SCENES = {}


def set_scenes(scenes):
    """Make `scenes` (see default_scenes.json) the active season backgrounds and colours."""
    SCENES.clear()
    SCENES.update(scenes)
    for name, sc in scenes["seasons"].items():
        SEASONS[name] = (sc["label"], sc["main"], sc["dark"], sc["light"])


with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "default_scenes.json"), encoding="utf-8") as _f:
    DEFAULT_SCENES = json.load(_f)
set_scenes(DEFAULT_SCENES)


# astronomical season starts (month, day); approximate fixed dates, fine for a wall calendar
SEASON_STARTS = [((3, 20), "spring"), ((6, 21), "summer"), ((9, 23), "autumn"), ((12, 21), "winter")]


def season_on(d):
    cur = "winter"
    for (m, day), name in SEASON_STARTS:
        if (d.month, d.day) >= (m, day):
            cur = name
    return cur


def season_spans(year, month):
    """Seasons present in a month, in order, plus the main one (most days)."""
    days = {}
    for n in range(1, calendar.monthrange(year, month)[1] + 1):
        days.setdefault(season_on(date(year, month, n)), 0)
        days[season_on(date(year, month, n))] += 1
    return list(days), max(days, key=days.get)


def easter(year):
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = (h + l - 7 * m + 114) % 31 + 1
    return date(year, month, day)


HERE = os.path.dirname(os.path.abspath(__file__))
BG_ROOT = ""  # folder with uploaded season backgrounds (<season>.jpg), set by render_pdf
IMG = {"images": {}}  # img.json content of the project being rendered (set by render_pdf)


def resolve_year(value):
    """calendar.json year: a number, or "next" (the default) = the year after the current one."""
    return date.today().year + 1 if value in (None, "next") else int(value)


def img_settings():
    """img.json content of the project being rendered."""
    return IMG


def rule_date(year, rule):
    """Resolve one date rule of common_holiday.json to a date in `year`."""
    if "fixed" in rule:
        m, d = rule["fixed"].split("-")
        if (int(m), int(d)) == (2, 29) and not calendar.isleap(year):
            return date(year, 2, 28)  # yearly 29 Feb: 28 Feb in other years
        return date(year, int(m), int(d))
    if "date" in rule:  # a single concrete date, e.g. fetched from the internet; see events_for
        return date.fromisoformat(rule["date"])
    if "easter" in rule:
        return easter(year) + timedelta(days=rule["easter"])
    if "nth_weekday" in rule:
        month, wd, n = rule["nth_weekday"]
        first = date(year, month, 1)
        return first + timedelta(days=(wd - first.weekday()) % 7 + 7 * (n - 1))
    if "advent" in rule:  # 4th Advent = last Sunday before Dec 25
        xmas = date(year, 12, 25)
        adv4 = xmas - timedelta(days=(xmas.weekday() + 1) % 7 or 7)
        return adv4 - timedelta(days=7 * (4 - rule["advent"]))
    raise ValueError(f"unknown date rule: {rule}")


def events_for(year, holidays, closing_days):
    """{date: [(text, kind)]} with kind kita | holiday | other, from the holiday rules and the closing days."""
    ev = {}
    for rule in holidays:
        if rule.get("off"):
            continue  # switched off in the editor
        if "date" in rule and not rule["date"].startswith(f"{year}-"):
            continue  # dated entries only apply to their own year
        ev.setdefault(rule_date(year, rule), []).append((rule["name"], "holiday" if rule["holiday"] else "other"))
    for item in closing_days:
        start = date.fromisoformat(item.get("from", item.get("date")))
        end = date.fromisoformat(item.get("to", item.get("date")))
        for n in range((end - start).days + 1):
            ev.setdefault(start + timedelta(days=n), []).insert(0, (item["name"], "kita"))  # first = bottom bubble
    for d, items in ev.items():  # the Kita is closed on public holidays that fall on a weekday
        if d.weekday() < 5 and any(k == "holiday" for _, k in items) and not any(k == "kita" for _, k in items):
            items.insert(0, ("Kita zu", "kita"))
    return ev


# ---------------------------------------------------------------- placeholder art
def hexc(c):
    return HexColor(c)


def cloud(c, x, y, s, col="#FFFFFF"):
    c.setFillColor(hexc(col))
    for dx, dy, r in [(0, 0, 1), (1.0, 0.25, 1.3), (2.1, 0, 1.1), (1.0, -0.2, 1.1)]:
        c.circle(x + dx * s, y + dy * s, r * s, stroke=0, fill=1)


def tree(c, x, y, h, crown, trunk="#7A4B25", style="round"):
    c.setFillColor(hexc(trunk))
    c.rect(x - h * 0.05, y, h * 0.1, h * 0.45, stroke=0, fill=1)
    c.setFillColor(hexc(crown))
    if style == "round":
        c.circle(x, y + h * 0.62, h * 0.34, stroke=0, fill=1)
        c.circle(x - h * 0.2, y + h * 0.5, h * 0.22, stroke=0, fill=1)
        c.circle(x + h * 0.2, y + h * 0.5, h * 0.22, stroke=0, fill=1)
    else:  # fir
        for i in range(3):
            w = h * (0.32 - i * 0.07)
            yy = y + h * (0.3 + i * 0.22)
            p = c.beginPath()
            p.moveTo(x - w, yy)
            p.lineTo(x + w, yy)
            p.lineTo(x, yy + h * 0.32)
            p.close()
            c.drawPath(p, stroke=0, fill=1)


def flower(c, x, y, r, petal, centre="#FFD43B"):
    c.setFillColor(hexc(petal))
    for i in range(6):
        a = i * math.pi / 3
        c.circle(x + math.cos(a) * r, y + math.sin(a) * r, r * 0.65, stroke=0, fill=1)
    c.setFillColor(hexc(centre))
    c.circle(x, y, r * 0.6, stroke=0, fill=1)


def sun(c, x, y, r):
    c.setStrokeColor(hexc("#FFC400"))
    c.setLineWidth(r * 0.14)
    for i in range(14):
        a = i * 2 * math.pi / 14
        c.line(x + math.cos(a) * r * 1.25, y + math.sin(a) * r * 1.25,
               x + math.cos(a) * r * 1.7, y + math.sin(a) * r * 1.7)
    c.setFillColor(hexc("#FFD43B"))
    c.circle(x, y, r, stroke=0, fill=1)


def leaf(c, x, y, s, col, rot):
    c.saveState()
    c.translate(x, y)
    c.rotate(rot)
    c.setFillColor(hexc(col))
    c.ellipse(-s, -s * 0.55, s, s * 0.55, stroke=0, fill=1)
    c.setStrokeColor(hexc("#00000030"))
    c.setLineWidth(1)
    c.line(-s, 0, s, 0)
    c.restoreState()


def snowflake(c, x, y, r):
    c.setStrokeColor(white)
    c.setLineWidth(r * 0.14)
    for i in range(3):
        a = i * math.pi / 3
        c.line(x - math.cos(a) * r, y - math.sin(a) * r, x + math.cos(a) * r, y + math.sin(a) * r)


# ---------------------------------------------------------------- background patterns (ported from fam-cal-gen)
# Each draws into (0, 0, w, h); u = one millimetre times the chosen size. Colour and opacity are already set.
def _grid(w, h, dx, dy, stagger=0.0):
    """(row, column, x, y) of a grid that overhangs the area by one cell on each side."""
    for r in range(-1, int(h / dy) + 2):
        for i in range(-1, int(w / dx) + 2):
            yield r, i, i * dx + (r % 2) * stagger, r * dy


def _polygon(c, pts, stroke=0, fill=1):
    p = c.beginPath()
    p.moveTo(*pts[0])
    for pt in pts[1:]:
        p.lineTo(*pt)
    p.close()
    c.drawPath(p, stroke=stroke, fill=fill)


def _twigs(c, w, h, u, rnd):
    c.setLineWidth(0.7 * u)
    c.setLineCap(1)
    for _, _, x, y in _grid(w, h, 36 * u, 40 * u, 18 * u):
        c.saveState()
        c.translate(x + rnd.uniform(-5, 5) * u, y + rnd.uniform(-5, 5) * u)
        c.rotate(rnd.uniform(-60, 60))
        c.line(0, -11 * u, 0, 9 * u)
        for k, ly in enumerate((-7, -3, 1, 5, 9)):
            c.saveState()
            c.translate(0, ly * u)
            c.rotate(90 if ly == 9 else (38 if k % 2 else 142))
            c.ellipse(1 * u, -1.6 * u, 8 * u, 1.6 * u, stroke=0, fill=1)
            c.restoreState()
        c.restoreState()


def _dots(c, w, h, u, rnd):
    for _, _, x, y in _grid(w, h, 14 * u, 12 * u, 7 * u):
        c.circle(x, y, 2.4 * u, stroke=0, fill=1)


def _stripes(c, w, h, u, rnd):
    step = 18 * u
    x = -h
    while x < w:
        _polygon(c, [(x, 0), (x + 7 * u, 0), (x + 7 * u + h, h), (x + h, h)])
        x += step


def _zigzag(c, w, h, u, rnd):
    c.setLineWidth(3.5 * u)
    step, y = 10 * u, 0
    while y < h + 16 * u:
        p = c.beginPath()
        p.moveTo(-step, y)
        for i in range(int(w / step) + 3):
            p.lineTo(i * step, y + (8 * u if i % 2 == 0 else 0))
        c.drawPath(p, stroke=1, fill=0)
        y += 18 * u


def _triangles(c, w, h, u, rnd):
    a, th = 22 * u, 19 * u
    for r, i, x, y in _grid(w, h, a, th, a / 2):
        if rnd.random() < 0.55:
            _polygon(c, [(x, y), (x + a, y), (x + a / 2, y + th)])
        if rnd.random() < 0.2:
            _polygon(c, [(x + a / 2, y + th), (x + a * 1.5, y + th), (x + a, y)])


def _honeycomb(c, w, h, u, rnd):
    r = 11 * u
    c.setLineWidth(1 * u)
    for _, _, x, y in _grid(w, h, r * math.sqrt(3), r * 1.5, r * math.sqrt(3) / 2):
        _polygon(c, [(x + r * math.cos(math.radians(60 * k + 30)), y + r * math.sin(math.radians(60 * k + 30))) for k in range(6)], stroke=1, fill=0)


def _waves(c, w, h, u, rnd):
    c.setLineWidth(1.6 * u)
    y = 0
    while y < h + 12 * u:
        p = c.beginPath()
        p.moveTo(-2 * u, y)
        x = -2 * u
        while x < w + 2 * u:
            x += 2 * u
            p.lineTo(x, y + 4 * u * math.sin(x / (32 * u) * 2 * math.pi))
        c.drawPath(p, stroke=1, fill=0)
        y += 12 * u


def _fans(c, w, h, u, rnd):
    r = 13 * u
    c.setLineWidth(1 * u)
    for _, _, x, y in _grid(w, h, 2 * r, r, r):
        for k in (1.0, 0.68, 0.36):
            c.arc(x - r * k, y - r * k, x + r * k, y + r * k, 0, 180)


def _diamonds(c, w, h, u, rnd):
    dw, dh = 9 * u, 13 * u
    for _, _, x, y in _grid(w, h, 24 * u, 17 * u, 12 * u):
        _polygon(c, [(x - dw / 2, y), (x, y + dh / 2), (x + dw / 2, y), (x, y - dh / 2)])


def _terrazzo(c, w, h, u, rnd):
    for _, _, x, y in _grid(w, h, 15 * u, 15 * u):
        cx, cy, start = x + rnd.uniform(-6, 6) * u, y + rnd.uniform(-6, 6) * u, rnd.uniform(0, math.tau)
        n = rnd.choice((3, 4, 5))
        pts = []
        for k in range(n):
            a, d = start + k * math.tau / n, rnd.uniform(1.5, 4.8) * u
            pts.append((cx + d * math.cos(a), cy + d * math.sin(a)))
        _polygon(c, pts)


PATTERNS = {"none": None, "twigs": _twigs, "dots": _dots, "stripes": _stripes, "zigzag": _zigzag, "triangles": _triangles,
            "honeycomb": _honeycomb, "waves": _waves, "fans": _fans, "diamonds": _diamonds, "terrazzo": _terrazzo}


def bg_instance(month, season):
    """The object holding the background image/pattern/frame colour override for this month, at whatever
    granularity (season/month/year) SCENES["scope"] chooses. Scene colours (sky/ground/...) stay per-season
    regardless and are not read from here."""
    scope = SCENES.get("scope", "season")
    if scope == "year":
        return SCENES.get("bg_year") or {}, os.path.join(BG_ROOT, "year.jpg")
    if scope == "month":
        mk = f"{month:02d}"
        return (SCENES.get("bg_months") or {}).get(mk) or {}, os.path.join(BG_ROOT, f"month_{mk}.jpg")
    return SCENES["seasons"][season], os.path.join(BG_ROOT, f"{season}.jpg")


def frame_color_for(month=None, season=None):
    """Photo frame colour of a month page; without arguments that of the cover. Mirrored by frameColor() in src/photos/layout.js."""
    if month is None:
        own = SCENES.get("cover_frame_color") or (SCENES.get("scope") == "year" and (SCENES.get("bg_year") or {}).get("frame_color"))
    else:
        own = bg_instance(month, season)[0].get("frame_color")
    return hexc(own) if own else PHOTO_FRAME_COLOR


def draw_art(c, month, x, y, w, h, season, gh=0.35):
    """Improvised scene per month, clipped into the rectangle (x, y, w, h).

    gh: ground height as a fraction of h. Trees are always rooted in the ground."""
    k = gh / 0.35  # scale for trees and ground decoration
    sc = SCENES["seasons"][season]
    inst, bg = bg_instance(month, season)
    # no explicit mode (older saved projects): infer it the old way, from which field is actually set
    mode = SCENES.get("mode") or ("image" if inst.get("image") else "pattern" if inst.get("pattern", "none") != "none" else "scene")
    rnd = random.Random(month * 7919 if sc.get("seed") is None else sc["seed"])
    c.saveState()
    p = c.beginPath()
    p.rect(x, y, w, h)
    c.clipPath(p, stroke=0, fill=0)
    if mode == "image" and inst.get("image") and os.path.exists(bg):  # an uploaded background replaces the drawn scene
        draw_pil(c, load_crop(bg, w / h, 1800, inst.get("crop") or {}), x, y, w, h)  # crop: rotate/zoom/offset like photos
        c.restoreState()
        return
    if mode == "pattern" and inst.get("pattern") and inst["pattern"] != "none":  # a repeating pattern replaces the drawn scene
        c.setFillColor(hexc(inst.get("pattern_base", "#F1E2C6")))
        c.rect(x, y, w, h, stroke=0, fill=1)
        if PATTERNS.get(inst["pattern"]):
            c.translate(x, y)
            c.setFillColor(hexc(inst.get("pattern_color", "#D2A35C")))
            c.setStrokeColor(hexc(inst.get("pattern_color", "#D2A35C")))
            c.setFillAlpha(inst.get("pattern_opacity", 0.5))
            c.setStrokeAlpha(inst.get("pattern_opacity", 0.5))
            PATTERNS[inst["pattern"]](c, w, h, MM * inst.get("pattern_scale", 1.0), random.Random(7))
        c.restoreState()
        return
    sky, ground = sc["sky"], sc["ground"]
    c.setFillColor(hexc(sky))
    c.rect(x, y, w, h, stroke=0, fill=1)
    c.translate(x, y)

    for i in range(sc["clouds"]):
        cloud(c, rnd.uniform(0.05, 0.9) * w, h * rnd.uniform(0.72, 0.92), h * 0.03)
    if sc["sun"]:
        sun(c, w * 0.85, h * 0.8, h * 0.07)

    # hills
    c.setFillColor(hexc(ground))
    hill = c.beginPath()
    hill.moveTo(0, 0)
    hill.lineTo(0, h * gh)
    for i in range(0, 101):
        t = i / 100
        hill.lineTo(t * w, h * (gh + 0.07 * k * math.sin(t * 7 + month)))
    hill.lineTo(w, 0)
    hill.close()
    c.drawPath(hill, stroke=0, fill=1)

    # trees
    crowns = sc["crowns"]
    for i in range(7):
        tx = w * (0.08 + i * 0.14) + rnd.uniform(-20, 20)
        th = h * rnd.uniform(0.35, 0.5) * (0.6 + 0.4 * k)
        col = rnd.choice(crowns) if len(crowns) > 1 else crowns[0]
        tree(c, tx, h * (gh - 0.13 * k + rnd.uniform(0, 0.05 * k)), th, col, style=sc["tree_style"])

    # foreground decoration
    n, cols = sc["decoration_count"], sc["decoration_colors"]
    if sc["decoration"] == "flowers":
        for i in range(n):
            flower(c, rnd.uniform(0, w), rnd.uniform(0, h * 0.2 * k), h * (0.012 if season == "spring" else 0.015),
                   rnd.choice(cols), sc["decoration_centre"])
    elif sc["decoration"] == "leaves":
        for i in range(n):
            leaf(c, rnd.uniform(0, w), rnd.uniform(0, h * 0.9), h * 0.016, rnd.choice(cols), rnd.uniform(0, 360))
    else:
        for i in range(n):
            snowflake(c, rnd.uniform(0, w), rnd.uniform(0, h), h * rnd.uniform(0.008, 0.02))
    c.restoreState()


def image_adjust(path):
    """Rotation, zoom and crop offsets for one image from img.json (key: folder/filename)."""
    key = "/".join(os.path.normpath(path).split(os.sep)[-2:])
    return img_settings()["images"].get(key, {})


def crop_box(iw, ih, aspect, zoom=1, off_x=0, off_y=0):
    """Visible part (left, top, right, bottom) of an iw x ih image shown in a frame of `aspect`.

    zoom 1 = the frame is filled with the largest possible part of the image, larger = closer.
    off_x / off_y: -1 = left / top edge, 0 = centre, 1 = right / bottom edge."""
    if iw / ih > aspect:
        vw, vh = ih * aspect, ih
    else:
        vw, vh = iw, iw / aspect
    vw, vh = vw / zoom, vh / zoom
    left = (iw - vw) / 2 * (1 + off_x)
    top = (ih - vh) / 2 * (1 + off_y)
    return left, top, left + vw, top + vh


def load_crop(path, aspect, max_px=1800, adjust=None):
    """The image cropped to `aspect` as a PIL image (img.json settings applied), at most max_px wide/high."""
    a = image_adjust(path) if adjust is None else adjust
    if PREVIEW:
        max_px = min(max_px, 700 if max_px <= 1800 else 1400)
    img = Image.open(path)
    if PREVIEW:
        img.draft("RGB", (max_px, max_px))  # JPEG: decode at a reduced size, much faster
    pil = ImageOps.exif_transpose(img).convert("RGB")  # honour camera rotation
    if a.get("rotate"):
        pil = pil.rotate(-a["rotate"], expand=True)  # img.json: clockwise
    box = crop_box(*pil.size, aspect, a.get("zoom", 1), a.get("offset_x", 0), a.get("offset_y", 0))
    pil = pil.crop(tuple(round(v) for v in box))
    if a.get("flip_h"):
        pil = ImageOps.mirror(pil)
    if a.get("flip_v"):
        pil = ImageOps.flip(pil)
    pil.thumbnail((max_px, max_px), Image.LANCZOS)  # keep the PDF small
    return pil


def draw_pil(c, pil, x, y, w, h):
    buf = io.BytesIO()
    pil.save(buf, "JPEG", quality=JPEG_QUALITY)  # embedded as JPEG, not raw pixels
    buf.seek(0)
    c.drawImage(ImageReader(buf), x, y, w, h)


def draw_artwork(c, path, x, y, w, h, max_px=1800, adjust=None):
    """Draw the image cropped to fill (x, y, w, h). adjust: dict from img.json (default: by path)."""
    draw_pil(c, load_crop(path, w / h, max_px, adjust), x, y, w, h)


def month_dir(month):
    return f"{month:02d}_{MONTHS[month - 1].lower().replace('ä', 'ae')}"


def images_in(art_dir, folder, limit):
    """Enabled image files in <art_dir>/<folder>, alphabetical, at most `limit`."""
    d = os.path.join(art_dir, folder)
    if not os.path.isdir(d):
        return []
    files = sorted(f for f in os.listdir(d) if f.lower().endswith((".png", ".jpg", ".jpeg")))
    off = img_settings()["images"]
    files = [f for f in files if not off.get(f"{folder}/{f}", {}).get("disabled")]  # disabled in the editor
    return [os.path.join(d, f) for f in files[:limit]]


GAP = 6  # mm between photos
ROWS = {1: [1], 2: [2], 3: [2, 1], 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [4, 3], 8: [4, 4]}  # photos per row, top row first
TILT = [2.0, -2.5, -1.5, 2.5, 1.5, -2.0, 2.0, -1.5, 1.5, -2.5, 2.5, -2.0]  # degrees, counter-clockwise (framed photos only)
CLASSIC = [(0.27, 0.68, 2.0), (0.73, 0.69, -2.5), (0.27, 0.255, -1.5), (0.73, 0.245, 2.5)]  # 4 framed photos: centre fractions + tilt


def _custom_boxes(n, framed, custom):
    """Boxes from hand-placed photos [{cx, cy, pw, rot, ph?}] (mm from the bottom left of the artwork half; centre of the frame), or None when unusable."""
    if not isinstance(custom, list) or len(custom) != n:
        return None
    out = []
    for c in custom:
        try:
            cx, cy, pw, rot = float(c["cx"]), float(c["cy"]), float(c["pw"]), float(c.get("rot", 0))
        except (TypeError, ValueError, KeyError, AttributeError):
            return None
        if not (10 <= pw <= 400 and -45 <= rot <= 45):
            return None
        ph = pw * 1.5 if c.get("portrait") is True else pw / 1.5
        if "ph" in c:  # a template cell: any shape, the photo is cropped to it
            try:
                ph = float(c["ph"])
            except (TypeError, ValueError):
                return None
            if not 5 <= ph <= 500:
                return None
        side, top, bot = (4, 5.5, 10) if framed else (0, 0, 0)
        w, h = pw + 2 * side, ph + top + bot
        out.append({"x": cx - w / 2, "y": cy - h / 2,
                    "w": w, "h": h, "pw": pw, "ph": ph, "side": side, "top": top, "bot": bot, "rot": rot})
    return out


def _photo_layout_many(n, framed, area_w, area_h):
    """9..12 photos: no hand-picked row counts beyond 8 (ROWS), so the row count that fits the biggest photos wins."""
    band_x, band_w = 12, area_w - 24
    band_y, band_h = 7, area_h - 27
    best = None
    for nrows in range(1, n + 1):
        cols = math.ceil(n / nrows)
        k = 1 if cols <= 3 else 0.7
        side, top, bot = (4 * k, 5.5 * k, 10 * k) if framed else (0, 0, 0)
        pw = min((band_w - (cols - 1) * GAP) / cols - 2 * side, ((band_h - (nrows - 1) * GAP) / nrows - top - bot) * 1.5, 190)
        if best is None or pw > best[0]:
            best = (pw, nrows, side, top, bot)
    pw, nrows, side, top, bot = best
    ph = pw / 1.5
    fw, fh = pw + 2 * side, ph + top + bot
    y_top = band_y + band_h - (band_h - (nrows * fh + (nrows - 1) * GAP)) / 2
    out = []
    for r in range(nrows):
        count = n // nrows + (1 if r < n % nrows else 0)
        x0 = band_x + (band_w - (count * fw + (count - 1) * GAP)) / 2
        for j in range(count):
            out.append({"x": x0 + j * (fw + GAP), "y": y_top - fh - r * (fh + GAP), "w": fw, "h": fh, "pw": pw, "ph": ph,
                        "side": side, "top": top, "bot": bot, "rot": TILT[len(out)] if framed else 0})
    return out


def photo_layout(n, framed, area_w, area_h, custom=None):
    """Where n (1..12) photos of 3:2 go in an area_w x area_h mm artwork zone (origin bottom left).

    Returns one dict per photo: x, y, w, h = the frame (the photo itself when unframed) in mm, pw, ph = the photo,
    side, top, bot = frame borders, rot = tilt. Photos keep 7 mm from the bottom (season stripe) and 20 mm from the top
    (Wire-O binding); the arrangement is centred in that band. Four framed photos keep the classic 105 mm layout."""
    boxes = _custom_boxes(n, framed, custom)
    if boxes:
        return boxes
    if framed and n == 4:
        pw = PHOTO_W / MM
        ph, side, top, bot = pw / 1.5, 4, 5.5, 10
        return [{"x": area_w * fx - (pw + 2 * side) / 2, "y": area_h * fy - (ph + top + bot) / 2, "w": pw + 2 * side, "h": ph + top + bot,
                 "pw": pw, "ph": ph, "side": side, "top": top, "bot": bot, "rot": rot} for fx, fy, rot in CLASSIC]
    if n not in ROWS:
        return _photo_layout_many(n, framed, area_w, area_h)
    rows = ROWS[n]
    cols, nrows = max(rows), len(rows)
    k = 1 if cols <= 3 else 0.7  # thinner frame borders for many small photos
    side, top, bot = (4 * k, 5.5 * k, 10 * k) if framed else (0, 0, 0)
    band_x, band_w = 12, area_w - 24
    band_y, band_h = 7, area_h - 27
    pw_w = (band_w - (cols - 1) * GAP) / cols - 2 * side
    pw_h = ((band_h - (nrows - 1) * GAP) / nrows - top - bot) * 1.5
    pw = min(pw_w, pw_h, 190)
    ph = pw / 1.5
    fw, fh = pw + 2 * side, ph + top + bot
    y_top = band_y + band_h - (band_h - (nrows * fh + (nrows - 1) * GAP)) / 2
    out = []
    for r, count in enumerate(rows):
        x0 = band_x + (band_w - (count * fw + (count - 1) * GAP)) / 2
        for j in range(count):
            out.append({"x": x0 + j * (fw + GAP), "y": y_top - fh - r * (fh + GAP), "w": fw, "h": fh, "pw": pw, "ph": ph,
                        "side": side, "top": top, "bot": bot, "rot": TILT[len(out)] if framed else 0})
    return out


def draw_order(custom, n=0):
    """Indices of the photos in drawing order: by z (higher = in front), ties by position; default = slot order."""
    if not isinstance(custom, list):
        return list(range(n))
    def z(i):
        v = custom[i].get("z", i) if isinstance(custom[i], dict) else i
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else i
    return sorted(range(len(custom)), key=lambda i: (z(i), i))


def draw_photos(c, paths, x, y, w, h, framed=True, custom=None, frame_color=None):
    """The photos of a month in the rectangle (x, y, w, h), arranged by photo_layout.

    Framed: slightly tilted prints with a white border and a soft shadow. The tilt of the photo itself is applied with a
    high quality resampling (not by rotating the page), because PDF viewers draw rotated bitmaps with jagged lines. The
    rotated photo is embedded upright with white corners; the frame is big enough to hide them.
    Unframed: straight photos with rounded corners and a soft shadow."""
    frame_color = frame_color or PHOTO_FRAME_COLOR
    boxes = photo_layout(len(paths), framed, w / MM, h / MM, custom)
    order = draw_order(custom, len(paths)) if len(boxes) == len(paths) and _custom_boxes(len(paths), framed, custom) else range(len(paths))
    for path, b in ((paths[i], boxes[i]) for i in order):
        pw, ph, side, top, bot = b["pw"] * MM, b["ph"] * MM, b["side"] * MM, b["top"] * MM, b["bot"] * MM
        fw, fh, rot = b["w"] * MM, b["h"] * MM, b["rot"]
        dy = -fh / 2 + bot + ph / 2                  # photo centre relative to the frame centre
        c.saveState()
        c.translate(x + (b["x"] + b["w"] / 2) * MM, y + (b["y"] + b["h"] / 2) * MM)
        if not framed:
            c.saveState()                                          # soft shadow
            c.setFillColor(HexColor("#000000"))
            c.setFillAlpha(0.18)
            c.roundRect(-fw / 2 + 1.5 * MM, -fh / 2 - 1.5 * MM, fw, fh, 1 * MM, stroke=0, fill=1)
            c.restoreState()
            clip = c.beginPath()
            clip.roundRect(-fw / 2, -fh / 2, fw, fh, 1 * MM)
            c.clipPath(clip, stroke=0, fill=0)
            draw_pil(c, load_crop(path, pw / ph), -fw / 2, -fh / 2, fw, fh)
            c.restoreState()
            continue
        c.saveState()
        c.rotate(rot)
        c.saveState()                                          # soft shadow
        c.setFillColor(HexColor("#000000"))
        c.setFillAlpha(0.18)
        c.roundRect(-fw / 2 + 1.5 * MM, -fh / 2 - 1.5 * MM, fw, fh, 1 * MM, stroke=0, fill=1)
        c.restoreState()
        c.setFillColor(frame_color)
        c.roundRect(-fw / 2, -fh / 2, fw, fh, 1 * MM, stroke=0, fill=1)
        c.restoreState()
        # tilted photo, drawn upright
        pil = load_crop(path, pw / ph)
        frame_rgb = tuple(round(v * 255) for v in (frame_color.red, frame_color.green, frame_color.blue))
        tilted = pil.rotate(rot, resample=Image.BICUBIC, expand=True, fillcolor=frame_rgb)  # corners exposed by the tilt blend into the mat, not a hard white
        k = pw / pil.width                                     # points per pixel
        a = math.radians(rot)
        cx, cy = -dy * math.sin(a), dy * math.cos(a)           # photo centre on the page
        c.saveState()                                          # the upright bitmap's white corners must not show outside the tilted frame
        c.rotate(rot)
        clip = c.beginPath()
        clip.rect(-fw / 2, -fh / 2, fw, fh)
        c.clipPath(clip, stroke=0, fill=0)
        c.rotate(-rot)
        draw_pil(c, tilted, cx - tilted.width * k / 2, cy - tilted.height * k / 2, tilted.width * k, tilted.height * k)
        c.restoreState()
        # a thin vector line in the frame colour along the photo edge smooths it further
        c.rotate(rot)
        c.setStrokeColor(frame_color)
        c.setLineWidth(0.6 * MM)
        c.rect(-pw / 2, -fh / 2 + bot, pw, ph, stroke=1, fill=0)
        c.restoreState()


# ---------------------------------------------------------------- calendar page
# key: (regular file, bold file, handwriting?, size factor for titles)
FONTS = {"sans": ("DejaVuSans", "DejaVuSans-Bold", False, 1.0), "serif": ("DejaVuSerif", "DejaVuSerif-Bold", False, 1.0),
         "quicksand": ("Quicksand-Regular", "Quicksand-Bold", False, 1.05), "patrick": ("PatrickHand-Regular", "PatrickHand-Regular", True, 1.2),
         "pacifico": ("Pacifico-Regular", "Pacifico-Regular", True, 1.0), "greatvibes": ("GreatVibes-Regular", "GreatVibes-Regular", True, 1.5),
         "amatic": ("AmaticSC-Bold", "AmaticSC-Bold", True, 1.45)}


def fonts(key):
    """Register the bundled font family (the browser has no system fonts); returns (regular, bold)."""
    names = FONTS.get(key, FONTS["sans"])[:2]
    for name in names:
        if name not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(name, os.path.join(HERE, "fonts", name + ".ttf")))
    return names


def title_font(key):
    """(bold font, size factor, case transform) for headline text: the kita name and the month/year header."""
    _, _, script, factor = FONTS.get(key, FONTS["sans"])
    return fonts(key)[1], factor, (lambda t: t.title()) if script else (lambda t: t.upper())


def fit_size(c, text, font, size, scale, width):
    """size * scale, or less if the text would be wider than width."""
    return min(size * scale, max(3, size * width / max(1, c.stringWidth(text, font, size))))


def tally(c, x, y, n, col, h):
    """Tally marks in groups of five, as on the example page."""
    c.setStrokeColor(hexc(col))
    c.setLineWidth(h * 0.18)
    c.setLineCap(1)
    for i in range(n):
        gx = x + (i // 5) * h * 2.6 + (i % 5) * h * 0.4  # clear gap between groups of five
        c.line(gx, y, gx, y + h)
    return x + (n - 1) // 5 * h * 2.6 + ((n - 1) % 5) * h * 0.4


def draw_badge(c, bx, by, bw, bh, season, month, f_bold):
    label, col = SEASONS[season][0], SEASONS[season][1]
    c.setFillColor(hexc(col))
    c.roundRect(bx, by, bw, bh, 2 * MM, stroke=0, fill=1)
    c.setFillColor(white)
    c.roundRect(bx + 3 * MM, by + 9 * MM, bw - 6 * MM, bh - 12 * MM, 1.5 * MM, stroke=0, fill=1)
    c.saveState()
    c.translate(bx + 3 * MM, by + 9 * MM)
    mini = c.beginPath()
    mini.rect(0, 0, bw - 6 * MM, bh - 12 * MM)
    c.clipPath(mini, stroke=0, fill=0)
    draw_art(c, month, 0, 0, bw - 6 * MM, bh - 12 * MM, season)
    c.restoreState()
    c.setFillColor(white)
    c.setFont(f_bold, 11)
    c.drawCentredString(bx + bw / 2, by + 3 * MM, label)


def draw_cover(c, year, name, art_dir, f_reg, f_bold, title_key, title_scale=1):
    art_h = PAGE_H / 2
    c.setFillColor(hexc(SCENES["cover_bg"]))
    c.rect(-BLEED, -BLEED, PAGE_W + 2 * BLEED, PAGE_H + 2 * BLEED, stroke=0, fill=1)
    photos = images_in(art_dir, "cover", 12)
    if photos:  # same arrangement as a month page, within the safe (non-bleed) part of the art area
        draw_photos(c, photos, 0, PAGE_H - art_h, PAGE_W, art_h, PHOTO_FRAME, PHOTO_LAYOUTS.get("cover"), frame_color_for())
    elif SCENES["cover_uses_scenes"]:  # no cover photo: four seasons side by side
        order = [("spring", 4), ("summer", 7), ("autumn", 10), ("winter", 1)]
        sw = PAGE_W / 4
        for i, (sn, m) in enumerate(order):
            x0 = i * sw - (BLEED if i == 0 else 0)  # outer columns run into the bleed
            w = sw + (BLEED if i in (0, 3) else 0)
            draw_art(c, m, x0, PAGE_H - art_h, w, art_h + BLEED, sn)
            c.setFillColor(hexc(SEASONS[sn][1]))
            c.rect(x0, PAGE_H - art_h - 3 * MM, w, 3 * MM, stroke=0, fill=1)

    # title
    f_title, factor, case = title_font(title_key)
    c.setFillColor(hexc("#2B2B2B"))
    c.setFont(f_title, fit_size(c, case(name), f_title, 30 * factor, title_scale, PAGE_W - 24 * MM))
    c.drawCentredString(PAGE_W / 2, PAGE_H - art_h - 28 * MM, case(name))
    title = "KALENDER"
    size = fit_size(c, title, f_title, 78 * factor, title_scale, PAGE_W - 24 * MM)
    c.setFont(f_title, size)
    tw = c.stringWidth(title, f_title, size)
    sx = (PAGE_W - tw) / 2
    cx = sx
    for i, ch in enumerate(title):  # letters in weekday colours
        c.setFillColor(hexc(COL[i % 5]))
        c.drawString(cx, PAGE_H - art_h - 65 * MM, ch)
        cx += c.stringWidth(ch, f_title, size)
    c.setFillColor(hexc("#2B2B2B"))
    c.setFont(f_title, 64 * factor * title_scale)
    c.drawCentredString(PAGE_W / 2, PAGE_H - art_h - 95 * MM, str(year))

    # four season badges
    if SCENES.get("cover_badges", True):
        bw, bh = 52 * MM, 42 * MM
        gap = (PAGE_W - 4 * bw) / 5
        for i, (sn, m) in enumerate([("spring", 4), ("summer", 7), ("autumn", 10), ("winter", 1)]):
            draw_badge(c, gap + i * (bw + gap), 20 * MM, bw, bh, sn, m, f_bold)


def draw_page(c, year, month, ev, art_dir, f_reg, f_bold, title_key, title_scale=1, text_scale=1):
    seasons, season = season_spans(year, month)  # background etc. follow the main season
    s_label, s_col, s_dark, s_bg = SEASONS[season]
    c.setFillColor(hexc(s_bg))
    c.rect(-BLEED, -BLEED, PAGE_W + 2 * BLEED, PAGE_H + 2 * BLEED, stroke=0, fill=1)

    # top half: artwork
    art_h = PAGE_H / 2
    photos = images_in(art_dir, month_dir(month), 12)
    if photos:  # generated scene as backdrop, low ground so the trees stay rooted next to the photos
        draw_art(c, month, -BLEED, PAGE_H - art_h, PAGE_W + 2 * BLEED, art_h + BLEED, season, gh=0.14)
        draw_photos(c, photos, 0, PAGE_H - art_h, PAGE_W, art_h - (BINDING - 20 * MM), PHOTO_FRAME, PHOTO_LAYOUTS.get(f"{month:02d}"), frame_color_for(month, season))  # 20 mm = the layout's own clearance
    else:  # no photos yet: generated illustration
        draw_art(c, month, -BLEED, PAGE_H - art_h, PAGE_W + 2 * BLEED, art_h + BLEED, season)
    c.setFillColor(hexc(s_col))
    c.rect(-BLEED, PAGE_H - art_h - 3 * MM, PAGE_W + 2 * BLEED, 3 * MM, stroke=0, fill=1)

    # lower half
    margin = 12 * MM
    top = PAGE_H - art_h - 3 * MM
    # header: month name, tally, year, season badge
    hy = top - (17 + max(0, title_scale - 1) * 16) * MM  # larger letters need more room above
    f_title, factor, _ = title_font(title_key)
    c.setFillColor(hexc(s_col))
    name = MONTHS[month - 1]
    ticks = (11 * ((month - 1) // 5 * 2.6 + (month - 1) % 5 * 0.4) + 12) * MM  # tally marks and the gaps around them
    size = fit_size(c, name, f_title, 40 * factor, title_scale, PAGE_W - 2 * margin - len(seasons) * 37 * MM - ticks)
    c.setFont(f_title, size)
    c.drawString(margin, hy, name)
    xx = margin + c.stringWidth(name, f_title, size) + 8 * MM
    tally(c, xx, hy - 1 * MM, month, s_col, 11 * MM)
    c.setFont(f_title, 26 * factor * title_scale)
    c.drawString(margin, hy - 12 * MM, str(year))  # year below the month name

    bw, bh = 34 * MM, 27 * MM
    for i, sn in enumerate(reversed(seasons)):  # rightmost = last season of the month
        draw_badge(c, PAGE_W - margin - bw - i * (bw + 3 * MM), top - 7 * MM - bh, bw, bh, sn, month, f_bold)

    # grid
    gx0 = margin
    gw = PAGE_W - 2 * margin
    colw = gw / 7
    gtop = top - 38 * MM
    head_h = 10 * MM
    bottom = 10 * MM
    first_wd, ndays = calendar.monthrange(year, month)
    rows = math.ceil((first_wd + ndays) / 7)
    rowh = (gtop - head_h - bottom) / rows  # fill the page for 4/5/6-week months

    ch = rowh - 4 * MM  # height of a day's cell
    pills = max((len(items) for d, items in ev.items() if (d.year, d.month) == (year, month)), default=0)
    text_scale = min(text_scale, max(1, (ch / MM - 7) / (15.6 if pills > 1 else 10.6)))  # number and bubbles must not meet
    head_size = min(fit_size(c, n, f_bold, 8.5, text_scale, colw - (7.5 + 2 * (i if i < 5 else 3)) * MM) for i, n in enumerate(WEEKDAYS))  # room for the dots

    # coloured weekday columns (frame)
    for i in range(7):
        c.setFillColor(hexc(COL[i]))
        c.rect(gx0 + i * colw, bottom, colw, head_h + rows * rowh, stroke=0, fill=1)
        c.setFillColor(white)
        c.setFont(f_bold, head_size)
        c.drawString(gx0 + i * colw + 2.5 * MM, gtop - head_h + 3.2 * MM, WEEKDAYS[i])
        # dots = weekday number
        # right-aligned; more than 5 dots -> two rows
        n = i + 1
        right = gx0 + (i + 1) * colw - 3.5 * MM
        by0 = gtop - head_h
        if n <= 5:
            lines = [(n, by0 + 4.2 * MM)]
        else:
            top_n = (n + 1) // 2
            lines = [(top_n, by0 + 5.6 * MM), (n - top_n, by0 + 2.8 * MM)]
        for cnt, yy in lines:
            for d in range(cnt):
                c.circle(right - d * 2.0 * MM, yy, 0.75 * MM, stroke=0, fill=1)

    pad = 2 * MM
    for idx in range(rows * 7):
        r, col = divmod(idx, 7)
        dnum = idx - first_wd + 1
        cx = gx0 + col * colw + pad
        cy = gtop - head_h - (r + 1) * rowh + pad
        cw, ch = colw - 2 * pad, rowh - 2 * pad
        if not 1 <= dnum <= ndays:  # outside the month: only a faint hint of the cell
            c.saveState()
            c.setFillColor(white)
            c.setFillAlpha(0.18)
            c.roundRect(cx, cy, cw, ch, 1 * MM, stroke=0, fill=1)
            c.restoreState()
            continue
        c.setFillColor(hexc("#F1EFEC"))
        c.roundRect(cx, cy, cw, ch, 1 * MM, stroke=0, fill=1)
        d = date(year, month, dnum)
        for (sm, sd), sname in SEASON_STARTS:  # first day of a season: its picture, very faint, as cell background
            if (month, dnum) == (sm, sd):
                c.saveState()
                clip = c.beginPath()
                clip.roundRect(cx, cy, cw, ch, 1 * MM)
                c.clipPath(clip, stroke=0, fill=0)
                draw_art(c, month, cx, cy, cw, ch, sname)  # draw_art resets the alpha, so veil it afterwards
                c.setFillColor(hexc("#F1EFEC"))
                c.setFillAlpha(0.6)
                c.rect(cx, cy, cw, ch, stroke=0, fill=1)
                c.restoreState()
        items = ev.get(d, [])
        is_hol = any(k == "holiday" for _, k in items)
        c.setFillColor(hexc("#C0262B") if is_hol else hexc("#2B2B2B"))
        c.setFont(f_bold if is_hol else f_reg, 20 * text_scale)
        c.drawString(cx + 2.5 * MM, cy + ch - (3 + 5 * text_scale) * MM, str(dnum))
        shown = sorted(items[:2], key=lambda it: it[1] != "kita")  # Kita zu at the bottom, holidays/observances above
        has_kita = any(kind == "kita" for _, kind in shown)
        for k, (text, kind) in enumerate(shown):
            u = MM * text_scale  # bubbles grow with their text
            if kind == "kita":  # closed-Kita icon in the lower left corner, "Kita zu" next to it
                ky = cy + 2 * MM
                bw = c.stringWidth("Kita zu", f_reg, 7.5 * text_scale) + 11 * u
                c.setFillColor(hexc(BUBBLE["kita"]))
                c.roundRect(cx + 1.5 * MM, ky, bw, 5.6 * u, 2.8 * u, stroke=0, fill=1)
                closed_kita_icon(c, cx + 1.5 * MM + 1.7 * u, ky + 0.7 * u, 4.2 * u)
                c.setFillColor(hexc("#2B3550"))
                c.setFont(f_reg, 7.5 * text_scale)
                c.drawString(cx + 1.5 * MM + 6.9 * u, ky + 1.9 * u, "Kita zu")
                continue
            size = fit_size(c, text, f_reg, 6.5, text_scale, cw - 7 * MM)
            tw = min(c.stringWidth(text, f_reg, size) + 4 * MM, cw - 3 * MM)
            py = cy + 2 * MM + (6.6 * u if has_kita else k * 4.8 * u)
            c.setFillColor(hexc(BUBBLE[kind]))
            c.roundRect(cx + 1.5 * MM, py, tw, 4 * u, 2 * u, stroke=0, fill=1)
            c.setFillColor(hexc("#2B3550"))
            c.setFont(f_reg, size)
            c.drawString(cx + 3.5 * MM, py + 1.2 * u, text)


def closed_kita_icon(c, x, y, s):
    """House silhouette with a white cross over its body, size s, lower-left corner (x, y)."""
    c.saveState()
    c.setFillColor(hexc("#2B3550"))
    p = c.beginPath()
    p.moveTo(x, y + s * 0.5)
    p.lineTo(x + s / 2, y + s)
    p.lineTo(x + s, y + s * 0.5)
    p.lineTo(x + s * 0.88, y + s * 0.5)
    p.lineTo(x + s * 0.88, y)
    p.lineTo(x + s * 0.12, y)
    p.lineTo(x + s * 0.12, y + s * 0.5)
    p.close()
    c.drawPath(p, stroke=0, fill=1)
    c.setStrokeColor(white)
    c.setLineWidth(0.45 * MM)
    c.setLineCap(1)
    a, b = s * 0.3, s * 0.7
    c.line(x + a, y + s * 0.12, x + b, y + s * 0.5)
    c.line(x + a, y + s * 0.5, x + b, y + s * 0.12)
    c.restoreState()


def render_pdf(project, pages, img_root, preview=False):
    """PDF bytes of the given pages: "cover" and/or "01".."12". Photos are read from img_root (see README).

    preview=True renders with small images and lower JPEG quality (several times faster, for the editor)."""
    global IMG, BG_ROOT, PREVIEW, PHOTO_FRAME, PHOTO_FRAME_COLOR, PHOTO_LAYOUTS
    IMG = project.get("img") or {"images": {}}
    BG_ROOT = os.path.join(img_root, "_bg")
    set_scenes(project.get("scenes") or DEFAULT_SCENES)  # never keep the scenes of an earlier render
    year = int(project["year"])
    set_print(project.get("print"))
    PREVIEW = preview
    PHOTO_FRAME = project.get("photo_frame", True)
    PHOTO_FRAME_COLOR = hexc(project["photo_frame_color"]) if project.get("photo_frame_color") else white
    PHOTO_LAYOUTS = project.get("layouts") or {}
    if preview:
        global JPEG_QUALITY
        JPEG_QUALITY = 70
    set_colors(project.get("colors") or DEFAULT_COLORS)  # never keep the colours of an earlier render
    chosen = project.get("fonts") or {}
    f_reg, f_bold = fonts(chosen.get("text"))
    title_key = chosen.get("title")
    title_scale, text_scale = ((project.get("font_sizes") or {}).get(k, 100) / 100 for k in ("title", "text"))
    ev = events_for(year, project["holidays"], project["closing_days"])
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(PAGE_W + 2 * BLEED, PAGE_H + 2 * BLEED))
    c.setTitle(f"Kita-Kalender {year}")

    def page(draw, *a):
        c.setTrimBox((BLEED, BLEED, BLEED + PAGE_W, BLEED + PAGE_H))
        c.setBleedBox((0, 0, PAGE_W + 2 * BLEED, PAGE_H + 2 * BLEED))
        c.translate(BLEED, BLEED)  # drawing code works in trimmed-page coordinates
        draw(c, *a)
        c.showPage()

    for p in pages:
        if p == "cover":
            page(draw_cover, year, project["name"], img_root, f_reg, f_bold, title_key, title_scale)
        else:
            page(draw_page, year, int(p), ev, img_root, f_reg, f_bold, title_key, title_scale, text_scale)
    c.save()
    return buf.getvalue()
