import { loadProject, saveProject, onSaveError, flushOnLeave, backgroundVersion } from "./store.js";
import { render, onStatus } from "./render.js";
import { projectSection } from "./editors/project.js";
import { holidaySection } from "./editors/holidays.js";
import { closingSection } from "./editors/closing.js";
import { photosSection, addPhotos, redraws } from "./photos/tray.js";
import { backgroundSection } from "./editors/backgrounds.js";
import { printSection } from "./editors/print.js";
import { notesSection } from "./editors/notes.js";
import { loadSection, backupSection, exportZip, importZip, wipe } from "./backup.js";
import { unzipBlob } from "./render.js";
import { renderOverlay, initLayoutTools } from "./photos/layout_editor.js";
import { showPdf, watchResize } from "./viewer.js";
import { shownIds } from "./photos/layout.js";
import { ensureHolidays } from "./holidays_sync.js";
import { showInfo } from "./info.js";
import { initResizer } from "./resizer.js";
import { buildImg, photoFiles, enabledCount } from "./photos/sync.js";
import { initCat } from "./cat.js";

export const PAGES = ["cover", ...Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"))];
export const PAGE_LABEL = ["Titelseite", "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const $ = id => document.getElementById(id);

export const state = { project: null, page: "cover", sections: [], final: false };  // final: show the finished page with its photos instead of the photo editor
let previewTimer = null;

let starting = true;  // until Python is up: only the start steps may write the loading text

/** Spinner over the preview while something loads (Python start, rendering); `step`: how far the start is, for the progress bar. */
export function setLoading(on, text = "", error = false, step) {
  const el = $("loading");
  el.hidden = !on;
  $("loading-bar").hidden = !starting || error;
  if (step) $("loading-bar").value = step;
  el.classList.toggle("soft", on && !error && !!$("view").dataset.n);  // a page is already shown: only a small badge, the editor stays usable
  el.classList.toggle("error", error);
  if (text) $("loading-text").textContent = text;
}

export const resolveYear = y => (Number.isInteger(Number(y)) && Number(y) > 0 ? Number(y) : new Date().getFullYear() + 1);
/** The project as the renderer needs it; `barePage`: that page without photos (the editor draws them on top). */
export const renderProject = barePage => {
  const p = barePage ? { ...state.project, slots: { ...state.project.slots, [barePage]: [] } } : state.project;
  return { ...state.project, year: resolveYear(state.project.year), img: buildImg(p) };
};

/** Change the project, autosave it and refresh the preview. */
export function update(fn) {
  fn(state.project);
  saveProject(state.project);
  refreshLabels();
  requestPreview();
  renderOverlay();
}

// ---- preview: one render per page and look, cached; the PDF is drawn as a picture (viewer.js) and swapped in when ready
const cache = new Map();  // page|mode -> {sig, blob}
let renderCount = 0, inflight = 0, spinnerTimer = null;

export const previewPending = () => previewTimer != null || inflight > 0;

/** Month pages with photos are shown without them while editing: the editor draws the photos on top. */
const isBare = page => !state.final && shownIds(state.project, page).length > 0;

/** Everything that changes how `page` looks, as a string: equal strings = the cached picture is still right. */
function pageSignature(page, bare) {
  const p = state.project, month = page !== "cover";
  const ids = bare ? [] : (p.slots[page] || []).filter(Boolean);
  return JSON.stringify({
    year: resolveYear(p.year), fonts: p.fonts, font_sizes: p.font_sizes, colors: p.colors, print: p.print, scenes: p.scenes, bg: backgroundVersion(), slots: bare ? null : p.slots[page],
    photos: Object.fromEntries(ids.map(id => [id, p.photos[id]])),
    ...(bare ? {} : { photo_frame: p.photo_frame, photo_frame_color: p.photo_frame_color, layout: p.layouts?.[page] }),
    ...(month ? { holidays: p.holidays, closing_days: p.closing_days } : { name: p.name }),
  });
}

export function requestPreview(immediate = false) {
  clearTimeout(previewTimer);
  previewTimer = null;
  const run = async () => {
    previewTimer = null;
    const page = state.page, bare = isBare(page), key = page + (bare ? "|bare" : ""), sig = pageSignature(page, bare), hit = cache.get(key);
    inflight++;
    try {
      const show = async blob => { await showPdf(blob, bare ? "bare" : "full"); renderOverlay(); };
      if (hit && hit.sig === sig) await show(hit.blob);  // unchanged: no rendering
      else {
        clearTimeout(spinnerTimer);
        spinnerTimer = setTimeout(() => { if (!starting) setLoading(true, "Seite wird erstellt …"); }, 250);  // no blinking for quick renders
        const blob = await render(renderProject(bare ? page : null), [page], { files: await photoFiles(state.project, bare ? [] : [page]), clearImg: true, preview: true });
        if (!blob) return;  // a newer request replaced this one
        renderCount++;
        cache.set(key, { sig, blob });
        if (state.page === page && isBare(page) === bare && pageSignature(page, bare) === sig) await show(blob);  // still what the user looks at
      }
      $("status").textContent = "Bereit";
      clearTimeout(spinnerTimer);
      setLoading(false);
    } catch (e) {
      clearTimeout(spinnerTimer);
      $("status").textContent = "Fehler beim Erzeugen: " + e.message;
      setLoading(true, "Fehler beim Erzeugen der Seite: " + e.message, true);
    } finally { inflight--; }
  };
  if (immediate) run(); else previewTimer = setTimeout(run, 400);
}

/** Render the whole calendar and download it (button in the Speichern section). */
export async function downloadPdf(button) {
  button.disabled = true;
  try {
    const blob = await renderAll();
    Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `calendar_${resolveYear(state.project.year)}.pdf` }).click();
    $("status").textContent = "Bereit";
  } catch (e) { $("status").textContent = "Fehler beim Erzeugen: " + e.message; }
  button.disabled = false;
}

/** The whole calendar (cover + 12 months) as a PDF Blob. */
export async function renderAll() {
  return render(renderProject(), PAGES, { final: true, files: await photoFiles(state.project, PAGES), clearImg: true });
}

export function registerSection(section) { state.sections.push(section); }

/** Month labels show how many photos a month has (none = the drawn scene). */
function refreshLabels() {
  document.querySelectorAll("#page option").forEach((o, i) => {
    const n = o.value === "cover" ? 0 : enabledCount(state.project, o.value);
    o.textContent = PAGE_LABEL[i] + (n > 0 ? ` (${n})` : "");
  });
}

function showSection(id) {
  state.section = id;
  const s = state.sections.find(x => x.id === id);
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("active", b.dataset.id === id));
  const box = $("panel");
  box.replaceChildren();
  s.render(box, { project: state.project, update });
}

async function main() {
  initCat();
  initResizer($("resizer"));
  watchResize();
  initLayoutTools();
  flushOnLeave();
  onSaveError.handler = e => { $("status").textContent = "⚠ Automatisches Speichern fehlgeschlagen: " + e.message; };
  $("info").onclick = () => showInfo(state.project);
  onStatus.handler = ({ type, text, step }) => {
    if (type === "ready") { starting = false; setLoading(true, "Seite wird erstellt …"); return; }
    $("status").textContent = text;
    setLoading(true, text, /fehlgeschlagen|konnte nicht/i.test(text), step);  // a failed start keeps the message and stops the spinner
  };
  state.project = await loadProject();
  registerSection(loadSection);
  registerSection(projectSection);
  registerSection(holidaySection);
  registerSection(closingSection);
  registerSection(photosSection);
  registerSection(backgroundSection);
  registerSection(printSection);
  registerSection(notesSection);
  registerSection(backupSection);
  window.calGen = { state, update, renderAll, previewPending, requestPreview, renders: () => renderCount, ensureHolidays: () => ensureHolidays(state.project, update), photos: { addPhotos, redraws }, backup: { exportZip: w => exportZip(state.project, w), importZip, wipe, readZip: unzipBlob } };  // handle for the browser tests
  window.calGen.persistRequested = true;
  if (!location.search.includes("nofetch")) window.calGen.ensureHolidays().catch(() => {});  // opening or creating a project: load the chosen state's holidays (the Feiertage tab shows the status)
  navigator.storage?.persist?.().then(ok => { window.calGen.persisted = ok; }, () => {});  // ask the browser not to evict our data

  const pick = $("page");
  PAGES.forEach((p, i) => pick.add(new Option(PAGE_LABEL[i], p)));
  pick.onchange = () => { state.page = pick.value; if (state.sections.find(x => x.id === state.section)?.perPage) showSection(state.section); requestPreview(true); };
  $("prev").onclick = () => { pick.selectedIndex = Math.max(0, pick.selectedIndex - 1); pick.onchange(); };
  $("next").onclick = () => { pick.selectedIndex = Math.min(PAGES.length - 1, pick.selectedIndex + 1); pick.onchange(); };

  const nav = $("nav");
  for (const s of state.sections) {
    const b = Object.assign(document.createElement("button"), { textContent: s.title });
    b.dataset.id = s.id;
    b.onclick = () => {  // tapping the open tab again folds it away (only the phone layout hides the panel)
      const collapsed = state.section === s.id && !document.body.classList.contains("collapsed");
      if (state.section !== s.id) showSection(s.id);
      document.body.classList.toggle("collapsed", collapsed);
      nav.querySelectorAll("button").forEach(x => x.removeAttribute("aria-expanded"));
      b.setAttribute("aria-expanded", String(!collapsed));
      b.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    nav.append(b);
  }
  const more = () => {  // arrows at the edges of the phone tab bar while there is something to swipe to
    nav.classList.toggle("more-left", nav.scrollLeft > 1);
    nav.classList.toggle("more-right", nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 1);
  };
  nav.onscroll = more;
  new ResizeObserver(more).observe(nav);
  showSection(projectSection.id);
  refreshLabels();
  requestPreview(true);
}
main();
