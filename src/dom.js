/** Escape text for use inside innerHTML templates and attribute values. */
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// drawn, not the character U+24D8: fonts place that one below the middle of the button
const INFO_ICON = `<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="7"/><path d="M8 7.2v4"/><path d="M8 4.6v.01" stroke-width="1.8"/></svg>`;
/** Make a clickable box work from the keyboard; `key` finds it again after a redraw. */
export function asButton(el, key, label) {
  el.tabIndex = 0;
  el.dataset.key = key;
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", label);
  el.onkeydown = e => {
    if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;  // not the delete button inside
    e.preventDefault();
    el.click();
  };
}
let hintSeq = 0;
/** An info button that shows `html` (developer-authored, not escaped) in a popover, so explanations don't clutter the sidebar. */
export const hint = html => { const id = `hint-${++hintSeq}`; return `<button type="button" class="info-btn" popovertarget="${id}" aria-label="Info">${INFO_ICON}</button><div id="${id}" popover class="info-pop">${html}</div>`; };

// Popovers default to centering themselves in the viewport; put them next to the button that opened them instead.
globalThis.document?.addEventListener("toggle", e => {
  const pop = e.target;
  if (e.newState !== "open" || !pop.matches?.("[popover]")) return;
  const btn = document.querySelector(`[popovertarget="${pop.id}"]`);
  if (!btn) return;
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
  pop.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - h - 8)) + "px";
}, true);
