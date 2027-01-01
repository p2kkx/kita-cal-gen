// "Photos" section: upload photos into the tray of the current page, drag them into the slots, crop them.
import { putPhoto, getPhoto, deletePhoto } from "../store.js";
import { workingCopy } from "./work.js";
import { state, update, PAGES } from "../app.js";
import { MAX_PHOTOS } from "./sync.js";
import { AREA, autoLayout, shownIds, growLayout } from "./layout.js";
import { templatesFor, templateItems, templateOf, cells } from "./templates.js";
import { selectShown } from "./layout_editor.js";
import { hint, esc, asButton } from "../dom.js";

const MAX_PX = 3500;  // long edge of the stored working copy
const urls = new Map();
let selected = null;  // tray photo chosen for click-to-place
let cropId = null;    // placed photo highlighted in the slot grid (selected in the big page editor)
let active = null;    // the drawn photos panel: {box, page, redraw}
let redrawCount = 0;
export const redraws = () => redrawCount;

const slotsOf = (project, page) => {
  const s = (project.slots[page] ||= []);
  while (s.length < MAX_PHOTOS) s.push(null);  // projects saved with fewer slots get the extra ones
  return s;
};
const thumb = async id => urls.get(id) || (urls.set(id, URL.createObjectURL(await getPhoto(id))), urls.get(id));

// large preview of a tray photo while hovering it
function zoomBox() {
  let z = document.getElementById("photo-zoom");
  if (!z) { z = Object.assign(document.createElement("div"), { id: "photo-zoom" }); z.append(document.createElement("img"), Object.assign(document.createElement("div"), { className: "caption" })); z.style.display = "none"; document.body.append(z); }
  return z;
}
async function showZoom(id, name, e) {
  const z = zoomBox();
  z.querySelector(".caption").textContent = name;  // file name below the picture
  z.querySelector("img").src = await thumb(id);
  z.style.display = "block";
  moveZoom(e);
}
function moveZoom(e) {
  const z = zoomBox(), w = z.offsetWidth || 440, h = z.offsetHeight || 340;
  z.style.left = Math.min(e.clientX + 18, innerWidth - w - 8) + "px";
  z.style.top = Math.max(8, Math.min(e.clientY - h / 2, innerHeight - h - 8)) + "px";
}
const hideZoom = () => { zoomBox().style.display = "none"; };

/** Highlight `id`'s slot in the grid (used when the big page editor selects a photo). */
export function focusCrop(id) {
  cropId = id;
  if (active && active.box.isConnected && state.section === "photos" && state.page === active.page) active.redraw();
}

/** Buttons for "automatic" and the ready-made arrangements that fit the number of photos on the page. */
function drawTemplates(box, project, page, redraw) {
  const n = shownIds(project, page).length;
  if (!n) { box.innerHTML = `<p class="hint">Sobald Fotos in den Plätzen liegen, erscheinen hier passende Vorlagen.</p>`; return; }
  const framed = project.photo_frame !== false, size = AREA;
  const layout = project.layouts?.[page]?.length === n ? project.layouts[page] : null;
  const current = templateOf(layout, framed, size);
  const choose = (label, rects, active, apply) => {
    const b = Object.assign(document.createElement("button"), { title: label, className: active ? "active" : "" });
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-pressed", String(active));
    b.innerHTML = rects;
    b.onclick = () => { update(apply); redraw(); };
    box.append(b);
  };
  choose("Frei", "<span>Frei</span>", current === -1, p => {
    const base = layout || autoLayout(n, framed);
    // shortcut: a 0.0001mm nudge keeps this from ever matching a template exactly, so "Frei" always shows active once chosen; upgrade only if exact-position reproducibility ever matters.
    (p.layouts ||= {})[page] = base.map((it, i) => (i === 0 ? { ...it, cx: it.cx + 0.0001 } : { ...it }));
  });
  templatesFor(n).forEach((t, i) => {
    const [w, h] = [t[0].length, t.length], ux = size.w / w, uy = size.h / h;
    const rects = cells(t).map(c => `<rect x="${c.x * ux + 3}" y="${c.y * uy + 3}" width="${c.w * ux - 6}" height="${c.h * uy - 6}"/>`).join("");
    choose(`Vorlage ${i + 1}`, `<svg viewBox="0 0 ${size.w} ${size.h}">${rects}</svg>`, current === i, p => { (p.layouts ||= {})[page] = templateItems(t, framed, size); });
  });
  box.insertAdjacentHTML("beforeend", hint("Vorlage wählen oder die Fotos auf der Seite frei verschieben. Das erste Foto bekommt den größten Platz. Bei einer Vorlage tauschen zwei Fotos ihren Platz, wenn man eins auf das andere zieht."));
}

/** Store the files as photos of `page` ("cover" or "01".."12"); EXIF rotation is applied, the long edge is capped. */
export async function addPhotos(files, page) {
  for (const file of files) {
    const copy = await workingCopy(file, MAX_PX);
    if (!copy) continue;
    const { blob, width, height } = copy;
    const id = "p" + Math.random().toString(36).slice(2, 10);
    await putPhoto(id, blob);
    update(p => { p.photos[id] = { name: file.name, month: page, width, height }; });
  }
  document.dispatchEvent(new Event("photos-changed"));
  if (!localStorage.getItem("cal-gen-web.backup-hint")) {
    localStorage.setItem("cal-gen-web.backup-hint", "1");
    const t = Object.assign(document.createElement("div"), { id: "toast", textContent: "Tipp: Die Fotos liegen nur in diesem Browser. Unter „Speichern“ kannst du dein Projekt herunterladen." });
    document.body.append(t);
    setTimeout(() => t.remove(), 12000);
  }
}

export const photosSection = {
  id: "photos", title: "Fotos", perPage: true,
  render(box, { project }) {
    const page = state.page;
    const slots = slotsOf(project, page);
    const focused = box.contains(document.activeElement) ? document.activeElement.dataset.key : null;  // the redraw replaces the element
    box.innerHTML = `<h2>${page === "cover" ? "Titelbild" : "Fotos für " + document.querySelector(`#page option[value="${page}"]`).textContent.replace(/ \(\d+\)$/, "")}</h2>
      <h3>Ablage</h3>
      <div id="tray"><p class="hint empty">Fotos hierher ziehen oder <label class="link">Dateien wählen<input type="file" accept="image/*" multiple class="visually-hidden"></label></p></div>
      <h3>Plätze ${hint("Foto aus der Ablage in einen Platz ziehen (oder Foto anklicken, dann den Platz). Bis zu 12 Fotos; die Anordnung passt sich der Anzahl an. Zum Bearbeiten das Foto in der Vorschau anklicken.")}</h3>
      <label class="row check"><span>Fotos mit Rahmen</span><input id="photo-frame" type="checkbox" ${project.photo_frame === false ? "" : "checked"}></label>
      <div id="slots" class="month"></div>
      <h3>Anordnung</h3><div id="templates"></div>
      <p><button id="photos-next" class="primary">Fertig – nächste Seite ▶</button></p>`;
    redrawCount++;
    const redraw = () => { this.render(box, { project }); };
    active = { box, page, redraw };
    const place = (id, i) => update(p => { const s = slotsOf(p, page); s[i] = id; growLayout(p, page); });

    box.querySelector("#photo-frame")?.addEventListener("change", e => {
      update(p => {
        const framed = e.target.checked;
        for (const [m, lay] of Object.entries(p.layouts || {})) {  // template cells include the frame: fit them again
          const t = templateOf(lay, p.photo_frame !== false, AREA);
          if (t >= 0) p.layouts[m] = templateItems(templatesFor(lay.length)[t], framed, AREA);
        }
        p.photo_frame = framed;
      });
      redraw();
    });
    const choices = box.querySelector("#templates");
    if (choices) drawTemplates(choices, project, page, redraw);
    const slotsEl = box.querySelector("#slots");
    slots.forEach((id, i) => {
      const el = document.createElement("div");
      el.className = "slot" + (id && cropId === id ? " current" : "") + (id && project.photos[id]?.crop?.disabled ? " off" : "");
      el.innerHTML = id ? `<button class="slot-remove" title="Aus diesem Platz entfernen (kommt zurück in die Ablage)" aria-label="Foto aus Platz ${i + 1} entfernen">×</button>` : `<span>${i + 1}</span>`;
      if (id) { thumb(id).then(u => { el.style.backgroundImage = `url(${u})`; }); el.draggable = true; }
      asButton(el, `slot-${i}`, id ? `Platz ${i + 1}: ${project.photos[id]?.name || "Foto"}` : `Platz ${i + 1}, leer`);
      el.ondragstart = e => e.dataTransfer.setData("text/plain", JSON.stringify({ id, from: i }));
      el.ondragover = e => e.preventDefault();
      el.ondrop = e => {
        e.preventDefault();
        const d = JSON.parse(e.dataTransfer.getData("text/plain") || "null");
        if (!d) return;
        update(p => { const s = slotsOf(p, page); if (d.from === "tray") s[i] = d.id; else [s[d.from], s[i]] = [s[i], s[d.from]]; growLayout(p, page); });
        cropId = d.id;  // show the editor right away
        redraw();
        selectShown(cropId);
      };
      el.onclick = () => {
        if (selected) { place(selected, i); cropId = selected; selected = null; }
        else if (id) {
          if (project.photos[id]?.crop?.disabled) update(p => { delete p.photos[id].crop.disabled; });  // the big editor cannot reach a left-out photo: re-enable it here
          cropId = id;
        } else return;
        redraw();
        selectShown(cropId);
      };
      el.querySelector(".slot-remove")?.addEventListener("click", e => {
        e.stopPropagation();
        update(p => { slotsOf(p, page)[i] = null; });  // back to the tray: just not in any slot any more
        if (cropId === id) cropId = null;
        redraw();
      });
      slotsEl.append(el);
    });
    if (!slots.includes(cropId)) cropId = null;

    const tray = box.querySelector("#tray");
    const placed = new Set(Object.values(project.slots).flat());
    const mine = Object.entries(project.photos).filter(([id, ph]) => ph.month === page && !placed.has(id));
    if (mine.length) tray.querySelector(".empty").remove();
    for (const [id, ph] of mine) {
      const el = document.createElement("div");
      el.className = "photo" + (selected === id ? " selected" : "");
      el.dataset.id = id; el.draggable = true;  // no title attribute: the zoom tooltip is the only one
      el.innerHTML = `<button title="Foto löschen" aria-label="Foto ${esc(ph.name)} löschen">✕</button>`;
      asButton(el, `photo-${id}`, `Foto ${ph.name} auswählen`);
      el.setAttribute("aria-pressed", String(selected === id));
      thumb(id).then(u => { el.style.backgroundImage = `url(${u})`; });
      el.ondragstart = e => { hideZoom(); e.dataTransfer.setData("text/plain", JSON.stringify({ id, from: "tray" })); };
      el.onmouseenter = e => showZoom(id, ph.name, e);
      el.onmousemove = moveZoom;
      el.onmouseleave = hideZoom;
      el.onclick = () => { selected = selected === id ? null : id; redraw(); };
      el.querySelector("button").onclick = async e => {
        e.stopPropagation();
        await deletePhoto(id); URL.revokeObjectURL(urls.get(id)); urls.delete(id);
        update(p => { delete p.photos[id]; });
        redraw();
      };
      tray.append(el);
    }
    if (focused) box.querySelector(`[data-key="${focused}"]`)?.focus();
    tray.ondragover = e => e.preventDefault();
    tray.ondrop = async e => {
      e.preventDefault();
      if (e.dataTransfer.files?.length) return addPhotos([...e.dataTransfer.files], page);  // redraws through photos-changed
      const d = JSON.parse(e.dataTransfer.getData("text/plain") || "null");
      if (d && d.from !== "tray") { update(p => { slotsOf(p, page)[d.from] = null; }); redraw(); }
    };
    tray.querySelector("input")?.addEventListener("change", e => addPhotos([...e.target.files], page));
    box.querySelector("#photos-next").onclick = () => document.getElementById("next").click();
  },
};

// one listener for the whole page: redraw the panel only while it is the visible section of its page
document.addEventListener("photos-changed", () => {
  if (active && active.box.isConnected && state.section === "photos" && state.page === active.page) active.redraw();
});

// N = next page, unless typing
document.addEventListener("keydown", e => {
  if (e.key.toLowerCase() === "n" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && document.querySelector("#nav .active")?.dataset.id === "photos") document.getElementById("next").click();
});
