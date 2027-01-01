// Drag handle between sidebar and preview; the width and side are remembered in localStorage.
const KEY = "cal-gen-web.sidebar", SIDE_KEY = "cal-gen-web.sidebar-side", MIN = 300, MAX = 900;
const apply = w => document.body.style.setProperty("--side", `${Math.max(MIN, Math.min(MAX, w))}px`);
const onRight = () => document.body.classList.contains("side-right");
const widthAt = x => (onRight() ? innerWidth - x : x);

export function initResizer(handle) {
  apply(Number(localStorage.getItem(KEY)) || 400);
  if (localStorage.getItem(SIDE_KEY) === "right") document.body.classList.add("side-right");
  handle.onpointerdown = e => {
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing");  // keeps the preview iframe from swallowing pointer events
    handle.onpointermove = ev => apply(widthAt(ev.clientX));
    handle.onpointerup = ev => {
      handle.onpointermove = handle.onpointerup = null;
      document.body.classList.remove("resizing");
      localStorage.setItem(KEY, String(Math.max(MIN, Math.min(MAX, widthAt(ev.clientX)))));
    };
  };
}

/** Move the sidebar to the other side of the window. */
export function toggleSidebarSide() {
  document.body.classList.toggle("side-right");
  localStorage.setItem(SIDE_KEY, onRight() ? "right" : "left");
  dispatchEvent(new Event("resize"));  // the stage didn't change size, but it moved: anything fixed-positioned must recompute
}

/** Label of the button that switches the theme: it names what a click does. */
export const themeLabel = () => (document.documentElement.dataset.theme === "dark" ? "Heller Modus" : "Dunkler Modus");

/** Switch between light and dark; without a choice the system setting decides (index.html). Returns the new button label. */
export function toggleTheme() {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("cal-gen-web.theme", theme);
  return themeLabel();
}
