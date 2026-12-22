// Easter egg: the cat from Ishiyumi visits the top edge of the bottom toolbar every 10 minutes, or right away when
// someone types "yumi" into a note. What it does there is random, see cat_plan.js.
import { ANIMS, plan } from "./cat_plan.js";

const SCALE = 0.61;  // about 120px tall
const $ = id => document.getElementById(id);

/** Put frame `f` of `anim` into `box`: centre at x, paws on the bottom edge of the stage. */
function show(box, anim, f, x, dir) {
  const [s, row] = ANIMS[anim];
  Object.assign(box.style, {
    display: "block", position: "absolute", left: `${-s.w / 2}px`, bottom: `${s.ground - s.h}px`, width: `${s.w}px`, height: `${s.h}px`,
    backgroundImage: `url(${s.file})`, backgroundPosition: `${-f * s.w}px ${-row * s.h}px`,
    transformOrigin: `50% ${s.ground}px`, transform: `translateX(${x * SCALE}px) scale(${dir * SCALE}, ${SCALE})`,
  });
}

let visiting = false;  // one cat at a time
async function visit() {
  if (visiting) return;
  visiting = true;
  const files = [...new Set(Object.values(ANIMS).map(([s]) => s.file))];
  await Promise.all(files.map(src => Object.assign(new Image(), { src }).decode().catch(() => {})));  // no flicker when it changes sheets
  const stage = Object.assign(document.createElement("div"), { id: "cat" }), cat = document.createElement("div"), prop = document.createElement("div");
  stage.setAttribute("aria-hidden", "true");
  stage.append(prop, cat);
  document.body.append(stage);
  const place = () => {  // follows the toolbar, which can move or disappear during a visit
    const area = document.querySelector("main").getBoundingClientRect(), bar = $("lay-tools");
    const ground = bar.hidden ? innerHeight : Math.min(innerHeight, bar.getBoundingClientRect().top);
    Object.assign(stage.style, { left: `${area.left}px`, width: `${area.width}px`, bottom: `${innerHeight - ground}px` });
    return area.width;
  };
  const p = plan(place() / SCALE);
  let x = p.startX, i = 0, t = 0, last = performance.now();
  const tick = now => {
    const dt = Math.min(100, Math.max(0, now - last)); last = now;
    t += dt;
    while (p.steps[i] && t >= p.steps[i].ms) t -= p.steps[i++].ms;
    const s = p.steps[i];
    if (!s) { stage.remove(); visiting = false; return; }
    place();
    x += (p.dir * s.speed * dt) / 1000;
    show(cat, s.anim, s.seq[Math.floor((t / 1000) * s.fps) % s.seq.length], x, p.dir);
    if (s.prop) show(prop, s.prop.anim, Math.floor((t / 1000) * s.prop.fps) % ANIMS[s.prop.anim][2], x + p.dir * s.prop.ahead, p.dir);
    else prop.style.display = "none";
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

let armed = true;  // do not trigger again on every keystroke while "yumi" stays in the text
export function noteChanged(value) {
  const has = /yumi/i.test(value || "");
  if (has && armed) visit();
  armed = !has;
}

export function initCat() {
  setInterval(() => { if (!matchMedia("(prefers-reduced-motion: reduce)").matches) visit(); }, 10 * 60 * 1000);
}
