// What the cat does on a visit. Ported from src/app/cat.ts of Ishiyumi (another game by the same author, MIT);
// frame numbers and recipes come from there. All lengths are in sheet pixels, cat.js scales them.
const sheet = (file, w, h, ground) => ({ file: `assets/cat/${file}.webp`, w, h, ground });  // cell size; ground = where the paws are
const MOVE = sheet("sheet1", 228, 197, 169), SIT = sheet("sheet2", 244, 183, 171), REST = sheet("sheet3", 234, 188, 171), WASH = sheet("sheet4", 222, 180, 168), PLAY = sheet("sheet5", 230, 191, 170);
export const CELL_W = 244;

export const ANIMS = {
  walk: [MOVE, 0, 8], run: [MOVE, 1, 8], jump: [MOVE, 2, 8], stretch: [MOVE, 3, 6],
  sit_down: [SIT, 0, 6], sit_tail: [SIT, 1, 8], groom_paw: [SIT, 2, 8], groom_face: [SIT, 3, 8],
  lie_down: [REST, 0, 6], sleep: [REST, 1, 4], blink: [REST, 2, 4], yawn: [REST, 3, 6],
  wash_paw: [WASH, 0, 8], wash_face: [WASH, 1, 8], lick_flank: [WASH, 2, 8], wash_leg: [WASH, 3, 8],
  ball_bat: [PLAY, 0, 8], ball_chase: [PLAY, 1, 8], ball_pounce: [PLAY, 2, 8], ball: [PLAY, 3, 8],
};  // name: [sheet, row, frames]

// a step: play frames `seq` of `anim` at `fps` for `ms`, moving `speed` px/s forwards; `prop` = a second sprite `ahead` px in front
const make = (anim, seq, fps, speed = 0, prop) => ({ anim, seq, fps, ms: (seq.length / fps) * 1000, speed, prop });
const range = anim => Array.from({ length: ANIMS[anim][2] }, (_, i) => i);
const once = (anim, fps, speed = 0) => make(anim, range(anim), fps, speed);
const back = (anim, fps) => make(anim, range(anim).reverse(), fps);
const GET_UP = back("sit_down", 8);

// segments: [anim, intro (once), loop (min..max times), outro (once), fps, min, max]
const RECIPES = {
  groom_paw: [["groom_paw", [0], [1, 2], [4, 5, 6, 7], 8, 4, 6], ["wash_face", [0], [1, 2], [5, 6, 7], 7, 4, 6]],
  wash_face: [["groom_paw", [0], [1, 2], [], 8, 3, 4], ["wash_face", [], [3, 4], [5, 6, 7], 7, 3, 4]],
  groom_face: [["groom_face", [], [0, 1, 2, 3, 4, 5], [6, 7], 9, 2, 3]],
  lick_flank: [["lick_flank", [0], [1, 2, 3, 4, 5], [6, 7], 7, 2, 3]],
  wash_leg: [["wash_leg", [], [0, 1, 2, 3, 4, 5, 6, 7], [], 7, 1, 1]],
  wash_paw: [["wash_paw", [], [0, 1, 2, 3, 4, 5, 6, 7], [], 6, 1, 1]],
  sit_tail: [["sit_tail", [], [0, 1, 2, 3, 4, 5, 6, 7], [], 8, 2, 3]],
  blink: [["blink", [], [0, 1, 2, 3], [], 6, 2, 2]],
  yawn: [["yawn", [], [0, 1, 2, 3, 4, 5], [], 6, 1, 1]],
  ball_bat: [["ball_bat", [0, 1], [2, 3], [4, 5, 6, 7], 7, 2, 2]],
  sleep: [["sleep", [], [0, 1], [], 2, 8, 14]],
};
const recipe = (name, rng) => RECIPES[name].map(([anim, intro, loop, outro, fps, min, max]) =>
  make(anim, [...intro, ...Array(min + Math.floor(rng() * (max - min + 1))).fill(loop).flat(), ...outro], fps));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];

const IDLE = ["sit_tail", "groom_paw", "groom_face", "wash_paw", "wash_face", "lick_flank", "wash_leg", "yawn", "blink"];
// each starts and ends standing; `room` = px left in walking direction
const ACTIVITIES = [
  rng => [once("sit_down", 8), ...Array.from({ length: 2 + Math.floor(rng() * 2) }, () => recipe(pick(rng, IDLE), rng)).flat(), GET_UP],
  () => [make("stretch", [0, 1, 2, 3, 2, 1, 0], 7)],
  () => [once("jump", 10, 112)],
  rng => [once("lie_down", 6), ...recipe("sleep", rng), back("lie_down", 6), GET_UP],
  rng => [...recipe("ball_bat", rng), GET_UP],
  (rng, room) => {  // chase the ball, pounce; from pounce frame 3 on the ball is part of the picture
    const speed = 262, ms = Math.min(2500 + rng() * 1500, (room / speed) * 1000);
    const pounce = [make("ball_pounce", [0, 1, 2], 7, 0, { anim: "ball", ahead: 150, fps: 0 }), make("ball_pounce", [3, 4, 5, 6, 7], 7), GET_UP];
    return ms < 1200 ? pounce : [{ ...make("ball_chase", [1, 2, 3, 4, 5, 6, 7], 12, speed, { anim: "ball", ahead: 175, fps: 22 }), ms }, ...pounce];
  },
];

/** A whole visit: comes in from one side, stops somewhere, does something at random, leaves on the other side. */
export function plan(width, rng = Math.random) {
  const dir = rng() < 0.5 ? 1 : -1, [gait, fps, speed] = rng() < 0.25 ? ["run", 14, 325] : ["walk", 9, 138];
  const startX = dir > 0 ? -CELL_W / 2 : width + CELL_W / 2, endX = width - startX;
  const stopX = width * (0.2 + rng() * 0.6);
  const act = pick(rng, ACTIVITIES)(rng, Math.abs(endX - stopX) - CELL_W);
  const leg = (from, to) => ({ ...once(gait, fps, speed), ms: Math.max(1, (Math.abs(to - from) / speed) * 1000) });
  const x = act.reduce((x, s) => x + (dir * s.speed * s.ms) / 1000, stopX);  // the cat may have moved
  return { dir, startX, endX, steps: [leg(startX, stopX), ...act, leg(x, endX)] };
}
