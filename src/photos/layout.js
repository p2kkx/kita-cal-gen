// Automatic photo arrangement: JS mirror of render_core.photo_layout (tests/layout_parity.test.js keeps them equal).
// Photos are {cx, cy, pw, rot}: centre of the frame in mm from the bottom left of the artwork half (297 x 210), photo width, tilt in degrees.
export const AREA = { w: 297, h: 210 };
export const FRAME = { framed: { side: 4, top: 5.5, bot: 10 }, plain: { side: 0, top: 0, bot: 0 } };
const GAP = 6;
const ROWS = { 1: [1], 2: [2], 3: [2, 1], 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [4, 3], 8: [4, 4] };
const TILT = [2.0, -2.5, -1.5, 2.5, 1.5, -2.0, 2.0, -1.5, 1.5, -2.5, 2.5, -2.0];
const CLASSIC = [[0.27, 0.68, 2.0], [0.73, 0.69, -2.5], [0.27, 0.255, -1.5], [0.73, 0.245, 2.5]];

export function autoLayout(n, framed) {
  if (framed && n === 4) return CLASSIC.map(([fx, fy, rot]) => ({ cx: AREA.w * fx, cy: AREA.h * fy, pw: 105, rot }));
  if (!ROWS[n]) return autoLayoutMany(n, framed);  // 9..12: no hand-picked rows, the row count that fits the biggest photos wins
  const rows = ROWS[n], cols = Math.max(...rows), k = cols <= 3 ? 1 : 0.7;
  const { side, top, bot } = framed ? { side: 4 * k, top: 5.5 * k, bot: 10 * k } : FRAME.plain;
  const bandX = 12, bandW = AREA.w - 24, bandY = 7, bandH = AREA.h - 27;
  const pw = Math.min((bandW - (cols - 1) * GAP) / cols - 2 * side, (((bandH - (rows.length - 1) * GAP) / rows.length - top - bot)) * 1.5, 190);
  const fw = pw + 2 * side, fh = pw / 1.5 + top + bot;
  const yTop = bandY + bandH - (bandH - (rows.length * fh + (rows.length - 1) * GAP)) / 2;
  const out = [];
  rows.forEach((count, r) => {
    const x0 = bandX + (bandW - (count * fw + (count - 1) * GAP)) / 2;
    for (let j = 0; j < count; j++) out.push({ cx: x0 + j * (fw + GAP) + fw / 2, cy: yTop - fh - r * (fh + GAP) + fh / 2, pw, rot: framed ? TILT[out.length] : 0 });
  });
  return out;
}

/** Same idea as autoLayout, generalised for 9..12 photos (render_core._photo_layout_many): tries every row count, keeps the one with the largest photos. */
function autoLayoutMany(n, framed) {
  const bandX = 12, bandW = AREA.w - 24, bandY = 7, bandH = AREA.h - 27;
  let best;
  for (let nrows = 1; nrows <= n; nrows++) {
    const cols = Math.ceil(n / nrows), k = cols <= 3 ? 1 : 0.7;
    const { side, top, bot } = framed ? { side: 4 * k, top: 5.5 * k, bot: 10 * k } : FRAME.plain;
    const pw = Math.min((bandW - (cols - 1) * GAP) / cols - 2 * side, ((bandH - (nrows - 1) * GAP) / nrows - top - bot) * 1.5, 190);
    if (!best || pw > best.pw) best = { pw, nrows, side, top, bot };
  }
  const { pw, nrows, side, top, bot } = best, fw = pw + 2 * side, fh = pw / 1.5 + top + bot;
  const yTop = bandY + bandH - (bandH - (nrows * fh + (nrows - 1) * GAP)) / 2;
  const out = [];
  for (let r = 0; r < nrows; r++) {
    const count = Math.floor(n / nrows) + (r < n % nrows ? 1 : 0), x0 = bandX + (bandW - (count * fw + (count - 1) * GAP)) / 2;
    for (let j = 0; j < count; j++) out.push({ cx: x0 + j * (fw + GAP) + fw / 2, cy: yTop - fh - r * (fh + GAP) + fh / 2, pw, rot: framed ? TILT[out.length] : 0 });
  }
  return out;
}

/** Photo height (mm) of a layout item: its own (template cell), else 3:2 or 2:3. */
export const photoHeight = (pw, portrait, ph) => ph ?? (portrait ? pw * 1.5 : pw / 1.5);

/** Frame size (mm) of one photo. */
export function frameSize(pw, framed, portrait = false, ph) {
  const f = framed ? FRAME.framed : FRAME.plain;
  return { w: pw + 2 * f.side, h: photoHeight(pw, portrait, ph) + f.top + f.bot, ...f };
}

/** Photo ids shown on a page ("cover" or a month), in print order (empty slots are skipped, like the renderer does). */
export const shownIds = (p, page) => (p.slots[page] || []).filter(id => id && p.photos[id] && !p.photos[id].crop?.disabled).slice(0, 12);

/** The hand-placed layout item of a photo, or null while the month is arranged automatically. */
export function layoutItem(p, page, id) {
  const ids = shownIds(p, page), lay = p.layouts?.[page];
  return lay && lay.length === ids.length ? lay[ids.indexOf(id)] || null : null;
}

/** Crop aspect (width / height) of a photo on its page. */
export function photoAspect(p, page, id) {
  const item = layoutItem(p, page, id);
  return item ? item.pw / photoHeight(item.pw, item.portrait, item.ph) : 3 / 2;
}

/** After placing a photo, extend a stored custom layout by one item instead of losing it to "Automatisch",
 * when exactly one more photo is now shown than the layout covers. The rest keep their spot; the new photo
 * lands wherever the automatic arrangement puts the last one (free to drag from there, like any added item). */
export function growLayout(p, page) {
  const lay = p.layouts?.[page], n = shownIds(p, page).length;
  if (lay && lay.length === n - 1) p.layouts[page] = [...lay, autoLayout(n, p.photo_frame !== false)[n - 1]];
}

/** Main season (most days) of each month, January first; kept equal to render_core.season_spans by tests/test_photo_layouts.py */
export const MONTH_SEASON = ["winter", "winter", "winter", "spring", "spring", "spring", "summer", "summer", "summer", "autumn", "autumn", "autumn"];

/** Photo frame colour of a page, mirroring render_core.frame_color_for(). */
export function frameColor(p, page) {
  const sc = p.scenes, scope = sc.scope || "season";
  const own = page === "cover" ? sc.cover_frame_color || (scope === "year" && sc.bg_year?.frame_color)
    : (scope === "year" ? sc.bg_year : scope === "month" ? sc.bg_months?.[page] : sc.seasons[MONTH_SEASON[Number(page) - 1]])?.frame_color;
  return own || p.photo_frame_color || "#ffffff";
}
