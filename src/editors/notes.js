// Overview of the photo notes (e.g. "wer zu sehen ist"): one field per page, one line per photo that has a note.
import { esc, hint } from "../dom.js";
import { PAGES, PAGE_LABEL } from "../app.js";
import { shownIds } from "../photos/layout.js";
import { assignLines } from "./note_lines.js";
import { noteChanged } from "../cat.js";

export const notesSection = {
  id: "notes", title: "Notizen",
  render(box, { project, update }) {
    const noteOf = id => (project.photos[id].crop?.note || "").replace(/\s*\n\s*/g, " ");
    const rows = PAGES.map((page, i) => {
      const ids = shownIds(project, page), notes = ids.map(noteOf).filter(n => n.trim());
      const field = ids.length
        ? `<textarea data-page="${page}" rows="${Math.max(1, notes.length)}" placeholder="Notiz">${esc(notes.join("\n"))}</textarea>`
        : `<textarea rows="1" disabled placeholder="Noch kein Foto auf dieser Seite"></textarea>`;
      return `<label class="row"><span>${PAGE_LABEL[i]}</span>${field}</label>`;
    }).join("");
    box.innerHTML = `<h2>Notizen ${hint("Die Notiz zu jedem gedruckten Foto, z. B. wer darauf zu sehen ist, eine Zeile pro Foto in der Reihenfolge der Seite. Fotos ohne Notiz werden ausgelassen; eine neue Zeile gehört zum nächsten Foto ohne Notiz. Dieselbe Notiz lässt sich auch im Foto-Editor der jeweiligen Seite eintragen.")}</h2>
      ${rows}`;
    box.querySelectorAll("textarea[data-page]").forEach(ta => {
      const ids = shownIds(project, ta.dataset.page), noted = ids.filter(id => noteOf(id).trim());
      let owners = noted.length ? noted : ids.slice(0, 1), lines = ta.value.split("\n");
      ta.oninput = () => {
        const now = ta.value.split("\n"), next = assignLines(lines, owners, now, ids);
        if (!next) { ta.value = lines.join("\n"); return; }  // more lines than photos: there is nothing to attach the note to
        const dropped = owners.filter(id => !next.includes(id));
        owners = next; lines = now; ta.rows = now.length;
        noteChanged(ta.value);
        update(p => {
          for (const id of dropped) (p.photos[id].crop ||= {}).note = "";
          owners.forEach((id, i) => { (p.photos[id].crop ||= {}).note = lines[i]; });
        });
      };
    });
  },
};
