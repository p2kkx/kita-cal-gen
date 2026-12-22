// Photo editor on top of the page picture: move, scale, rotate, portrait/landscape, layer order, arrangement.
// Coordinates: items are {cx, cy, pw, rot, portrait?, z} in mm from the bottom left of the artwork half (297 x 210), like render_core.py.
import { state, update } from "../app.js";
import { getPhoto } from "../store.js";
import { geom } from "../viewer.js";
import { autoLayout, frameSize, photoHeight, shownIds, AREA } from "./layout.js";
import { cropBox } from "./crop_math.js";
import { templateOf } from "./templates.js";
import { focusCrop } from "./tray.js";

const NS = "http://www.w3.org/2000/svg";
const $ = id => document.getElementById(id);
const MARGIN = 10, BIND = 20, STRIPE = 7, ROT_ARM = 9, OVERHANG = 15;  // mm: side margin, binding clearance, season stripe, rotation handle, how far a frame may stick out
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const PAGE_H = 420;

let selected = 0, lastPage = null, seq = 0;
let dragging = false;  // the overlay must not be rebuilt under the pointer
let ctx = null;  // {page, ids, framed, cur, custom} of the page being edited

// --- thumbnails with the photo's own crop, so the editor shows what the PDF will print
const thumbs = new Map();
async function cropThumb(id, crop, aspect) {
  const key = `${id}|${JSON.stringify(crop || {})}|${aspect}`;
  if (thumbs.has(key)) return thumbs.get(key);
  const bmp = await createImageBitmap(await getPhoto(id)), c = crop || {}, rotate = c.rotate || 0;
  const box = cropBox(bmp.width, bmp.height, aspect, c.zoom || 1, c.offset_x || 0, c.offset_y || 0, rotate);
  const outW = aspect >= 1 ? 500 : Math.round(500 * aspect), outH = Math.round(outW / aspect), k = outW / (box.right - box.left);
  const cv = Object.assign(document.createElement("canvas"), { width: outW, height: outH }), g = cv.getContext("2d");
  g.translate(-box.left * k, -box.top * k);
  g.translate(box.rw * k / 2, box.rh * k / 2);
  g.rotate(rotate * Math.PI / 180);
  g.drawImage(bmp, -bmp.width * k / 2, -bmp.height * k / 2, bmp.width * k, bmp.height * k);
  bmp.close();
  const url = URL.createObjectURL(await new Promise(r => cv.toBlob(r, "image/jpeg", 0.8)));  // shortcut: old crops stay cached until reload
  thumbs.set(key, url);
  return url;
}

const norm = cur => { [...cur.keys()].sort((a, b) => (cur[a].z ?? a) - (cur[b].z ?? b) || a - b).forEach((i, rank) => { cur[i].z = rank; }); return cur; };

/** Is the photo editor on top of the page right now (month page with photos, bare page shown)? */
export const editorActive = () => state.page !== "cover" && !state.final && shownIds(state.project, state.page).length > 0;

export async function renderOverlay() {
  if (dragging) return;  // the drop redraws
  const my = ++seq, svg = $("overlay"), tools = $("lay-tools"), p = state.project, page = state.page;
  const ids = shownIds(p, page);
  tools.hidden = ids.length === 0;
  $("lay-final").checked = !!state.final;
  const view = $("view");
  const active = ids.length > 0 && !state.final && view.dataset.mode === "bare";
  if (page !== lastPage) { selected = 0; lastPage = page; }
  if (!active) { svg.replaceChildren(); ctx = null; for (const id of ["lay-size", "lay-rot", "lay-portrait", "lay-back", "lay-front"]) $(id).disabled = true; fillArrange(ids.length ? "" : null); return; }
  for (const id of ["lay-size", "lay-rot", "lay-portrait", "lay-back", "lay-front"]) $(id).disabled = false;

  const framed = p.photo_frame !== false;
  const custom = p.layouts?.[page]?.length === ids.length;
  const cur = norm((custom ? p.layouts[page] : autoLayout(ids.length, framed)).map(b => ({ ...b })));
  selected = Math.min(selected, ids.length - 1);
  const urls = await Promise.all(ids.map((id, i) => cropThumb(id, p.photos[id].crop, cur[i].pw / photoHeight(cur[i].pw, cur[i].portrait, cur[i].ph))));
  if (my !== seq || dragging) return;  // a newer render replaced this one, or a photo was grabbed meanwhile
  const free = custom && templateOf(p.layouts[page], framed, AREA) === -1;
  ctx = { page, ids, framed, cur, custom, free };

  const b = geom.bleed;
  svg.setAttribute("viewBox", `${-b} ${-b} ${AREA.w + 2 * b} ${PAGE_H + 2 * b}`);
  svg.replaceChildren();
  const el = (n, a, parent = svg) => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); parent.appendChild(e); return e; };
  const defs = el("defs", {});
  const sh = el("filter", { id: "lay-shadow", x: "-10%", y: "-10%", width: "130%", height: "130%" }, defs);
  el("feDropShadow", { dx: 1.2, dy: 1.5, stdDeviation: 1.2, "flood-color": "#000", "flood-opacity": 0.3 }, sh);
  // guides: red = please keep free (binding, side margins), green = season stripe, dashed = safe area
  el("rect", { x: 0, y: 0, width: AREA.w, height: BIND, fill: "#e03131", opacity: 0.16, "pointer-events": "none" });
  el("rect", { x: 0, y: BIND, width: MARGIN, height: AREA.h - BIND, fill: "#e03131", opacity: 0.16, "pointer-events": "none" });
  el("rect", { x: AREA.w - MARGIN, y: BIND, width: MARGIN, height: AREA.h - BIND, fill: "#e03131", opacity: 0.16, "pointer-events": "none" });
  el("rect", { x: 0, y: AREA.h - STRIPE, width: AREA.w, height: STRIPE, fill: "#2f9e44", opacity: 0.2, "pointer-events": "none" });
  el("rect", { x: MARGIN, y: BIND, width: AREA.w - 2 * MARGIN, height: AREA.h - BIND - STRIPE, fill: "none", stroke: "#c92a2a", "stroke-width": 0.4, "stroke-dasharray": "3 2", "pointer-events": "none" });
  el("rect", { x: 0, y: 0, width: AREA.w, height: PAGE_H, fill: "none", stroke: "#e03131", "stroke-width": 0.4, "pointer-events": "none" });  // trim edge

  const groups = [], parts = [];
  const draw = i => {
    const c = cur[i], f = frameSize(c.pw, framed, c.portrait, c.ph), { frame, img, hs, hr, stem } = parts[i], ph = photoHeight(c.pw, c.portrait, c.ph);
    frame.setAttribute("x", -f.w / 2); frame.setAttribute("y", -f.h / 2); frame.setAttribute("width", f.w); frame.setAttribute("height", f.h);
    img.setAttribute("x", -c.pw / 2); img.setAttribute("y", -f.h / 2 + f.top); img.setAttribute("width", c.pw); img.setAttribute("height", ph);
    hs.setAttribute("x", f.w / 2 - 3); hs.setAttribute("y", f.h / 2 - 3);
    hr.setAttribute("cy", -f.h / 2 - ROT_ARM); stem.setAttribute("y1", -f.h / 2); stem.setAttribute("y2", -f.h / 2 - ROT_ARM);
    groups[i].setAttribute("transform", `translate(${c.cx} ${AREA.h - c.cy}) rotate(${-c.rot})`);
  };
  const order = [...cur.keys()].sort((a, b) => cur[a].z - cur[b].z);  // back to front
  for (const i of order) {
    const grp = el("g", { class: "photo" + (i === selected ? " sel" : ""), "data-i": i }); groups[i] = grp;
    const frame = el("rect", { class: "frame", fill: "#fff", rx: 1, filter: framed ? "url(#lay-shadow)" : "none" }, grp);
    const img = el("image", { href: urls[i], preserveAspectRatio: "xMidYMid slice" }, grp);
    const stem = el("line", { class: "handle", x1: 0, x2: 0, stroke: "#e8590c", "stroke-width": 0.5 }, grp);
    const hr = el("circle", { class: "handle rot", cx: 0, r: 3, fill: "#fff", stroke: "#e8590c", "stroke-width": 0.8 }, grp);
    const hs = el("rect", { class: "handle scale", width: 6, height: 6, fill: "#e8590c" }, grp);
    parts[i] = { frame, img, hs, hr, stem };
    draw(i);
    grp.addEventListener("pointerdown", e => start(e, i, grp, "move"));
    hs.addEventListener("pointerdown", e => { e.stopPropagation(); start(e, i, hs, "scale"); });
    hr.addEventListener("pointerdown", e => { e.stopPropagation(); start(e, i, hr, "rotate"); });
  }
  ctx.draw = draw; ctx.svg = svg; ctx.groups = groups;
  label();
  fillArrange(custom ? "custom" : "auto");

  function start(e, i, target, mode) {
    e.preventDefault();
    selected = i;
    focusCrop(ids[i]);
    groups.forEach((x, j) => x.classList.toggle("sel", j === i));
    label();
    const pt = ev => { const q = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse()); return { x: q.x, y: AREA.h - q.y }; };
    const from = pt(e), orig = { ...cur[i] };
    const dist0 = Math.hypot(from.x - orig.cx, from.y - orig.cy) || 1;
    let moved = false, hoverTarget = null;
    const setHover = j => { if (j === hoverTarget) return; if (hoverTarget != null) groups[hoverTarget].classList.remove("target"); hoverTarget = j; if (j != null) groups[j].classList.add("target"); };
    dragging = true;
    target.setPointerCapture?.(e.pointerId);
    target.onpointermove = ev => {
      const q = pt(ev), c = cur[i];
      if (mode === "move") { c.cx = orig.cx + q.x - from.x; c.cy = orig.cy + q.y - from.y; }
      else if (mode === "scale") resize(c, orig, orig.pw * Math.hypot(q.x - orig.cx, q.y - orig.cy) / dist0);
      else c.rot = Math.max(-45, Math.min(45, Math.round(Math.atan2(-(q.x - orig.cx), q.y - orig.cy) * 180 / Math.PI * 2) / 2));
      clampInside(i, orig); moved = true; draw(i); label();
      if (mode === "move" && !ctx.free) {  // show which photo would be replaced
        const j = cur.findIndex((o, k) => k !== i && overFrame(c, o, framed));
        setHover(j >= 0 ? j : null);
      }
    };
    target.onpointerup = target.onpointercancel = () => {
      target.onpointermove = target.onpointerup = target.onpointercancel = null;
      dragging = false;
      if (mode === "move" && !ctx.free) {  // not free: dragging onto another photo swaps them instead of moving freely
        const j = moved ? cur.findIndex((o, k) => k !== i && overFrame(cur[i], o, framed)) : -1;
        if (j >= 0) update(pr => { const s = pr.slots[page], a = s.indexOf(ids[i]), b = s.indexOf(ids[j]); [s[a], s[b]] = [s[b], s[a]]; });
        else renderOverlay();  // not dropped on another photo: snap back, nothing changes
      } else if (moved) save(); else renderOverlay();
    };
  }
}

/** Is `a`'s centre over `b`'s frame (used to detect a drop onto another photo)? */
const overFrame = (a, b, framed) => { const f = frameSize(b.pw, framed, b.portrait, b.ph); return Math.abs(a.cx - b.cx) <= f.w / 2 && Math.abs(a.cy - b.cy) <= f.h / 2; };

/** Set the width of a photo; a template cell keeps its shape. */
function resize(c, orig, pw) {
  c.pw = Math.min(200, Math.max(30, pw));
  if (orig.ph) c.ph = orig.ph * c.pw / orig.pw;
}

/** A frame may stick out OVERHANG mm over the page edges (into the bleed, it is trimmed there).
 * `from`: where it started; a photo that is already further out (or larger than the page) is not pulled back with a jump. */
function clampInside(i, from = ctx.cur[i]) {
  const c = ctx.cur[i], f = frameSize(c.pw, ctx.framed, c.portrait, c.ph);
  const within = (v, a, b, start) => Math.min(Math.max(a, b, start), Math.max(Math.min(a, b, start), v));
  c.cx = within(c.cx, -OVERHANG + f.w / 2, AREA.w + OVERHANG - f.w / 2, from.cx);
  c.cy = within(c.cy, -5 + f.h / 2, AREA.h + OVERHANG - f.h / 2, from.cy);
}

function label() {
  if (!ctx) return;
  const b = ctx.cur[selected];
  $("lay-size").value = b.pw; $("lay-rot").value = b.rot; $("lay-portrait").checked = b.ph ? b.ph > b.pw : !!b.portrait;
  $("lay-size-v").textContent = Math.round(b.pw) + " mm"; $("lay-rot-v").textContent = Math.round(b.rot * 2) / 2 + "°";
}

function save() {
  const { page, cur } = ctx;
  update(pr => { (pr.layouts ||= {})[page] = norm(cur).map(b => ({ cx: +b.cx.toFixed(2), cy: +b.cy.toFixed(2), pw: +b.pw.toFixed(2), rot: +b.rot.toFixed(2), ...(b.ph ? { ph: +b.ph.toFixed(2) } : {}), ...(b.portrait ? { portrait: true } : {}), z: b.z })); });
}

/** Options: current state label, "Automatisch anordnen", then the months that have their own layout. */
function fillArrange(mode) {
  const sel = $("lay-arrange"), p = state.project;
  sel.replaceChildren();
  sel.disabled = mode === null;
  if (mode === null) return;
  sel.add(new Option(mode === "custom" ? "Anordnung: eigene" : mode === "auto" ? "Anordnung: automatisch" : "Anordnung", ""));
  sel.add(new Option("Automatisch anordnen", "auto"));
  const others = Object.keys(p.layouts || {}).filter(m => m !== state.page).sort();
  if (others.length) {
    const g = document.createElement("optgroup"); g.label = "Layout übernehmen von";
    for (const m of others) g.append(new Option(MONTHS[Number(m) - 1], m));
    sel.add(g);
  }
  sel.value = "";
}

export function initLayoutTools() {
  const size = $("lay-size"), rot = $("lay-rot");
  size.oninput = () => { if (!ctx) return; resize(ctx.cur[selected], { ...ctx.cur[selected] }, Number(size.value)); clampInside(selected); ctx.draw(selected); label(); };
  rot.oninput = () => { if (!ctx) return; ctx.cur[selected].rot = Number(rot.value); ctx.draw(selected); label(); };
  size.onchange = () => { if (ctx) { size.oninput(); save(); } };
  rot.onchange = () => { if (ctx) { rot.oninput(); save(); } };
  $("lay-portrait").onchange = e => { if (!ctx) return; const c = ctx.cur[selected];
    if (c.ph) [c.pw, c.ph] = [c.ph, c.pw]; else c.portrait = e.target.checked; clampInside(selected); save(); };
  const layer = d => { if (!ctx) return; const o = [...ctx.cur.keys()].sort((a, b) => ctx.cur[a].z - ctx.cur[b].z), r = o.indexOf(selected), t = r + d; if (t < 0 || t >= o.length) return; [ctx.cur[selected].z, ctx.cur[o[t]].z] = [ctx.cur[o[t]].z, ctx.cur[selected].z]; save(); };
  $("lay-front").onclick = () => layer(1);
  $("lay-back").onclick = () => layer(-1);
  $("lay-final").onchange = e => { state.final = e.target.checked; renderOverlay(); window.calGen.requestPreview(true); };
  $("lay-arrange").onchange = e => {
    const v = e.target.value, page = state.page, p = state.project;
    if (!v) return;
    if (v === "auto") update(pr => { delete pr.layouts?.[page]; if (pr.layouts && !Object.keys(pr.layouts).length) delete pr.layouts; });
    else {
      const from = p.layouts[v], n = shownIds(p, page).length, auto = autoLayout(n, p.photo_frame !== false);  // fewer photos: the first ones; more: the rest stay automatic
      update(pr => { (pr.layouts ||= {})[page] = Array.from({ length: n }, (_, i) => ({ ...(from[i] || auto[i]) })); });
    }
  };
}
