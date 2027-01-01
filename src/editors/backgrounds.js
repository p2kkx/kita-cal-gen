// Editor for the calendar's look: season scenes (scenes.json), repeating patterns, uploaded backgrounds and
// the photo frame colour. All but the season colours themselves can apply per season, per month, or for the
// whole year at once.
import { esc, hint } from "../dom.js";
import { putPhoto, deletePhoto } from "../store.js";
import { workingCopy } from "../photos/work.js";
import { mountCrop } from "../photos/crop.js";
import { MONTH_SEASON, frameColor } from "../photos/layout.js";
import { state, requestPreview } from "../app.js";

const SEASON_NAMES = { winter: "Winter", spring: "Frühling", summer: "Sommer", autumn: "Herbst" };
const SEASON_MONTH = { winter: "01", spring: "04", summer: "07", autumn: "10" };  // month page that shows the season
const DECORATION = { flowers: "Blumen", leaves: "Laub", snow: "Schnee" };
const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const MODES = { scene: "Landschaft", pattern: "Muster", image: "Eigenes Bild" };
const SCOPES = { season: "Pro Jahreszeit", month: "Pro Monat", year: "Fürs ganze Jahr" };
const PATTERNS = { none: "Kein Muster", twigs: "Zweige", dots: "Punkte", stripes: "Streifen", zigzag: "Zickzack", triangles: "Dreiecke",
  honeycomb: "Waben", waves: "Wellen", fans: "Fächer", diamonds: "Rauten", terrazzo: "Terrazzo" };

const row = (label, control) => `<label class="row"><span>${label}</span>${control}</label>`;
// entries: [[key, label, title?]]; an array, because an object would sort the month keys 10-12 before 01-09
const tabs = (box, entries, current, onPick) => {
  box.innerHTML = entries.map(([k, label, title]) => `<button role="tab" data-k="${k}" aria-selected="${k === current}" class="${k === current ? "active" : ""}"${title ? ` title="${title}" aria-label="${title}"` : ""}>${label}</button>`).join("");
  box.querySelectorAll("button").forEach(b => { b.onclick = () => onPick(b.dataset.k); });
};

export const backgroundSection = {
  id: "backgrounds", title: "Gestaltung", perPage: true,
  render(box, { project, update }) {
    const scenes = project.scenes;
    // start with what the preview shows; the cover belongs to no month, so keep the last choice there
    const onCover = state.page === "cover";
    let name = onCover ? box.dataset.season || "summer" : MONTH_SEASON[Number(state.page) - 1];
    let monthKey = onCover ? box.dataset.month || "01" : state.page;
    box.dataset.season = name; box.dataset.month = monthKey;
    const scope = scenes.scope || "season";
    const mode = scenes.mode || (scenes.seasons[name].image ? "image" : scenes.seasons[name].pattern && scenes.seasons[name].pattern !== "none" ? "pattern" : "scene");

    // the live object holding image/pattern/frame_color for the current scope; created on demand so a direct
    // reference can be handed to mountCrop the same way the season case always has
    const ensureInst = () => {
      if (scope === "year") { if (!scenes.bg_year) update(p => { p.scenes.bg_year = {}; }); return project.scenes.bg_year; }
      if (scope === "month") { if (!scenes.bg_months?.[monthKey]) update(p => { (p.scenes.bg_months ||= {})[monthKey] = {}; }); return project.scenes.bg_months[monthKey]; }
      return scenes.seasons[name];
    };
    const instImage = () => (scope === "year" ? "bg_year" : scope === "month" ? `bg_month_${monthKey}` : `bg_${name}`);
    const setInst = (key, value) => { showInst(); update(p => {
      const o = scope === "year" ? (p.scenes.bg_year ||= {}) : scope === "month" ? ((p.scenes.bg_months ||= {})[monthKey] ||= {}) : p.scenes.seasons[name];
      o[key] = value;
    }); };

    // The preview follows whatever is being edited. Not through #page's onchange: that redraws this section and would close an open colour picker.
    const showPage = key => { if (state.page !== key) { state.page = document.getElementById("page").value = key; requestPreview(true); } };
    const showInst = () => {
      if (scope === "month") showPage(monthKey);
      else if (scope === "season") { if (MONTH_SEASON[Number(state.page) - 1] !== name) showPage(SEASON_MONTH[name]); }
      else if (state.page === "cover") showPage("01");
    };

    box.innerHTML = `<h2>Gestaltung ${hint("Die Landschaften, Muster oder eigenen Bilder hinter den Fotos, und die Rahmenfarbe der Fotos. Erscheinen auch auf den Jahreszeiten-Schildern und auf Seiten ohne Fotos.")}</h2>
      <div class="seasons" role="tablist" id="mode-tabs"></div>
      <div class="seasons" role="tablist" id="scope-tabs"></div>
      <div class="seasons" role="tablist" id="inst-tabs"></div>
      <div id="inst-fields"></div>
      ${mode === "scene" && scope === "season" ? `<fieldset class="group"><legend>Farben der Jahreszeit</legend><div id="color-fields"></div></fieldset>` : ""}
      ${scope === "season" ? `<p class="actions"><button id="reset-season">Diese Jahreszeit zurücksetzen</button></p>` : ""}
      <fieldset class="group"><legend>Titelseite</legend>
        ${row("Hintergrundfarbe", `<input type="color" id="cover-bg" value="${esc(scenes.cover_bg)}">`)}
        ${row("Rahmenfarbe der Fotos", `<input type="color" id="cover-frame" value="${esc(frameColor(project, "cover"))}">`)}
        <label class="row check"><span>Ohne Titelbild die vier Jahreszeiten zeigen</span><input type="checkbox" id="cover-scenes" ${scenes.cover_uses_scenes ? "checked" : ""}></label>
        <label class="row check"><span>Jahreszeiten-Schilder zeigen</span><input type="checkbox" id="cover-badges" ${scenes.cover_badges === false ? "" : "checked"}></label>
      </fieldset>
      <p class="actions"><button id="reset-scenes">Alles zurücksetzen</button></p>`;

    tabs(box.querySelector("#mode-tabs"), Object.entries(MODES), mode, k => { update(p => { p.scenes.mode = k; }); showInst(); this.render(box, { project, update }); });
    tabs(box.querySelector("#scope-tabs"), Object.entries(SCOPES), scope, k => { update(p => { p.scenes.scope = k; }); this.render(box, { project, update }); });

    const instTabs = box.querySelector("#inst-tabs");
    const drawInstTabs = () => {
      instTabs.classList.toggle("months", scope === "month");
      if (scope === "season") tabs(instTabs, Object.entries(SEASON_NAMES), name, pick);
      else if (scope === "month") tabs(instTabs, MONTHS.map((m, i) => [String(i + 1).padStart(2, "0"), i + 1, m]), monthKey, pick);
    };
    const pick = k => {
      if (scope === "season") box.dataset.season = name = k; else box.dataset.month = monthKey = k;
      drawInstTabs();
      drawInst();
      drawColors();
      showInst();
    };
    drawInstTabs();

    const fields = box.querySelector("#inst-fields");
    const drawInst = async () => {
      const inst = ensureInst();
      const frameRow = row("Rahmenfarbe der Fotos", `<input type="color" data-inst-k="frame_color" value="${esc(inst.frame_color || project.photo_frame_color || "#ffffff")}">`);
      if (mode === "image") {
        fields.innerHTML = `<fieldset class="group"><legend>Eigenes Bild ${hint("Ersetzt die gezeichnete Landschaft (Monatsseiten, Schilder, Titelseite).")}</legend>
            ${inst.image ? `<div id="bg-crop"></div><p class="actions"><button id="bg-remove">Bild entfernen</button></p>`
              : `<p class="actions"><label class="link">Bild hochladen …<input id="bg-file" type="file" accept="image/*" class="visually-hidden"></label></p>`}
          </fieldset>
          <fieldset class="group"><legend>Rahmen</legend>${frameRow}</fieldset>`;
        fields.querySelector("#bg-file")?.addEventListener("change", async e => {
          const copy = e.target.files[0] && await workingCopy(e.target.files[0], 2400);
          if (!copy) return;
          const id = instImage();
          await putPhoto(id, copy.blob);
          setInst("image", id);
          drawInst();
        });
        fields.querySelector("#bg-remove")?.addEventListener("click", async () => {
          await deletePhoto(inst.image);
          update(p => { const o = scope === "year" ? p.scenes.bg_year : scope === "month" ? p.scenes.bg_months[monthKey] : p.scenes.seasons[name]; delete o.image; delete o.crop; });
          drawInst();
        });
        if (inst.image) await mountCrop(fields.querySelector("#bg-crop"), { project, id: inst.image, page: "cover", update, target: inst, simple: true });
      } else if (mode === "pattern") {
        fields.innerHTML = `<fieldset class="group"><legend>Muster ${hint("Ersetzt die gezeichnete Landschaft durch ein sich wiederholendes Muster.")}</legend>
            <div class="pattern-grid">${Object.entries(PATTERNS).map(([k, label]) => `<button data-pattern="${k}" class="${(inst.pattern || "none") === k ? "active" : ""}" title="${label}"><img src="assets/patterns/${k}.png" alt="${label}"></button>`).join("")}</div>
            ${row("Hintergrundfarbe", `<input type="color" data-inst-k="pattern_base" value="${esc(inst.pattern_base || "#F1E2C6")}">`)}
            ${row("Musterfarbe", `<input type="color" data-inst-k="pattern_color" value="${esc(inst.pattern_color || "#D2A35C")}">`)}
            ${row("Deckkraft", `<span class="slider"><input type="range" min="0.05" max="1" step="0.05" data-inst-k="pattern_opacity" value="${esc(inst.pattern_opacity ?? 0.5)}"><output>${Math.round((inst.pattern_opacity ?? 0.5) * 100)}%</output></span>`)}
            ${row("Größe", `<span class="slider"><input type="range" min="0.3" max="3" step="0.1" data-inst-k="pattern_scale" value="${esc(inst.pattern_scale ?? 1)}"><output>${inst.pattern_scale ?? 1}×</output></span>`)}
          </fieldset>
          <fieldset class="group"><legend>Rahmen</legend>${frameRow}</fieldset>`;
        fields.querySelectorAll("[data-pattern]").forEach(b => { b.onclick = () => { setInst("pattern", b.dataset.pattern); drawInst(); }; });
        fields.querySelector('[data-inst-k="pattern_opacity"]').oninput = e => { setInst("pattern_opacity", Number(e.target.value)); e.target.nextElementSibling.textContent = Math.round(e.target.value * 100) + "%"; };
        fields.querySelector('[data-inst-k="pattern_scale"]').oninput = e => { setInst("pattern_scale", Number(e.target.value)); e.target.nextElementSibling.textContent = e.target.value + "×"; };
        fields.querySelector('[data-inst-k="pattern_base"]').oninput = e => setInst("pattern_base", e.target.value);
        fields.querySelector('[data-inst-k="pattern_color"]').oninput = e => setInst("pattern_color", e.target.value);
      } else {
        fields.innerHTML = `<fieldset class="group"><legend>Rahmen</legend>${frameRow}</fieldset>`;
      }
      fields.querySelector('[data-inst-k="frame_color"]').oninput = e => { setInst("frame_color", e.target.value); box.querySelector("#cover-frame").value = frameColor(project, "cover"); };
    };

    const colorFields = box.querySelector("#color-fields");
    const colorSet = (key, value) => { showInst(); update(p => { p.scenes.seasons[name][key] = value; }); };
    const color = key => `<input type="color" data-k="${key}" value="${esc(scenes.seasons[name][key])}">`;
    const drawColors = () => {
      if (!colorFields) return;  // only for drawn landscapes per season
      const s = scenes.seasons[name];
      colorFields.innerHTML = `
        ${row("Beschriftung", `<input type="text" data-k="label" value="${esc(s.label)}">`)}
        ${row("Hauptfarbe", color("main"))}
        ${row("Dunkel", color("dark"))}
        ${row("Seitenhintergrund", color("light"))}
        ${row("Himmel", color("sky"))}
        ${row("Boden", color("ground"))}
        ${row("Baumkronen", `<span id="crowns" class="colors"></span>`)}
        ${row("Baumart", `<select data-k="tree_style"><option value="round" ${s.tree_style === "round" ? "selected" : ""}>Laubbaum</option><option value="fir" ${s.tree_style === "fir" ? "selected" : ""}>Tanne</option></select>`)}
        ${row("Wolken", `<span class="slider"><input type="range" min="0" max="10" data-k="clouds" value="${esc(s.clouds)}"><output>${esc(s.clouds)}</output></span>`)}
        <label class="row check"><span>Sonne</span><input type="checkbox" data-k="sun" ${s.sun ? "checked" : ""}></label>
        ${row("Dekoration", `<select data-k="decoration">${Object.entries(DECORATION).map(([k, v]) => `<option value="${k}" ${k === s.decoration ? "selected" : ""}>${v}</option>`).join("")}</select>`)}
        ${row("Menge", `<span class="slider"><input type="range" min="0" max="200" data-k="decoration_count" value="${esc(s.decoration_count)}"><output>${esc(s.decoration_count)}</output></span>`)}
        ${row("Farben", `<span id="decor" class="colors"></span>`)}
        ${row("Blütenmitte", color("decoration_centre"))}
        ${row("Zufallswert", `<span class="colors"><input type="number" id="seed" value="${esc(s.seed ?? "")}" placeholder="Standard"><button id="reroll" title="Neue zufällige Anordnung">Würfeln</button></span>`)}`;
      colorFields.querySelectorAll("[data-k]").forEach(el => {
        const k = el.dataset.k;
        const read = () => (el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value);
        const handler = () => { colorSet(k, read()); if (el.type === "range") el.nextElementSibling.textContent = el.value; };
        el[el.type === "checkbox" || el.tagName === "SELECT" ? "onchange" : "oninput"] = handler;
      });
      colorFields.querySelector("#seed").oninput = e => colorSet("seed", e.target.value === "" ? null : Math.abs(Math.trunc(Number(e.target.value))));
      colorFields.querySelector("#reroll").onclick = () => { colorSet("seed", Math.floor(Math.random() * 1e6)); drawColors(); };
      colorList(colorFields.querySelector("#crowns"), "crowns");
      colorList(colorFields.querySelector("#decor"), "decoration_colors");
    };
    function colorList(el, key) {
      const list = scenes.seasons[name][key];
      const what = key === "crowns" ? "Baumkronen" : "Dekoration";
      list.forEach((c, i) => {
        const inp = Object.assign(document.createElement("input"), { type: "color", value: c, ariaLabel: `${what}, Farbe ${i + 1}` });
        inp.oninput = () => update(p => { p.scenes.seasons[name][key][i] = inp.value; });
        el.append(inp);
      });
      const btn = (text, title, fn) => { const b = Object.assign(document.createElement("button"), { textContent: text, title, ariaLabel: `${what}: ${title}`, className: "mini" }); b.onclick = e => { e.preventDefault(); fn(); drawColors(); }; el.append(b); };
      btn("+", "Farbe hinzufügen", () => update(p => p.scenes.seasons[name][key].push(list[list.length - 1] || "#ffffff")));
      if (list.length > 1) btn("−", "Letzte Farbe entfernen", () => update(p => p.scenes.seasons[name][key].pop()));
    }
    const setCover = (key, value) => { showPage("cover"); update(p => { p.scenes[key] = value; }); };
    box.querySelector("#cover-bg").oninput = e => setCover("cover_bg", e.target.value);
    box.querySelector("#cover-frame").oninput = e => setCover("cover_frame_color", e.target.value);
    box.querySelector("#cover-scenes").onchange = e => setCover("cover_uses_scenes", e.target.checked);
    box.querySelector("#cover-badges").onchange = e => setCover("cover_badges", e.target.checked);
    const defaults = async () => (await fetch(new URL("../../default_scenes.json", import.meta.url))).json();
    box.querySelector("#reset-season")?.addEventListener("click", async () => {
      const season = name;  // another tab may be chosen while we wait
      if (!confirm(`Die Gestaltung der Jahreszeit „${SEASON_NAMES[season]}“ auf die Standardwerte zurücksetzen?`)) return;
      const d = await defaults();
      await deletePhoto(`bg_${season}`);
      update(p => { p.scenes.seasons[season] = d.seasons[season]; });
      drawInst();
      drawColors();
    });
    box.querySelector("#reset-scenes").onclick = async () => {
      if (!confirm("Die ganze Gestaltung (Landschaften, Muster, Bilder, Rahmenfarbe) auf die Standardwerte zurücksetzen?")) return;
      const d = await defaults();
      for (const n of Object.keys(SEASON_NAMES)) await deletePhoto(`bg_${n}`);
      if (scenes.bg_year?.image) await deletePhoto(scenes.bg_year.image);
      for (const m of Object.values(scenes.bg_months || {})) if (m.image) await deletePhoto(m.image);
      update(p => { p.scenes = d; delete p.photo_frame_color; });
      this.render(box, { project, update });
    };

    drawInst();
    drawColors();
  },
};
