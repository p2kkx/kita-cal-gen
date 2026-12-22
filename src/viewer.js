// Shows a one-page PDF as a picture (pdf.js, vendored) so the photo editor can sit exactly on top of the finished page.
import * as pdfjs from "../vendor/pdfjs/pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
const $ = id => document.getElementById(id);
const PAD = 36;  // px around the page: room for photos that stick out over the edge
const MM = 72 / 25.4;
export const geom = { bleed: 3 };  // mm of bleed in the shown PDF (page = 297 + 2 bleed wide)
let last = null, token = 0;

function fit(aspect) {
  const side = matchMedia("(min-width: 900px)").matches ? 84 : PAD;  // wide screens: room for the photo buttons beside the page
  const st = $("stage"), w = Math.max(100, st.clientWidth - 2 * side), h = Math.max(100, st.clientHeight - 2 * PAD);
  return aspect > w / h ? { w, h: w / aspect } : { w: h * aspect, h };
}

/** Draw the PDF onto #view and swap it in; resolves when it is visible. A newer call makes an older one give up. */
export async function showPdf(blob, mode = "full") {
  last = { blob, mode };
  return paint();
}

let current;  // the newest paint
const paint = () => (current = draw());

async function draw() {
  const my = ++token;
  if (!last) return;
  const { blob, mode } = last;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(1);
    const [x0, y0, x1, y1] = page.view, wpt = x1 - x0, hpt = y1 - y0;
    const { w, h } = fit(wpt / hpt), dpr = Math.min(2, window.devicePixelRatio || 1);
    const off = document.createElement("canvas");  // draw aside first, so the shown page never goes blank
    off.width = Math.round(w * dpr); off.height = Math.round(h * dpr);
    await page.render({ canvasContext: off.getContext("2d"), viewport: page.getViewport({ scale: off.width / wpt }) }).promise;
    if (my !== token) return current;  // superseded (resize): resolve only once the page is visible
    geom.bleed = Math.max(0, Math.round((wpt / MM - 297) / 2 * 100) / 100);
    const sheet = $("sheet"), view = $("view");
    sheet.style.width = w + "px"; sheet.style.height = h + "px";
    view.width = off.width; view.height = off.height;
    view.getContext("2d").drawImage(off, 0, 0);
    view.dataset.mode = mode;
    view.dataset.n = String(Number(view.dataset.n || 0) + 1);
  } finally { doc.destroy(); }
}

let timer;
export function watchResize() {
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => last && paint(), 150); }).observe($("stage"));
}
