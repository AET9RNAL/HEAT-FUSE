/**
 * The shapes of one rail tile, in design units. All of them are for an ally, who leans and looks to the right. An enemy
 * is the same drawing mirrored.
 */
export const TILE = { w: 112, h: 46 };
/** Space above the tile for the vehicle, the tab of the leader and the poster. */
export const HEADROOM = 10;
/** The top edge of a tile is this much further to the right than the bottom edge. */
export const SLANT = 6;
export const TAB_W = 16;

const BODY = { x0: 18, x1: 106, y0: 0, y1: 31 };
const BAR = { y0: 33, y1: 46 };
const FRAME = 1.25;
const EDGE = 1.5;
/**
 * A raised tile is taller. The gaps between its parts grow by the same ratio, so that it keeps its proportions.
 *
 * @param {number} top
 */
const gapGrowth = (top) => ((BAR.y0 - BODY.y1) * -top) / TILE.h;

const lean = (y) => SLANT * (1 - y / TILE.h);
const round = (n) => Math.round(n * 100) / 100;
/** The X of a health value from 0 to 100. */
const healthX = (health) => BODY.x0 + ((BODY.x1 - BODY.x0) * health) / 100;

/** @param {Array<[number, number]>} points Points of an upright shape. The slant is added here. */
const shape = (points) => points.map(([x, y]) => `${round(x + lean(y))},${round(y)}`).join(" ");
const quad = (x0, x1, y0, y1) => shape([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
/** The centre line of a stroke that lies fully inside the quad. */
const frame = (x0, x1, y0, y1) => quad(x0 + FRAME / 2, x1 - FRAME / 2, y0 + FRAME / 2, y1 - FRAME / 2);

export const bodyShape = quad(BODY.x0, BODY.x1, BODY.y0, BODY.y1);
export const bodyFrame = frame(BODY.x0, BODY.x1, BODY.y0, BODY.y1);
export const barShape = quad(BODY.x0, BODY.x1, BAR.y0, BAR.y1);
/**
 * The vehicle stays inside the body, but it is free above the tile. On a raised tile the gun stays free at the front, and
 * the rear must not cover the gap to the taller tab.
 *
 * @param {number} top
 */
export function vehicleClip(top) {
  const bottom = BODY.y1 - gapGrowth(top);
  const body = shape([[BODY.x1, BODY.y0], [BODY.x1, bottom], [BODY.x0, bottom], [BODY.x0, top]]);
  return `-12,-22 124,-22 124,${BODY.y0} ${body} -12,${top}`;
}

/** @param {number} health */
export const fieldShape = (health) => quad(BODY.x0, healthX(health), BODY.y0, BODY.y1);
/** @param {number} health */
export const fieldEdge = (health) => quad(Math.max(BODY.x0, healthX(health) - EDGE), healthX(health), BODY.y0, BODY.y1);
/**
 * @param {number} from
 * @param {number} to
 */
export const barPart = (from, to) => quad(healthX(from), healthX(to), BAR.y0, BAR.y1);
/** @param {number} health */
export const barEdge = (health) => quad(Math.max(BODY.x0, healthX(health) - EDGE), healthX(health), BAR.y0, BAR.y1);
/** @param {number} health */
export const barNotch = (health) => quad(healthX(health) - 0.5, healthX(health) + 0.5, BAR.y0, BAR.y0 + 2.6);

const STRIPE = { width: 3, pitch: 5.6 };
const barH = BAR.y1 - BAR.y0;
/** Stripes at 45 degrees over the bar. The caller clips them to the health. */
export const barHatch = Array.from(
  { length: Math.ceil((BODY.x1 - BODY.x0 + SLANT + barH) / STRIPE.pitch) },
  (_, i) => BODY.x0 + i * STRIPE.pitch,
)
  .map((x) => `M${round(x)},${BAR.y0}h${STRIPE.width}l${-barH},${barH}h${-STRIPE.width}z`)
  .join("");

export const scanlines = Array.from({ length: 10 }, (_, i) => 1 + i * 3)
  .map((y) => `M${round(BODY.x0 + lean(y))},${y}h${BODY.x1 - BODY.x0}v1h${BODY.x0 - BODY.x1}z`)
  .join("");

/** @param {number} top */
export const tabShape = (top) => quad(0, TAB_W - gapGrowth(top), top, TILE.h);
/** @param {number} top */
export const tabFrame = (top) => frame(0, TAB_W - gapGrowth(top), top, TILE.h);

const CHEVRON = { half: 5, rise: 4, thick: 2.2 };
function chevron(top) {
  const x = TAB_W / 2 + lean(top + CHEVRON.rise / 2);
  const { half, rise, thick } = CHEVRON;
  return `M${round(x - half)},${top + rise}l${half},${-rise}l${half},${rise}v${thick}l${-half},${-rise}l${-half},${rise}z`;
}
export const rankChevrons = chevron(-6) + chevron(-1.5);

/** The solid body of the leader. */
export const posterShape = quad(BODY.x0, BODY.x1, -HEADROOM, BODY.y1 - gapGrowth(-HEADROOM));
/**
 * One frame around the tab, the body and the bar of the leader.
 *
 * @param {number} tab How far the tab is open, from 0 to 1.
 * @param {number} body How far the body is open, from 0 to 1.
 */
export function posterFrame(tab, body) {
  const tabEnd = TAB_W - gapGrowth(-HEADROOM);
  return frame(0, tabEnd + (BODY.x1 - tabEnd) * body, TILE.h - (TILE.h + HEADROOM) * tab, TILE.h);
}
/** The frame covers the rear edge of the tab, so the icons move to the middle of the part that stays visible. */
export const POSTER_ICON_SHIFT = round((FRAME - gapGrowth(-HEADROOM)) / 2);
/** The visible part of the solid body and the frame is a range in X. These are its limits. */
export const POSTER = { start: -1, end: BODY.x1 + 1 };
/**
 * @param {number} from
 * @param {number} to
 */
export const posterClip = (from, to) => quad(from, to, -HEADROOM - 1, TILE.h + 1);

/** The X of the front edge of a body or a bar that is open from 0 to 1. */
export const frontEdge = (open) => healthX(100 * open);
/**
 * A band of light on one part of the tile, or "" when the band is outside of the part.
 *
 * @param {"tab" | "body" | "bar"} part
 * @param {number} from
 * @param {number} to
 * @param {number} top
 */
export function lightBand(part, from, to, top) {
  const x0 = Math.max(from, part === "tab" ? 0 : BODY.x0);
  const x1 = Math.min(to, part === "tab" ? TAB_W - gapGrowth(top) : BODY.x1);
  if (x1 <= x0) return "";
  if (part === "bar") return quad(x0, x1, BAR.y0, BAR.y1);
  return quad(x0, x1, top, part === "tab" ? TILE.h : BODY.y1 - gapGrowth(top));
}

const FLASH_W = 30;
/**
 * The band of light that crosses the body from the tab to the front.
 *
 * @param {number} progress From 0 to 1.
 * @param {number} top
 */
export function flashBand(progress, top) {
  const start = BODY.x0 - FLASH_W + (BODY.x1 - BODY.x0 + FLASH_W) * progress;
  return lightBand("body", start, start + FLASH_W, top);
}

// A plain scale would also change the slant. The third value of each matrix puts the slant back.
/**
 * Scales the body or the bar in X. The rear edge stays in place.
 *
 * @param {number} open From 0 to 1.
 */
export const scaleFromRear = (open) =>
  `matrix(${open} 0 ${((open - 1) * SLANT) / TILE.h} 1 ${(1 - open) * (BODY.x0 + SLANT)} 0)`;
/**
 * Scales the tab in Y. The bottom edge stays in place.
 *
 * @param {number} open From 0 to 1.
 */
export const scaleFromBottom = (open) =>
  `matrix(1 0 ${((1 - open) * SLANT) / TILE.h} ${open} ${(open - 1) * SLANT} ${(1 - open) * TILE.h})`;
/** Two opposite arrows with the size and the centre of a class icon. */
export const swapGlyph =
  "M-5.5,-3.8h6.5v-1.9l4.5,2.7l-4.5,2.7v-1.9h-6.5zM5.5,3.8h-6.5v1.9l-4.5,-2.7l4.5,-2.7v1.9h6.5z";

export const bombChip = quad(BODY.x1 - 11, BODY.x1, 0, 11);
export const bombMark = `M${round(BODY.x1 - 5.5 + lean(5.5))},1.7l3.8,3.8l-3.8,3.8l-3.8,-3.8z`;
