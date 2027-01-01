import { esc, hint } from "../dom.js";

// Print settings: written to project.print and used by render_core.set_print (min_dpi only by the crop panel).
export const DEFAULT_PRINT = { bleed_mm: 3, binding_mm: 20, jpeg_quality: 88, min_dpi: 150 };
export const PRINT_FIELDS = [
  ["bleed_mm", "Beschnitt (mm)", 0, 10, 0.5, "Zugabe rund um die Seite, die beim Schneiden wegfällt. Üblich sind 3 mm."],
  ["binding_mm", "Abstand zur Wire-O-Bindung (mm)", 0, 60, 1, "So weit bleiben Fotos vom oberen Rand entfernt. Üblich sind 20 mm."],
  ["jpeg_quality", "JPEG-Qualität der Fotos im PDF", 50, 100, 1, "Höher = schärfer, aber größere Datei."],
  ["min_dpi", "Auflösungswarnung (dpi)", 72, 600, 10, "Ab dieser Auflösung warnt der Zuschnitt rot. Für A3 sind 150 dpi ein üblicher Mindestwert."],
];

export const printOf = project => ({ ...DEFAULT_PRINT, ...(project.print || {}) });

export const printSection = {
  id: "print", title: "Druck",
  render(box, { project, update }) {
    const p = printOf(project);
    box.innerHTML = `<h2>Druckdaten ${hint("Das PDF ist für den Druck als A3-Wandkalender mit Wire-O-Bindung vorbereitet (Endformat 297 × 420 mm, Fotos 105 × 70 mm). Die Werte unten passen zu vielen Druckereien und lassen sich ändern.<br><br><span id=\"print-size\"></span>")}</h2>
      ${PRINT_FIELDS.map(([k, label, min, max, step, tip]) => `<label>${label}${hint(tip)}<input type="number" aria-label="${label}" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${esc(p[k])}"></label>`).join("")}
      <p><button id="print-reset">Standard wiederherstellen</button></p>`;
    const size = () => { const b = printOf(project).bleed_mm; box.querySelector("#print-size").textContent = `Datenformat im PDF: ${297 + 2 * b} × ${420 + 2 * b} mm (Endformat 297 × 420 mm plus Beschnitt).`; };
    size();
    box.querySelectorAll("input[data-k]").forEach(inp => {
      inp.oninput = () => {
        const [, , min, max] = PRINT_FIELDS.find(f => f[0] === inp.dataset.k), v = Number(inp.value);
        const ok = inp.value !== "" && v >= min && v <= max;
        inp.classList.toggle("invalid", !ok);
        if (ok) { update(pr => { pr.print = { ...printOf(pr), [inp.dataset.k]: v }; }); size(); }
      };
    });
    box.querySelector("#print-reset").onclick = () => { update(pr => { pr.print = { ...DEFAULT_PRINT }; }); this.render(box, { project, update }); };
  },
};
