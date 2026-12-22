// Ready-made arrangements. Each string is a row of a grid, each letter one photo (A gets the first photo).
import { FRAME } from "./layout.js";

const T = {
  1: [["A"]],
  2: [["AB"], ["A", "B"], ["AAB"]],
  3: [["AAB", "AAC"], ["AA", "AA", "BC"], ["ABC"], ["A", "B", "C"]],
  4: [["AB", "CD"], ["AAB", "AAC", "AAD"], ["AAA", "AAA", "BCD"]],
  5: [["BA", "BA", "CA", "CA", "DE", "DE"], ["AB", "AB", "AC", "AC", "ED", "ED"], ["AAABBB", "AAABBB", "CCDDEE"], ["AAAA", "AAAA", "BCDE"]],
  6: [["AAB", "AAC", "DEF"], ["ABC", "DEF"], ["AB", "CD", "EF"]],
  7: [["ABC", "ABD", "EFG"], ["AAB", "AAC", "AAD", "EFG"]],
  8: [["AAAB", "AAAC", "AAAD", "EFGH"], ["ABCD", "EFGH"], ["AB", "CD", "EF", "GH"]],
  9: [["ABC", "DEF", "GHI"], ["AABC", "AADE", "AAFG", "AAHI"]],
  10: [["AAAAB", "AAAAC", "AAAAD", "AAAAE", "FGHIJ"], ["ABCDE", "FGHIJ"], ["AB", "CD", "EF", "GH", "IJ"]],
  11: [["AAAABBCC", "AAAABBCC", "AAAADEFG", "AAAAHIJK"]],
  12: [["ABCD", "EFGH", "IJKL"], ["ABC", "DEF", "GHI", "JKL"]],
};
const GAP = 4;  // mm

/** Grid cells {x, y, w, h} of a template, in photo order. */
export function cells(rows) {
  const box = {};
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const b = (box[ch] ||= { x0: x, y0: y, x1: x, y1: y });
    b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
  }));
  return Object.keys(box).sort().map(k => ({ x: box[k].x0, y: box[k].y0, w: box[k].x1 - box[k].x0 + 1, h: box[k].y1 - box[k].y0 + 1 }));
}

export const templatesFor = n => T[n] || [];

/** Layout items of a template in the artwork area (mm); the photos are cropped to their cells. */
export function templateItems(rows, framed, { w, h }) {
  const f = framed ? FRAME.framed : FRAME.plain;
  const ux = (w - 24 + GAP) / rows[0].length, uy = (h - 27 + GAP) / rows.length;  // 12 mm side margins, 7 mm season stripe + 20 mm binding
  return cells(rows).map((c, z) => {
    const width = c.w * ux - GAP, height = c.h * uy - GAP;
    const round = v => +v.toFixed(2);
    return { cx: round(12 + c.x * ux + width / 2), cy: round(h - 20 - c.y * uy - height / 2), pw: round(width - 2 * f.side), ph: round(height - f.top - f.bot), rot: 0, z };
  });
}

/** Index of the template a stored layout was made from (-1: automatic or changed by hand). */
export function templateOf(layout, framed, area) {
  if (!layout) return -1;
  const key = items => JSON.stringify(items.map(i => [i.cx, i.cy, i.pw, i.ph, i.rot]));
  return templatesFor(layout.length).findIndex(t => key(templateItems(t, framed, area)) === key(layout));
}
