import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { ANIMS, plan } from "../src/cat_plan.js";

test("over many visits the cat shows every animation, with valid frames, and always leaves", () => {
  const seen = new Set();
  for (let n = 0; n < 3000; n++) {
    const p = plan(1600);
    let x = p.startX;
    for (const s of p.steps) {
      seen.add(s.anim); if (s.prop) seen.add(s.prop.anim);
      assert.ok(s.ms > 0 && s.seq.length && s.seq.every(f => f < ANIMS[s.anim][2]), s.anim);
      x += (p.dir * s.speed * s.ms) / 1000;
    }
    assert.ok(Math.abs(x - p.endX) < 1);
  }
  assert.deepEqual([...seen].sort(), Object.keys(ANIMS).sort());
});
test("every sheet exists", () => { for (const [s] of Object.values(ANIMS)) assert.ok(existsSync(s.file), s.file); });
