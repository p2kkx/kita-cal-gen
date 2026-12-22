// Maps the project (photos, slots, crops) onto what render_core.py expects: img.json content and files below img/.
import { getPhoto } from "../store.js";

export const MONTH_DIRS = ["01_januar", "02_februar", "03_maerz", "04_april", "05_mai", "06_juni", "07_juli", "08_august", "09_september", "10_oktober", "11_november", "12_dezember"];
export const MAX_PHOTOS = 12;
// Printed photo width in mm by number of photos on the page; kept equal to render_core.photo_layout by tests/test_photo_layouts.py
export const PHOTO_WIDTH_MM = {"framed": {"1": 190, "2": 125.5, "3": 109.5, "4": 105, "5": 79, "6": 79, "7": 58.1, "8": 58.1, "9": 62.3, "10": 58.1, "11": 58.1, "12": 58.1}, "plain": {"1": 190, "2": 133.5, "3": 132.8, "4": 132.8, "5": 87, "6": 87, "7": 63.8, "8": 63.8, "9": 85.5, "10": 63.8, "11": 63.8, "12": 63.8}};

/** Number of photos shown on a month page: the layout adapts to it (1..12). */
export const shownCount = (project, page) => Math.min(MAX_PHOTOS, enabledCount(project, page));

/** Printed width (mm) of the photos of a page, for the resolution warning. */
export function photoWidthMm(project, page) {
  const n = Math.max(1, shownCount(project, page));
  return PHOTO_WIDTH_MM[project.photo_frame === false ? "plain" : "framed"][n];
}

const cropOf = photo => {
  const c = photo.crop || {};
  return { rotate: c.rotate || 0, zoom: c.zoom || 1, offset_x: c.offset_x || 0, offset_y: c.offset_y || 0,
    ...(c.flip_h ? { flip_h: true } : {}), ...(c.flip_v ? { flip_v: true } : {}), ...(c.disabled ? { disabled: true } : {}) };
};

/** [{page, path, id}] for the given pages ("cover" or "01".."12"), in slot order. */
export function placements(project, pages) {
  const out = [];
  for (const page of pages) {
    const ids = project.slots[page] || [];
    ids.forEach((id, i) => {
      if (!id || !project.photos[id] || project.photos[id].crop?.disabled) return;  // disabled: left out, the drawn seasons show through on the cover
      const nn = String(i + 1).padStart(2, "0");  // the renderer sorts by name
      out.push(page === "cover" ? { page, id, path: `cover/${nn}_${id}.jpg` } : { page, id, path: `${MONTH_DIRS[Number(page) - 1]}/${nn}_${id}.jpg` });
    });
  }
  return out;
}

/** Every scenes object that has an uploaded background image (season, year or month). */
export const imageHolders = sc => [...Object.values(sc.seasons), sc.bg_year, ...Object.values(sc.bg_months || {})].filter(o => o?.image);

/** Uploaded backgrounds (season, year or month scope): [{id, path}], id = key in the photo store, path below img/ for the renderer. */
export function backgroundPlacements(project) {
  const sc = project.scenes, out = Object.entries(sc.seasons).filter(([, s]) => s.image).map(([name, s]) => ({ id: s.image, path: `_bg/${name}.jpg` }));
  if (sc.bg_year?.image) out.push({ id: sc.bg_year.image, path: "_bg/year.jpg" });
  for (const [mk, m] of Object.entries(sc.bg_months || {})) if (m.image) out.push({ id: m.image, path: `_bg/month_${mk}.jpg` });
  return out;
}

/** img.json content for all placed photos. */
export function buildImg(project) {
  const img = { images: {} };
  for (const p of placements(project, Object.keys(project.slots))) img.images[p.path] = cropOf(project.photos[p.id]);
  return img;
}

export async function photoFiles(project, pages) {
  return Promise.all([...placements(project, pages), ...backgroundPlacements(project)].map(async p => ({ path: p.path, bytes: new Uint8Array(await (await getPhoto(p.id)).arrayBuffer()) })));
}

/** Number of enabled photos in a month (the calendar shows up to 4). */
export const enabledCount = (project, page) => (project.slots[page] || []).filter(id => id && project.photos[id] && !project.photos[id].crop?.disabled).length;
