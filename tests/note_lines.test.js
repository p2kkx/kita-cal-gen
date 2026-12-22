import test from "node:test";
import assert from "node:assert/strict";
import { assignLines } from "../src/editors/note_lines.js";

const ids = ["a", "b", "c", "d"];
test("editing a line keeps every note at its photo", () => assert.deepEqual(assignLines(["x", "y"], ["a", "c"], ["x", "y!"], ids), ["a", "c"]));
test("deleting a line does not move the others", () => assert.deepEqual(assignLines(["x", "y", "z"], ["a", "b", "c"], ["x", "z"], ids), ["a", "c"]));
test("a new line goes to a photo without a note", () => assert.deepEqual(assignLines(["x", "z"], ["a", "c"], ["x", "", "z"], ids), ["a", "b", "c"]));
test("more lines than photos are refused", () => assert.equal(assignLines(["x"], ["a"], ["1", "2"], ["a"]), null));
test("identical lines are not counted twice", () => assert.deepEqual(assignLines(["x", "x"], ["a", "b"], ["x"], ids), ["a"]));
