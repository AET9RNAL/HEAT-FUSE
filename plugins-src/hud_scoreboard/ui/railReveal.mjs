/**
 * The start and the end of a match on the rail. Every tile opens in the look of the leader: first the tab, then the body
 * and the bar behind a leading light. Then one wave of light crosses the whole team and leaves the normal tiles. All of it
 * goes from the outer end of the rail to the centre. The end of the match is the same clock in reverse.
 *
 * The plugin process also imports this file, so it has no imports of its own.
 */

/** All times are in seconds on the clock of the rail. */
const TAB = { at: 0, length: 0.2 };
const BODY = { at: 0.12, length: 0.3 };
const BAR = { at: 0.18, length: 0.3 };
/** The light is this much ahead of the edge that it opens. */
const LIGHT_LEAD = 0.05;
/** The delay of a tile at the centre end. */
const SPREAD = 0.3;
const WAVE = { at: 0.82, length: 0.6 };

/** At this time all tiles are open, and the wave did not start. */
export const OPEN_S = WAVE.at;
export const REVEAL_S = WAVE.at + WAVE.length;
/** The length of the end. The plugin keeps the board on the screen until it is over. */
export const REVEAL_OUT_S = 1;

/** Design units. */
export const WAVE_W = 24;
const SLIDE = 22;

/** @param {number} n */
const clamp = (n) => Math.min(1, Math.max(0, n));
/** @param {number} p */
const easeOut = (p) => 1 - (1 - clamp(p)) ** 3;
/** @param {number} p */
const easeInOut = (p) => (1 - Math.cos(Math.PI * clamp(p))) / 2;
/**
 * @param {number} time
 * @param {{ at: number, length: number }} step
 */
const progress = (time, step) => easeOut((time - step.at) / step.length);

/**
 * The distance of the wave from the outer end of the rail.
 *
 * @param {number} clock
 * @param {number} teamW
 */
export const waveAt = (clock, teamW) => easeInOut((clock - WAVE.at) / WAVE.length) * (teamW + WAVE_W);

/**
 * @typedef {object} Reveal
 * @property {number} tab How far the part is open, from 0 to 1.
 * @property {number} body
 * @property {number} bar
 * @property {number} bodyLight
 * @property {number} barLight
 * @property {number} slide Offset of the tile. It is negative, because the tile comes from the outer end.
 * @property {number} wave Position of the wave on the tile. It is 0 or less before the wave gets there.
 */

/**
 * @param {number} clock
 * @param {number} depth Distance of the tile from the outer end of the rail.
 * @param {number} teamW
 * @returns {Reveal}
 */
export function revealAt(clock, depth, teamW) {
  const time = clock - (SPREAD * depth) / teamW;
  const body = progress(time, BODY);
  return {
    tab: progress(time, TAB),
    body,
    bar: progress(time, BAR),
    bodyLight: progress(time + LIGHT_LEAD, BODY),
    barLight: progress(time + LIGHT_LEAD, BAR),
    slide: -SLIDE * (1 - body),
    wave: waveAt(clock, teamW) - depth,
  };
}
