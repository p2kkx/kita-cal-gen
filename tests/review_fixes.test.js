import test from "node:test";
import assert from "node:assert/strict";
import { placements, buildImg, backgroundPlacements } from "../src/photos/sync.js";
import { growLayout } from "../src/photos/layout.js";
import { validateProject } from "../src/validate.js";
import { ruleDate, parseRule } from "../src/rules.js";
import { replacePublicHolidays } from "../src/holidays_api.js";
import { esc } from "../src/dom.js";

const base = () => ({ name: "K", year: 2027, holidays: [], closing_days: [], scenes: { seasons: {}, cover_bg: "#ffffff", cover_uses_scenes: true }, slots: {}, photos: {} });

test("growLayout extends a custom layout by one item instead of losing it when a photo is added", () => {
  const p = { photo_frame: false, slots: { "03": ["a", "b"] }, photos: { a: {}, b: {} },
    layouts: { "03": [{ cx: 50, cy: 60, pw: 90, rot: 0, z: 0 }, { cx: 150, cy: 60, pw: 90, rot: 0, z: 1 }] } };
  const before = p.layouts["03"].map(b => ({ ...b }));
  p.slots["03"].push("c"); p.photos.c = {};
  growLayout(p, "03");
  assert.equal(p.layouts["03"].length, 3);
  assert.deepEqual(p.layouts["03"].slice(0, 2), before);  // the existing two keep their spot
  // adding more than one at once, or with no layout yet, is left to "Automatisch"
  const q = { photo_frame: false, slots: { "03": ["a", "b", "c", "d"] }, photos: { a: {}, b: {}, c: {}, d: {} },
    layouts: { "03": [{ cx: 50, cy: 60, pw: 90, rot: 0, z: 0 }, { cx: 150, cy: 60, pw: 90, rot: 0, z: 1 }] } };
  growLayout(q, "03");
  assert.equal(q.layouts["03"].length, 2);
  const r = { photo_frame: false, slots: { "03": ["a"] }, photos: { a: {} } };
  growLayout(r, "03");
  assert.equal(r.layouts, undefined);
});

test("a disabled cover photo is neither written nor listed", () => {
  const p = { slots: { cover: ["a"], "03": ["b", null, null, null] }, photos: { a: { crop: { disabled: true } }, b: {} } };
  assert.deepEqual(placements(p, ["cover", "03"]).map(x => x.id), ["b"]);
  assert.equal(buildImg(p).cover, undefined);
});

test("buildImg forwards flip_h/flip_v, but only when set", () => {
  const p = { slots: { "03": ["a", "b"] }, photos: { a: { crop: { flip_h: true } }, b: {} } };
  assert.equal(buildImg(p).images["03_maerz/01_a.jpg"].flip_h, true);
  assert.equal("flip_v" in buildImg(p).images["03_maerz/01_a.jpg"], false);
  assert.equal("flip_h" in buildImg(p).images["03_maerz/02_b.jpg"], false);
});

test("buildImg treats the cover like a month: several photos, numbered paths, disabled ones left out", () => {
  const p = { slots: { cover: ["a", "b", "c"] }, photos: { a: {}, b: { crop: { disabled: true } }, c: {} } };
  const img = buildImg(p).images;
  assert.ok(img["cover/01_a.jpg"]);
  assert.equal(img["cover/02_b.jpg"], undefined);  // disabled: left out, like a disabled month photo
  assert.ok(img["cover/03_c.jpg"]);
});

test("shownIds and photoAspect no longer special-case the cover page", async () => {
  const { shownIds, photoAspect } = await import("../src/photos/layout.js");
  const p = { slots: { cover: ["a", "b"] }, photos: { a: {}, b: {} } };
  assert.deepEqual(shownIds(p, "cover"), ["a", "b"]);
  assert.equal(photoAspect(p, "cover", "a"), 3 / 2);  // same fallback aspect as a month photo without a custom layout
});

test("validateProject rejects markup in dates, bad colours and wrong types", () => {
  assert.doesNotThrow(() => validateProject(base()));
  const bad = fn => { const p = base(); fn(p); assert.throws(() => validateProject(p), /Sicherungsdatei/); };
  bad(p => { p.closing_days = [{ name: "x", from: '"><img src=x onerror=alert(1)>', to: "2027-01-02" }]; });
  bad(p => { p.closing_days = [{ name: "x", date: "2027-13-01" }]; });
  bad(p => { p.font_sizes = { title: 200 }; });
  bad(p => { p.scenes.cover_bg = "red\"><b>"; });
  bad(p => { p.scenes.seasons = { winter: { sky: "#123456", clouds: "<b>" } }; });
  bad(p => { p.holidays = [{ name: 5 }]; });
  bad(p => { p.print = { bleed_mm: "<b>" }; });
});

test("a yearly 29 February falls on 28 February in non-leap years", () => {
  assert.equal(ruleDate(2027, { fixed: "02-29" }).toISOString().slice(0, 10), "2027-02-28");
  assert.equal(ruleDate(2028, { fixed: "02-29" }).toISOString().slice(0, 10), "2028-02-29");
  assert.deepEqual(parseRule("fixed", "02-29"), { fixed: "02-29" });
});

test("replacePublicHolidays keeps custom entries and off choices, demotes Easter/Whitsun Sunday", () => {
  const old = [
    { name: "Neujahr", holiday: true, fixed: "01-01", off: true },
    { name: "Ostersonntag", holiday: true, easter: 0 },
    { name: "Pfingstsonntag", holiday: true, easter: 49 },
    { name: "Geburtstag", holiday: true, fixed: "03-03", custom: true },
    { name: "Rosenmontag", holiday: false, easter: -48 },
  ];
  const out = replacePublicHolidays(old, [{ name: "Neujahr", holiday: true, date: "2027-01-01" }, { name: "Karfreitag", holiday: true, date: "2027-03-26" }]);
  assert.deepEqual(out.find(h => h.name === "Neujahr"), { name: "Neujahr", holiday: true, date: "2027-01-01", off: true });
  assert.equal(out.find(h => h.name === "Ostersonntag").holiday, false);
  assert.equal(out.find(h => h.name === "Pfingstsonntag").holiday, false);
  assert.ok(out.some(h => h.name === "Geburtstag" && h.custom));
  assert.equal(out.filter(h => h.name === "Neujahr").length, 1);
});

test("esc escapes markup characters", () => assert.equal(esc('<a href="x">&'), "&lt;a href=&quot;x&quot;&gt;&amp;"));

test("backgroundPlacements lists the uploaded season backgrounds", () => {
  const p = { scenes: { seasons: { summer: { image: "bg_summer" }, winter: {}, spring: { image: "bg_spring" } } } };
  assert.deepEqual(backgroundPlacements(p), [{ id: "bg_summer", path: "_bg/summer.jpg" }, { id: "bg_spring", path: "_bg/spring.jpg" }]);
});

test("validateProject accepts a season background id and rejects anything else", () => {
  const p = base(); p.scenes.seasons = { summer: { image: "bg_summer" } };
  assert.doesNotThrow(() => validateProject(p));
  for (const bad of ["../x", "bg_autumn<b>", "photo1", 5]) { const q = base(); q.scenes.seasons = { summer: { image: bad } }; assert.throws(() => validateProject(q), /Sicherungsdatei/); }
});

test("validateProject accepts a background crop and rejects bad ones", () => {
  const p = base(); p.scenes.seasons = { summer: { image: "bg_summer", crop: { rotate: 90, zoom: 2, offset_x: -1, offset_y: 0.5 } } };
  assert.doesNotThrow(() => validateProject(p));
  for (const bad of [{ zoom: "<b>" }, { evil: 1 }, "x", { zoom: 99999 }]) { const q = base(); q.scenes.seasons = { summer: { crop: bad } }; assert.throws(() => validateProject(q), /Sicherungsdatei/); }
});

test("validateProject accepts colours and rejects bad ones", () => {
  const ok = { weekdays: ["#EE8A1E", "#F7D21E", "#7FB36B", "#3B7FC4", "#D1353A", "#8E8E8E", "#8E8E8E"], bubbles: { kita: "#D3D9E3", holiday: "#F5A98A", other: "#B3D0F0" } };
  const p = base(); p.colors = ok; assert.doesNotThrow(() => validateProject(p));
  for (const bad of [{ ...ok, weekdays: ok.weekdays.slice(1) }, { ...ok, bubbles: { ...ok.bubbles, kita: "red" } }, { ...ok, bubbles: { ...ok.bubbles, evil: "#000000" } }, "x"]) { const q = base(); q.colors = bad; assert.throws(() => validateProject(q), /Sicherungsdatei/); }
});

test("up to 12 slots per month are mapped to files 01_..12_", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"];
  const p = { slots: { "03": ids }, photos: Object.fromEntries(ids.map(i => [i, {}])) };
  assert.deepEqual(placements(p, ["03"]).map(x => x.path), ids.map((id, i) => `03_maerz/${String(i + 1).padStart(2, "0")}_${id}.jpg`));
});

test("validateProject: 12 slots and photo_frame are fine, 13 slots or a non-boolean frame are not", () => {
  const ok = base(); ok.slots = { "03": Array(12).fill(null) }; ok.photo_frame = false;
  assert.doesNotThrow(() => validateProject(ok));
  const thirteen = base(); thirteen.slots = { "03": Array(13).fill(null) }; assert.throws(() => validateProject(thirteen), /Sicherungsdatei/);
  const bad = base(); bad.photo_frame = "yes"; assert.throws(() => validateProject(bad), /Sicherungsdatei/);
  const colored = base(); colored.photo_frame_color = "#112233"; assert.doesNotThrow(() => validateProject(colored));
  const badColor = base(); badColor.photo_frame_color = "red"; assert.throws(() => validateProject(badColor), /Sicherungsdatei/);
});

test("photoWidthMm follows the number of photos and the frame switch, on months and on the cover alike", async () => {
  const { photoWidthMm } = await import("../src/photos/sync.js");
  const mk = (n, frame, page = "03") => ({ photo_frame: frame, slots: { [page]: Array.from({ length: n }, (_, i) => `p${i}`) }, photos: Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, {}])) });
  assert.equal(photoWidthMm(mk(4, true), "03"), 105);
  assert.equal(photoWidthMm(mk(8, true), "03"), 58.1);
  assert.equal(photoWidthMm(mk(8, false), "03"), 63.8);
  assert.equal(photoWidthMm(mk(12, true), "03"), 58.1);
  assert.equal(photoWidthMm(mk(1, true, "cover"), "cover"), 190);
  assert.equal(photoWidthMm(mk(4, true, "cover"), "cover"), 105);
});

test("validateProject: hand-placed layouts", () => {
  const ok = base(); ok.layouts = { "03": [{ cx: 80, cy: 100, pw: 90, rot: 3 }] };
  assert.doesNotThrow(() => validateProject(ok));
  for (const bad of [{ "13": [{ cx: 1, cy: 1, pw: 90, rot: 0 }] }, { "03": [] }, { "03": [{ cx: 1, cy: 1, pw: 5, rot: 0 }] }, { "03": [{ cx: "a", cy: 1, pw: 90, rot: 0 }] }, { "03": [{ cx: 1, cy: 1, pw: 90, rot: 90 }] }]) {
    const p = base(); p.layouts = bad; assert.throws(() => validateProject(p), /Sicherungsdatei/);
  }
});

test("a hand-made cover arrangement survives a backup", () => {
  assert.doesNotThrow(() => validateProject({ name: "K", year: 2027, holidays: [], closing_days: [], scenes: { seasons: {}, cover_frame_color: "#112233" }, slots: {}, photos: {}, layouts: { cover: [{ cx: 1, cy: 1, pw: 100, rot: 0 }] } }));
});
