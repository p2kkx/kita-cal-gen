import { loadHolidays, holidaysCurrent } from "../holidays_sync.js";
import { esc } from "../dom.js";
import { DEFAULT_COLORS } from "../store.js";

const DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
const BUBBLES = { kita: "Schließtag der Kita", holiday: "Gesetzlicher Feiertag", other: "Besonderer Tag" };
const TEXT_FONTS = { sans: "Klar (DejaVu Sans)", serif: "Klassisch (DejaVu Serif)", quicksand: "Rund (Quicksand)" };
const TITLE_FONTS = { ...TEXT_FONTS, patrick: "Handschrift (Patrick Hand)", pacifico: "Schwungvoll (Pacifico)", greatvibes: "Elegant (Great Vibes)", amatic: "Schmal (Amatic SC)" };
const options = (list, chosen) => Object.entries(list).map(([k, v]) => `<option value="${k}" ${k === chosen ? "selected" : ""}>${v}</option>`).join("");

export const projectSection = {
  id: "project", title: "Projekt",
  render(box, { project, update }) {
    box.innerHTML = `
      <h2>Projekt</h2>
      <label>Name des Kalenders (Titelseite)<input id="project-name" type="text" value="${esc(project.name)}"></label>
      <label>Jahr<input id="project-year" type="number" min="2000" max="2100" value="${esc(project.year)}"></label>
      <p id="year-status" class="hint" role="status"></p>
      <label>Schrift für Titel und Monatsnamen<select id="font-title">${options(TITLE_FONTS, project.fonts?.title || "sans")}</select></label>
      <label>Schrift im Kalender<select id="font-text">${options(TEXT_FONTS, project.fonts?.text || "sans")}</select></label>
      <fieldset class="group"><legend>Farben</legend>
        <p class="hint">Die Wochentagsfarben färben die Kopfzeilen der Spalten und die Buchstaben von „KALENDER“.</p>
        ${DAYS.map((d, i) => `<label class="row"><span>${d}</span><input type="color" data-day="${i}"></label>`).join("")}
        <p class="hint">Blasen im Kalender:</p>
        ${Object.entries(BUBBLES).map(([k, label]) => `<label class="row"><span>${label}</span><input type="color" data-bubble="${k}"></label>`).join("")}
        <p class="actions"><button id="reset-colors">Farben zurücksetzen</button></p>
      </fieldset>`;
    const colors = () => project.colors || DEFAULT_COLORS;
    const setColor = fn => update(p => { p.colors = structuredClone(p.colors || DEFAULT_COLORS); fn(p.colors); });
    const fill = () => {
      box.querySelectorAll("[data-day]").forEach(inp => { inp.value = colors().weekdays[inp.dataset.day].toLowerCase(); inp.oninput = () => setColor(c => { c.weekdays[inp.dataset.day] = inp.value; }); });
      box.querySelectorAll("[data-bubble]").forEach(inp => { inp.value = colors().bubbles[inp.dataset.bubble].toLowerCase(); inp.oninput = () => setColor(c => { c.bubbles[inp.dataset.bubble] = inp.value; }); });
    };
    fill();
    box.querySelector("#reset-colors").onclick = () => { setColor(c => { Object.assign(c, structuredClone(DEFAULT_COLORS)); }); fill(); };
    for (const k of ["title", "text"]) box.querySelector(`#font-${k}`).onchange = e => update(p => { p.fonts = { ...p.fonts, [k]: e.target.value }; });
    const name = box.querySelector("#project-name"), year = box.querySelector("#project-year"), status = box.querySelector("#year-status");
    name.oninput = () => update(p => { p.name = name.value; });
    let timer;
    year.oninput = () => {
      if (!/^\d{4}$/.test(year.value)) return;
      const y = Number(year.value);
      update(p => { p.year = y; });
      clearTimeout(timer);
      if (holidaysCurrent(project)) return;
      status.textContent = `Feiertage werden für ${y} neu geladen …`;
      timer = setTimeout(async () => {  // loaded holidays are dated: reload them for the new year
        try {
          if (project.year !== y) return;  // the year changed again meanwhile
          await loadHolidays(project, update, project.state, y);
          status.textContent = `✓ Feiertage für ${y} geladen.`;
        } catch (e) {
          status.textContent = `⚠ Feiertage für ${y} konnten nicht geladen werden (${e.message}). Im Kalender fehlen sie, bis du sie unter „Feiertage“ neu lädst.`;
        }
      }, 500);
    };
  },
};
