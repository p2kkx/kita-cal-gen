# Kita Kalender Generator (cal-gen-web)

Browser version of [cal-gen](../cal-gen): a Kita wall calendar (A3, Wire-O, print-ready PDF with bleed) that is edited
completely in the browser. No server, no accounts. Photos and data never leave the device.

**Use it online:** <https://p2kkx.github.io/kita-cal-gen/> (desktop and smartphone)

- Edit project name and year, holidays per German state (fetched from openholidaysapi.org, each one switchable),
  Kita closing days, photos with crop (tray + up to twelve slots per month + cover, ready-made arrangement templates, photo editor on top of the page: move, scale, rotate, portrait, layers), season backgrounds and print settings.
- Selectable fonts for titles and for the calendar.
- Autosave in the browser (IndexedDB); download a ZIP backup (with or without photos) and load it again, completely or without the photos (last year's style).
- The PDF is rendered by `render_core.py` (reportlab + Pillow) running in Pyodide inside a Web Worker.

## Run locally

```
python3 -m http.server 8765      # then open http://localhost:8765/
```

The first start downloads Pyodide (~10 MB) from cdn.jsdelivr.net.

## Deploy

Push to `main`; `.github/workflows/pages.yml` publishes the site to GitHub Pages
(Settings → Pages → Source: GitHub Actions).

## Layout

| Path | Purpose |
|------|---------|
| `index.html`, `src/` | UI (ES modules), worker (`src/worker.js`), IndexedDB store, editors |
| `render_core.py` | Calendar renderer, adapted from `render_cal.py`; `render_pdf(project, pages, img_root)` |
| `default_scenes.json`, `defaults/` | Default season backgrounds, BW holidays, closing days |
| `assets/` | Pattern thumbnails, cat sprites (from Ishiyumi, MIT) |
| `vendor/` | reportlab 4.3.1 and chardet wheels (not in Pyodide), installed with micropip |
| `fonts/` | DejaVu, Quicksand, Patrick Hand, Pacifico, Great Vibes, Amatic SC (license files included), embedded in the PDF |

## Pyodide spike verdict

Pyodide 0.29.3; ~4.9 s cold start, ~0.7 s for a first one-page PDF (headless Chromium).

## Tests

`tests/run_all.sh` runs everything: Python (`unittest`, needs `pdftoppm`/`pdfinfo` from poppler), JS (`node --test`) and the
browser tests (`node tests/browser.mjs <url>`, needs `chromium`; the pages in `tests/e2e/` write `PASS`/`FAIL` into `#out`).
`tests/reference_2027.pdf` was made with the CLI from `tests/fixtures/img`; the scene tests compare against it pixel by pixel.
