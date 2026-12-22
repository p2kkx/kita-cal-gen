import test from "node:test";
import assert from "node:assert/strict";
import { templatesFor, templateItems, templateOf, cells } from "../src/photos/templates.js";
import { AREA, frameSize } from "../src/photos/layout.js";
import { validateProject } from "../src/validate.js";

test("every photo count 1..12 has templates that tile their grid completely", () => {
  for (let n = 1; n <= 12; n++) {
    assert.ok(templatesFor(n).length, `no template for ${n}`);
    for (const t of templatesFor(n)) {
      assert.equal(cells(t).length, n, t.join("/"));
      assert.equal(cells(t).reduce((s, c) => s + c.w * c.h, 0), t.length * t[0].length, t.join("/"));
    }
  }
});

test("template photos stay inside the margins, do not overlap, are recognised and pass validation", () => {
  for (const framed of [true, false]) for (let n = 1; n <= 12; n++) templatesFor(n).forEach((t, index) => {
    const items = templateItems(t, framed, AREA);
    const boxes = items.map(i => { const f = frameSize(i.pw, framed, false, i.ph); return [i.cx - f.w / 2, i.cy - f.h / 2, i.cx + f.w / 2, i.cy + f.h / 2]; });
    boxes.forEach(([x0, y0, x1, y1], i) => {
      assert.ok(x0 >= 11.9 && x1 <= AREA.w - 11.9 && y0 >= 6.9 && y1 <= AREA.h - 19.9, `${n} ${index} outside`);
      for (const [u0, v0, u1, v1] of boxes.slice(i + 1)) assert.ok(x1 <= u0 + 0.1 || u1 <= x0 + 0.1 || y1 <= v0 + 0.1 || v1 <= y0 + 0.1, `${n} ${index} overlap`);
    });
    assert.equal(templateOf(items, framed, AREA), index);
    const project = { name: "K", year: 2027, holidays: [], closing_days: [], scenes: { seasons: {}, cover_bg: "#ffffff", cover_uses_scenes: true }, slots: {}, photos: {}, layouts: { "03": items } };
    assert.doesNotThrow(() => validateProject(project), `${n} ${index} ${framed}`);
  });
});
