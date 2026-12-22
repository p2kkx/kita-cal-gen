// Validation of a project coming from a backup file: values end up in HTML and in the renderer, so every field is checked.
const fail = () => { throw new Error("Das ist keine gültige Sicherungsdatei dieses Programms."); };
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v, max = 300) => typeof v === "string" && v.length <= max;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const colour = v => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);
const iso = v => {
  const m = typeof v === "string" && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const check = ok => { if (!ok) fail(); };
const FONT_KEYS = ["sans", "serif", "quicksand", "patrick", "pacifico", "greatvibes", "amatic"];

function holiday(h) {
  check(isObj(h) && str(h.name) && (h.holiday === undefined || typeof h.holiday === "boolean") && (h.off === undefined || typeof h.off === "boolean"));
  const keys = ["fixed", "easter", "nth_weekday", "advent", "date"].filter(k => k in h);
  check(keys.length === 1);
  const [k] = keys, v = h[k];
  if (k === "fixed") check(typeof v === "string" && /^\d{2}-\d{2}$/.test(v));
  if (k === "easter") check(int(v, -400, 400));
  if (k === "nth_weekday") check(Array.isArray(v) && v.length === 3 && int(v[0], 1, 12) && int(v[1], 0, 6) && int(v[2], 1, 5));
  if (k === "advent") check(int(v, 1, 4));
  if (k === "date") check(iso(v));
}

function season(s) {
  check(isObj(s));
  for (const [k, v] of Object.entries(s)) {
    if (["sky", "ground", "main", "dark", "light", "decoration_centre"].includes(k)) check(colour(v));
    else if (k === "label") check(str(v, 40));
    else if (k === "crowns" || k === "decoration_colors") check(Array.isArray(v) && v.length >= 1 && v.length <= 12 && v.every(colour));
    else if (k === "tree_style") check(v === "round" || v === "fir");
    else if (k === "decoration") check(["flowers", "leaves", "snow"].includes(v));
    else if (k === "clouds") check(int(v, 0, 50));
    else if (k === "decoration_count") check(int(v, 0, 1000));
    else if (k === "sun") check(typeof v === "boolean");
    else if (k === "crop") { check(isObj(v)); for (const [ck, cv] of Object.entries(v)) check(["rotate", "zoom", "offset_x", "offset_y"].includes(ck) && num(cv, -360, 360)); }
    else if (k === "image") check(typeof v === "string" && /^bg_(winter|spring|summer|autumn)$/.test(v));
    else if (k === "seed") check(v === null || int(v, 0, 2 ** 31));
    else fail();
  }
}

export function validateProject(p) {
  check(isObj(p) && str(p.name) && int(p.year, 1900, 2200) && Array.isArray(p.holidays) && Array.isArray(p.closing_days));
  p.holidays.forEach(holiday);
  for (const c of p.closing_days) {
    check(isObj(c) && str(c.name));
    check("date" in c ? iso(c.date) : iso(c.from) && iso(c.to) && c.to >= c.from);
  }
  check(isObj(p.scenes) && isObj(p.scenes.seasons));
  Object.values(p.scenes.seasons).forEach(season);
  if (p.scenes.cover_bg !== undefined) check(colour(p.scenes.cover_bg));
  if (p.scenes.cover_uses_scenes !== undefined) check(typeof p.scenes.cover_uses_scenes === "boolean");
  check(isObj(p.slots) && Object.values(p.slots).every(a => Array.isArray(a) && a.length <= 12 && a.every(x => x === null || str(x, 40))));
  check(isObj(p.photos));
  for (const ph of Object.values(p.photos)) {
    check(isObj(ph) && str(ph.name) && str(ph.month, 8) && (ph.width === undefined || int(ph.width, 1, 100000)) && (ph.height === undefined || int(ph.height, 1, 100000)));
    if (ph.crop !== undefined) {
      check(isObj(ph.crop));
      for (const [k, v] of Object.entries(ph.crop)) {
        if (k === "note") check(str(v, 1000));
        else if (k === "disabled") check(typeof v === "boolean");
        else if (["rotate", "zoom", "offset_x", "offset_y"].includes(k)) check(num(v, -360, 360));
        else fail();
      }
    }
  }
  if (p.fonts !== undefined) check(isObj(p.fonts) && Object.entries(p.fonts).every(([k, v]) => ["title", "text"].includes(k) && FONT_KEYS.includes(v)));
  if (p.colors !== undefined) {
    check(isObj(p.colors) && Array.isArray(p.colors.weekdays) && p.colors.weekdays.length === 7 && p.colors.weekdays.every(colour));
    check(isObj(p.colors.bubbles) && Object.keys(p.colors.bubbles).sort().join() === "holiday,kita,other" && Object.values(p.colors.bubbles).every(colour));
  }
  if (p.print !== undefined) { check(isObj(p.print)); for (const [k, v] of Object.entries(p.print)) check(["bleed_mm", "binding_mm", "jpeg_quality", "min_dpi"].includes(k) && num(v, 0, 1000)); }
  if (p.photo_frame !== undefined) check(typeof p.photo_frame === "boolean");
  if (p.layouts !== undefined) {
    check(isObj(p.layouts));
    for (const [page, a] of Object.entries(p.layouts)) {
      check(/^(0[1-9]|1[0-2])$/.test(page) && Array.isArray(a) && a.length >= 1 && a.length <= 12);
      for (const b of a) check(isObj(b) && num(b.cx, -100, 400) && num(b.cy, -100, 300) && num(b.pw, 10, 400) && (b.ph === undefined || num(b.ph, 5, 500)) && num(b.rot, -45, 45) && (b.portrait === undefined || typeof b.portrait === "boolean") && (b.z === undefined || int(b.z, 0, 11)));
    }
  }
  if (p.state !== undefined) check(typeof p.state === "string" && /^DE-[A-Z]{2}$/.test(p.state));
  if (p.holiday_source !== undefined) check(isObj(p.holiday_source) && int(p.holiday_source.year, 1900, 2200) && /^DE-[A-Z]{2}$/.test(p.holiday_source.state));
}
