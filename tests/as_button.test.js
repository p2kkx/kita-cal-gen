import test from "node:test";
import assert from "node:assert/strict";
import { asButton } from "../src/dom.js";

test("asButton: Enter and Space click, keys from inner buttons do not", () => {
  let clicks = 0;
  const el = { dataset: {}, setAttribute() {}, click: () => clicks++ };
  asButton(el, "k", "Platz 1");
  const press = (key, target = el) => el.onkeydown({ key, target, preventDefault() {} });
  press("Enter"); press(" "); press("a"); press("Enter", {});
  assert.equal(clicks, 2);
  assert.equal(el.tabIndex, 0);
});
