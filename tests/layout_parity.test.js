import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { autoLayout } from "../src/photos/layout.js";

const py = `
import json, render_core as r
print(json.dumps({f"{n}{m}": [{"cx": b["x"] + b["w"] / 2, "cy": b["y"] + b["h"] / 2, "pw": b["pw"], "rot": b["rot"]} for b in r.photo_layout(n, m == "f", 297, 210)] for n in range(1, 13) for m in "fp"}))`;

test("the JS automatic layout equals render_core.photo_layout for 1..12 photos, framed and plain", () => {
  const ref = JSON.parse(execFileSync("python3", ["-c", py], { cwd: new URL("..", import.meta.url).pathname }));
  for (let n = 1; n <= 12; n++) for (const m of ["f", "p"]) {
    const got = autoLayout(n, m === "f"), want = ref[`${n}${m}`];
    assert.equal(got.length, want.length);
    got.forEach((g, i) => { for (const k of ["cx", "cy", "pw", "rot"]) assert.ok(Math.abs(g[k] - want[i][k]) < 1e-6, `${n}${m} #${i} ${k}: ${g[k]} vs ${want[i][k]}`); });
  }
});
