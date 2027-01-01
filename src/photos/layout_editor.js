// Photo editor on top of the page picture: move, scale, rotate, portrait/landscape, layer order, arrangement,
// plus (on the selected photo) panning/zooming/rotating/mirroring the image content itself inside its frame.
// Coordinates: items are {cx, cy, pw, rot, portrait?, z} in mm from the bottom left of the artwork half (297 x 210), like render_core.py.
import { state, update } from "../app.js";
import { getPhoto } from "../store.js";
import { geom } from "../viewer.js";
import { autoLayout, frameSize, photoHeight, shownIds, frameColor, AREA } from "./layout.js";
import { cropBox, cropDpi } from "./crop_math.js";
import { templateOf } from "./templates.js";
import { focusCrop } from "./tray.js";
import { hint } from "../dom.js";
import { noteChanged } from "../cat.js";

const NS = "http://www.w3.org/2000/svg";
const $ = id => document.getElementById(id);
const MARGIN = 10, BIND = 20, STRIPE = 7, ROT_ARM = 9, OVERHANG = 15;  // mm: side margin, binding clearance, season stripe, rotation handle, how far a frame may stick out
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const PAGE_H = 420;
const TEX_W = 400;  // live pan/zoom preview texture width, px

let selected = 0, lastPage = null, seq = 0;
let dragging = false;  // the overlay must not be rebuilt under the pointer
let ctx = null;  // {page, ids, framed, cur, custom, free} of the page being edited

// --- thumbnails with the photo's own crop, so the editor shows what the PDF will print
const thumbs = new Map();
function drawTexture(g, bitmap, crop, aspect, outW, outH) {
  const c = crop || {}, rotate = c.rotate || 0;
  const box = cropBox(bitmap.width, bitmap.height, aspect, c.zoom || 1, c.offset_x || 0, c.offset_y || 0, rotate);
  const k = outW / (box.right - box.left);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, outW, outH);
  g.save();
  if (c.flip_h || c.flip_v) { g.translate(outW / 2, outH / 2); g.scale(c.flip_h ? -1 : 1, c.flip_v ? -1 : 1); g.translate(-outW / 2, -outH / 2); }
  g.translate(-box.left * k + (box.rw / 2) * k, -box.top * k + (box.rh / 2) * k);
  g.rotate(rotate * Math.PI / 180);
  g.drawImage(bitmap, -bitmap.width * k / 2, -bitmap.height * k / 2, bitmap.width * k, bitmap.height * k);
  g.restore();
  return box;
}
async function cropThumb(id, crop, aspect) {
  const key = `${id}|${JSON.stringify(crop || {})}|${aspect}`;
  if (thumbs.has(key)) return thumbs.get(key);
  const bmp = await createImageBitmap(await getPhoto(id));
  const outW = aspect >= 1 ? 500 : Math.round(500 * aspect), outH = Math.round(outW / aspect);
  const cv = Object.assign(document.createElement("canvas"), { width: outW, height: outH });
  drawTexture(cv.getContext("2d"), bmp, crop, aspect, outW, outH);
  bmp.close();
  const url = URL.createObjectURL(await new Promise(r => cv.toBlob(r, "image/jpeg", 0.8)));  // shortcut: old crops stay cached until reload
  thumbs.set(key, url);
  return url;
}

// --- live pan/zoom/rotate/mirror editing of the selected photo's crop: a short-lived session with its own bitmap
// and preview canvas, redrawn synchronously on every pointer move or wheel tick, committed to the project after a short pause.
const sessions = new Map();  // id -> {bitmap, crop, canvas, ctx, timer}
const loading = new Map();  // id -> in-flight Promise<session>, so a fast flurry of wheel ticks before the bitmap loads all share one session instead of racing
async function openSession(id) {
  let s = sessions.get(id);
  if (s) return s;
  let p = loading.get(id);
  if (p) return p;
  p = (async () => {
    const s2 = { bitmap: await createImageBitmap(await getPhoto(id)), crop: { ...(state.project.photos[id].crop || {}) }, timer: null };
    s2.canvas = Object.assign(document.createElement("canvas"), { width: TEX_W, height: TEX_W });  // height is fixed up per draw
    s2.ctx = s2.canvas.getContext("2d");
    sessions.set(id, s2);
    loading.delete(id);
    return s2;
  })();
  loading.set(id, p);
  return p;
}
function liveDraw(i, id, aspect) {
  const s = sessions.get(id);
  if (!s) return null;
  const outH = Math.round(TEX_W / aspect);
  if (s.canvas.height !== outH) s.canvas.height = outH;
  const box = drawTexture(s.ctx, s.bitmap, s.crop, aspect, TEX_W, outH);
  if (ctx && ctx.parts[i]) ctx.parts[i].img.setAttribute("href", s.canvas.toDataURL("image/jpeg", 0.85));
  return box;
}
function commitSoon(id, s, aspect) {
  clearTimeout(s.timer);
  s.timer = setTimeout(() => {
    // seed the thumbnail cache with the session's own last-drawn frame: the commit's render otherwise rebuilds the
    // whole overlay and would briefly flash while cropThumb() re-decodes the same crop from scratch
    const key = `${id}|${JSON.stringify(s.crop)}|${aspect}`;
    if (!thumbs.has(key)) thumbs.set(key, s.canvas.toDataURL("image/jpeg", 0.85));
    update(pr => { pr.photos[id].crop = { ...s.crop }; }); sessions.delete(id);
  }, 500);
}

const norm = cur => { [...cur.keys()].sort((a, b) => (cur[a].z ?? a) - (cur[b].z ?? b) || a - b).forEach((i, rank) => { cur[i].z = rank; }); return cur; };

/** Is the photo editor on top of the page right now (a page with photos, bare page shown)? */
export const editorActive = () => !state.final && shownIds(state.project, state.page).length > 0;

/** Select a photo of the current page (used when the sidebar's slot grid picks one), so its handles show in the big editor too. */
export function selectShown(id) {
  const i = shownIds(state.project, state.page).indexOf(id);
  if (i < 0) return;
  selected = i;  // a render that is still loading thumbnails picks this up
  if (!ctx || ctx.ids[i] !== id) return;
  ctx.groups.forEach((x, j) => x.classList.toggle("sel", j === i));
  label();
  positionSideTools();
  updateDpiWarning();
}

export async function renderOverlay() {
  if (dragging) return;  // the drop redraws
  const my = ++seq, svg = $("overlay"), tools = $("lay-tools"), p = state.project, page = state.page;
  const ids = shownIds(p, page);
  tools.hidden = ids.length === 0;
  $("lay-final").checked = !!state.final;
  const view = $("view");
  const active = ids.length > 0 && !state.final && view.dataset.mode === "bare";
  if (page !== lastPage) { selected = 0; lastPage = page; sessions.clear(); }
  const controlIds = ["lay-size", "lay-rot", "lay-portrait", "lay-back", "lay-front", "lay-note", "lay-rotate-ccw", "lay-rotate-cw", "lay-flip-h", "lay-flip-v", "lay-crop-reset"];
  if (!active) { svg.replaceChildren(); ctx = null; for (const id of controlIds) $(id).disabled = true; fillArrange(ids.length ? "" : null); positionSideTools(); updateDpiWarning(); return; }
  for (const id of controlIds) $(id).disabled = false;

  const framed = p.photo_frame !== false;
  const frameFill = frameColor(p, page);
  const custom = p.layouts?.[page]?.length === ids.length;
  const cur = norm((custom ? p.layouts[page] : autoLayout(ids.length, framed)).map(b => ({ ...b })));
  selected = Math.min(selected, ids.length - 1);
  const urls = await Promise.all(ids.map((id, i) => cropThumb(id, p.photos[id].crop, cur[i].pw / photoHeight(cur[i].pw, cur[i].portrait, cur[i].ph))));
  if (my !== seq || dragging) return;  // a newer render replaced this one, or a photo was grabbed meanwhile
  const free = templateOf(custom ? p.layouts[page] : null, framed, AREA) === -1;  // no stored layout yet behaves like "Frei" too: free drag, not swap-only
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
    const c = cur[i], f = frameSize(c.pw, framed, c.portrait, c.ph), { frame, img, hs, hsIcon, hw, hh, hp, hr, hrIcon, stem } = parts[i], ph = photoHeight(c.pw, c.portrait, c.ph);
    frame.setAttribute("x", -f.w / 2); frame.setAttribute("y", -f.h / 2); frame.setAttribute("width", f.w); frame.setAttribute("height", f.h); frame.setAttribute("fill", frameFill);
    img.setAttribute("x", -c.pw / 2); img.setAttribute("y", -f.h / 2 + f.top); img.setAttribute("width", c.pw); img.setAttribute("height", ph);
    hs.setAttribute("x", f.w / 2 - 4); hs.setAttribute("y", f.h / 2 - 4); hsIcon.setAttribute("transform", `translate(${f.w / 2} ${f.h / 2})`);
    hw.setAttribute("transform", `translate(${f.w / 2} 0)`);
    hh.setAttribute("transform", `translate(0 ${f.h / 2})`);
    hp.setAttribute("cx", 0); hp.setAttribute("cy", -f.h / 2 + f.top + ph / 2);
    hr.setAttribute("cy", -f.h / 2 - ROT_ARM); hrIcon.setAttribute("y", -f.h / 2 - ROT_ARM); stem.setAttribute("y1", -f.h / 2); stem.setAttribute("y2", -f.h / 2 - ROT_ARM);
    groups[i].setAttribute("transform", `translate(${c.cx} ${AREA.h - c.cy}) rotate(${-c.rot})`);
  };
  const order = [...cur.keys()].sort((a, b) => cur[a].z - cur[b].z);  // back to front
  for (const i of order) {
    const grp = el("g", { class: "photo" + (i === selected ? " sel" : ""), "data-i": i }); groups[i] = grp;
    const frame = el("rect", { class: "frame", rx: 1, filter: framed ? "url(#lay-shadow)" : "none" }, grp);
    const img = el("image", { href: urls[i], preserveAspectRatio: "xMidYMid slice" }, grp);
    const hp = el("circle", { class: "handle pan", r: 3.2, fill: "#fff", stroke: "#1971c2", "stroke-width": 0.8 }, grp);
    const hw = el("line", { class: "handle format format-w", y1: -4, y2: 4, stroke: "#e8590c", "stroke-width": 2.2, "stroke-linecap": "round" }, grp);  // vertical bar: drag left/right to change the width
    const hh = el("line", { class: "handle format format-h", x1: -4, x2: 4, stroke: "#e8590c", "stroke-width": 2.2, "stroke-linecap": "round" }, grp);  // horizontal bar: drag up/down to change the height
    const stem = el("line", { class: "handle", x1: 0, x2: 0, stroke: "#e8590c", "stroke-width": 0.5 }, grp);
    const hr = el("circle", { class: "handle rot", cx: 0, r: 4, fill: "#fff", stroke: "#e8590c", "stroke-width": 0.8 }, grp);
    const hrIcon = el("text", { class: "handle rot", x: 0, "text-anchor": "middle", "dominant-baseline": "central", "font-size": 5, fill: "#e8590c", "pointer-events": "none" }, grp);
    hrIcon.textContent = "⟳";
    const hs = el("rect", { class: "handle scale", width: 8, height: 8, fill: "transparent" }, grp);
    const hsIcon = el("path", { class: "handle scale-icon", d: "M -3,-1 L -3,-3 L -1,-3 M -3,-3 L 3,3 M 1,3 L 3,3 L 3,1", stroke: "#e8590c", "stroke-width": 1, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", "pointer-events": "none" }, grp);
    parts[i] = { frame, img, hs, hsIcon, hw, hh, hp, hr, hrIcon, stem };
    draw(i);
    grp.addEventListener("pointerdown", e => start(e, i, grp, "move"));
    grp.addEventListener("wheel", e => wheelZoom(e, i), { passive: false });
    hs.addEventListener("pointerdown", e => { e.stopPropagation(); start(e, i, hs, "scale"); });
    hw.addEventListener("pointerdown", e => { e.stopPropagation(); start(e, i, hw, "width"); });
    hh.addEventListener("pointerdown", e => { e.stopPropagation(); start(e, i, hh, "height"); });
    hr.addEventListener("pointerdown", e => { e.stopPropagation(); start(e, i, hr, "rotate"); });
    hp.addEventListener("pointerdown", e => { e.stopPropagation(); startPan(e, i); });
  }
  ctx.draw = draw; ctx.svg = svg; ctx.groups = groups; ctx.parts = parts;
  label();
  fillArrange(custom ? "custom" : "auto");
  positionSideTools();

  function wheelZoom(e, i) {
    e.preventDefault();
    selected = i; focusCrop(ids[i]);
    groups.forEach((x, j) => x.classList.toggle("sel", j === i));
    const id = ids[i], aspect = cur[i].pw / photoHeight(cur[i].pw, cur[i].portrait, cur[i].ph);
    openSession(id).then(s => {
      // scale the step by how far this one event scrolled, not just its direction: a trackpad fires many small
      // events per gesture, and treating each the same as one full mouse-wheel notch made fast scrolling rocket to the clamp
      const factor = Math.max(0.5, Math.min(2, Math.pow(1.1, -e.deltaY / 100)));
      const oldZoom = s.crop.zoom || 1, newZoom = Math.max(1, Math.min(8, oldZoom * factor));
      if (newZoom !== oldZoom) {
        // offset_x/y are a fraction of the available slack, which shrinks as zoom grows: keeping them
        // unchanged silently shifted the visible centre on every tick. Recompute them so the same point stays put.
        const rot = s.crop.rotate || 0, oldBox = cropBox(s.bitmap.width, s.bitmap.height, aspect, oldZoom, s.crop.offset_x || 0, s.crop.offset_y || 0, rot);
        const cx = (oldBox.left + oldBox.right) / 2, cy = (oldBox.top + oldBox.bottom) / 2;
        const newBox = cropBox(s.bitmap.width, s.bitmap.height, aspect, newZoom, 0, 0, rot);
        const halfX = (newBox.rw - (newBox.right - newBox.left)) / 2, halfY = (newBox.rh - (newBox.bottom - newBox.top)) / 2;
        const clamp = v => Math.max(-1, Math.min(1, v));
        s.crop.offset_x = halfX > 0.001 ? clamp((cx - (newBox.right - newBox.left) / 2) / halfX - 1) : 0;
        s.crop.offset_y = halfY > 0.001 ? clamp((cy - (newBox.bottom - newBox.top) / 2) / halfY - 1) : 0;
        s.crop.zoom = newZoom;
      }
      liveDraw(i, id, aspect);
      commitSoon(id, s, aspect);
      label(); updateDpiWarning();
    });
  }

  function startPan(e, i) {
    e.preventDefault();
    selected = i; focusCrop(ids[i]);
    groups.forEach((x, j) => x.classList.toggle("sel", j === i));
    const id = ids[i], aspect = cur[i].pw / photoHeight(cur[i].pw, cur[i].portrait, cur[i].ph), target = parts[i].hp;
    const pxPerMm = svg.getScreenCTM().a || 1;
    let last = [e.clientX, e.clientY], s = null, pendingDx = 0, pendingDy = 0, pendingUp = false;
    dragging = true;
    target.setPointerCapture?.(e.pointerId);
    const applyDelta = (dxScreen, dyScreen) => {
      const box = cropBox(s.bitmap.width, s.bitmap.height, aspect, s.crop.zoom || 1, s.crop.offset_x || 0, s.crop.offset_y || 0, s.crop.rotate || 0);
      const k = TEX_W / (box.right - box.left), vw = box.right - box.left, vh = box.bottom - box.top;
      const toTex = dScreen => dScreen * TEX_W / (cur[i].pw * pxPerMm);  // screen px -> preview-texture px
      const clamp = v => Math.max(-1, Math.min(1, v));
      s.crop.offset_x = box.rw - vw > 0 ? clamp((s.crop.offset_x || 0) - (toTex(dxScreen) / k) * 2 / (box.rw - vw)) : 0;
      s.crop.offset_y = box.rh - vh > 0 ? clamp((s.crop.offset_y || 0) - (toTex(dyScreen) / k) * 2 / (box.rh - vh)) : 0;
      liveDraw(i, id, aspect); updateDpiWarning();
    };
    // the bitmap loads asynchronously: a move (or even the drop) arriving before it is ready is queued, not lost
    target.onpointermove = ev => {
      const dxScreen = ev.clientX - last[0], dyScreen = ev.clientY - last[1]; last = [ev.clientX, ev.clientY];
      if (s) applyDelta(dxScreen, dyScreen); else { pendingDx += dxScreen; pendingDy += dyScreen; }
    };
    target.onpointerup = target.onpointercancel = () => {
      target.onpointermove = target.onpointerup = target.onpointercancel = null;
      dragging = false;
      if (s) commitSoon(id, s, aspect); else pendingUp = true;
    };
    openSession(id).then(sess => {
      s = sess;
      if (pendingDx || pendingDy) applyDelta(pendingDx, pendingDy);
      if (pendingUp) commitSoon(id, s, aspect);
    });
  }

  function start(e, i, target, mode) {
    e.preventDefault();
    selected = i;
    focusCrop(ids[i]);
    groups.forEach((x, j) => x.classList.toggle("sel", j === i));
    label(); positionSideTools();
    const pt = ev => { const q = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse()); return { x: q.x, y: AREA.h - q.y }; };
    const from = pt(e), orig = { ...cur[i] };
    const dist0 = Math.hypot(from.x - orig.cx, from.y - orig.cy) || 1;
    // how far the pointer went along the photo's own width (0) or height (90), which are tilted with the photo
    const along = (q, deg) => { const a = (orig.rot + deg) * Math.PI / 180; return (q.x - from.x) * Math.cos(a) + (q.y - from.y) * Math.sin(a); };
    let moved = false, hoverTarget = null, lastQ = from;
    const setHover = j => { if (j === hoverTarget) return; if (hoverTarget != null) groups[hoverTarget].classList.remove("target"); hoverTarget = j; if (j != null) groups[j].classList.add("target"); };
    dragging = true;
    target.setPointerCapture?.(e.pointerId);
    target.onpointermove = ev => {
      const q = pt(ev), c = cur[i];
      lastQ = q;
      if (mode === "move") { c.cx = orig.cx + q.x - from.x; c.cy = orig.cy + q.y - from.y; }
      else if (mode === "scale") resize(c, orig, orig.pw * Math.hypot(q.x - orig.cx, q.y - orig.cy) / dist0);
      else if (mode === "width") resizeWidth(c, orig, orig.pw + 2 * along(q, 0));
      else if (mode === "height") resizeHeight(c, orig, photoHeight(orig.pw, orig.portrait, orig.ph) - 2 * along(q, 90));
      else c.rot = Math.max(-45, Math.min(45, Math.round(Math.atan2(-(q.x - orig.cx), q.y - orig.cy) * 180 / Math.PI * 2) / 2));
      clampInside(i, orig); moved = true; draw(i); label(); positionSideTools();
      if (mode === "move" && !ctx.free) {  // show which photo would be replaced: by the pointer, not the dragged photo's own centre
        const j = cur.findIndex((o, k) => k !== i && overFrame(q.x, q.y, o, framed));
        setHover(j >= 0 ? j : null);
      }
    };
    target.onpointerup = target.onpointercancel = () => {
      target.onpointermove = target.onpointerup = target.onpointercancel = null;
      dragging = false;
      if (mode === "move" && !ctx.free) {  // not free: dragging onto another photo swaps them instead of moving freely
        const j = moved ? cur.findIndex((o, k) => k !== i && overFrame(lastQ.x, lastQ.y, o, framed)) : -1;
        if (j >= 0) update(pr => { const s = pr.slots[page], a = s.indexOf(ids[i]), b = s.indexOf(ids[j]); [s[a], s[b]] = [s[b], s[a]]; });
        else renderOverlay();  // not dropped on another photo: snap back, nothing changes
      } else if (moved) save(); else renderOverlay();
    };
  }
}

/** Is the point (x, y) over `b`'s frame (used to detect a drop onto another photo)? */
const overFrame = (x, y, b, framed) => { const f = frameSize(b.pw, framed, b.portrait, b.ph); return Math.abs(x - b.cx) <= f.w / 2 && Math.abs(y - b.cy) <= f.h / 2; };

/** Set the width of a photo; a template cell keeps its shape. */
function resize(c, orig, pw) {
  c.pw = Math.min(200, Math.max(30, pw));
  if (orig.ph) c.ph = orig.ph * c.pw / orig.pw;
}

/** Change only the width (the right-centre handle): the height stays as it is, so the photo's format changes. */
function resizeWidth(c, orig, pw) {
  c.ph = orig.ph ?? photoHeight(orig.pw, orig.portrait, orig.ph);
  c.pw = Math.min(200, Math.max(30, pw));
}

/** Change only the height (the bottom-centre handle): the width stays as it is, so the photo's format changes. */
function resizeHeight(c, orig, ph) {
  c.pw = orig.pw;
  c.ph = Math.min(300, Math.max(20, ph));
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
  const b = ctx.cur[selected], id = ctx.ids[selected], photo = state.project.photos[id], c = sessions.get(id)?.crop ?? photo.crop ?? {};
  $("lay-size").value = b.pw; $("lay-rot").value = b.rot; $("lay-portrait").checked = b.ph ? b.ph > b.pw : !!b.portrait;
  $("lay-size-v").textContent = Math.round(b.pw) + " mm"; $("lay-rot-v").textContent = Math.round(b.rot * 2) / 2 + "°";
  if (document.activeElement !== $("lay-note")) $("lay-note").value = c.note || "";
}

/** DPI warning for the selected photo, as a small popup near it (the sidebar no longer shows it inline). */
let dpiPopup = null;
function updateDpiWarning() {
  if (!dpiPopup) { dpiPopup = document.createElement("div"); dpiPopup.id = "dpi-warn"; dpiPopup.className = "warn"; dpiPopup.hidden = true; document.querySelector("main").append(dpiPopup); }  // inside main: moves with the page when it scrolls
  if (!ctx) { dpiPopup.hidden = true; return; }
  const i = selected, id = ctx.ids[i], p = state.project, photo = p.photos[id];
  if (!photo?.width) { dpiPopup.hidden = true; return; }
  const c = sessions.get(id)?.crop ?? photo.crop ?? {};
  const aspect = ctx.cur[i].pw / photoHeight(ctx.cur[i].pw, ctx.cur[i].portrait, ctx.cur[i].ph);
  const box = cropBox(photo.width, photo.height, aspect, c.zoom || 1, c.offset_x || 0, c.offset_y || 0, c.rotate || 0);
  const minDpi = p.print?.min_dpi ?? 150;
  const low = cropDpi(box, ctx.cur[i].pw) < minDpi;
  dpiPopup.hidden = !low;
  if (!low) return;
  dpiPopup.textContent = `GERINGE AUFLÖSUNG: dieses Foto druckt mit weniger als ${minDpi} dpi`;
  const rect = ctx.groups[i].querySelector(".frame").getBoundingClientRect();
  const main = dpiPopup.parentElement.getBoundingClientRect();
  dpiPopup.style.left = Math.max(4, rect.left - main.left) + "px";
  dpiPopup.style.top = Math.max(4, rect.top - main.top - 26) + "px";
}

/** Float the rotate/mirror buttons beside the selected photo on wide screens; on narrow ones they stay in the bottom bar (CSS). */
/** A fixed spot to the left of the page (not tracking the selected photo, so it never jumps while dragging). */
function positionSideTools() {
  const el = $("lay-image-tools");
  const wide = matchMedia("(min-width: 900px)").matches;
  el.style.display = wide && !ctx ? "none" : "";  // nothing to edit (finished page): no floating buttons
  if (!ctx || !wide) { el.style.right = el.style.top = ""; return; }
  const sheet = $("sheet").getBoundingClientRect();
  el.style.right = Math.max(4, innerWidth - sheet.left + 12) + "px";  // right-anchored: no need to know the column's own width
  el.style.top = Math.max(4, sheet.top + 20) + "px";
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
    for (const m of others) g.append(new Option(m === "cover" ? "Titelseite" : MONTHS[Number(m) - 1], m));
    sel.add(g);
  }
  sel.value = "";
}

export function initLayoutTools() {
  $("lay-image-tools").insertAdjacentHTML("afterbegin", hint("Anklicken = Foto auswählen<br>Ziehen = Foto verschieben<br>Mausrad über dem Bild = zoomen<br>Mittlerer Punkt ziehen = Bildausschnitt verschieben"));
  const size = $("lay-size"), rot = $("lay-rot");
  size.oninput = () => { if (!ctx) return; resize(ctx.cur[selected], { ...ctx.cur[selected] }, Number(size.value)); clampInside(selected); ctx.draw(selected); label(); positionSideTools(); };
  rot.oninput = () => { if (!ctx) return; ctx.cur[selected].rot = Number(rot.value); ctx.draw(selected); label(); positionSideTools(); };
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
    document.dispatchEvent(new Event("photos-changed"));  // the sidebar highlights the active template
  };
  const cropPatch = patch => { if (!ctx) return; const id = ctx.ids[selected]; update(pr => { Object.assign((pr.photos[id].crop ||= {}), patch); }); };
  $("lay-note").oninput = e => { cropPatch({ note: e.target.value }); noteChanged(e.target.value); };
  $("lay-rotate-cw").onclick = () => { if (!ctx) return; const id = ctx.ids[selected], r = state.project.photos[id].crop?.rotate || 0; cropPatch({ rotate: (r + 90) % 360 }); };
  $("lay-rotate-ccw").onclick = () => { if (!ctx) return; const id = ctx.ids[selected], r = state.project.photos[id].crop?.rotate || 0; cropPatch({ rotate: (r + 270) % 360 }); };
  $("lay-flip-h").onclick = () => { if (!ctx) return; const id = ctx.ids[selected]; cropPatch({ flip_h: !state.project.photos[id].crop?.flip_h }); };
  $("lay-flip-v").onclick = () => { if (!ctx) return; const id = ctx.ids[selected]; cropPatch({ flip_v: !state.project.photos[id].crop?.flip_v }); };
  $("lay-crop-reset").onclick = () => { if (!ctx) return; const id = ctx.ids[selected]; clearTimeout(sessions.get(id)?.timer); sessions.delete(id); update(pr => { pr.photos[id].crop = { ...(pr.photos[id].crop || {}), rotate: 0, zoom: 1, offset_x: 0, offset_y: 0, flip_h: false, flip_v: false }; }); };
  const follow = new ResizeObserver(positionSideTools);  // the page is resized a moment after the window, sidebar or toolbar
  follow.observe($("sheet")); follow.observe($("stage"));
  addEventListener("resize", () => { positionSideTools(); updateDpiWarning(); });
}
