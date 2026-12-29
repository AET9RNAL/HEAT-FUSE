/** @typedef {"normal" | "low" | "critical" | "overtime" | "hold"} Stage */
/** @typedef {{ left: number | null; total: number }} Overtime Seconds. */

const LOW_S = 300;
const CRITICAL_S = 60;
/** The last seconds of an overtime beat twice. */
const OVERTIME_RUSH_S = 5;

/**
 * "hold" is an overtime with no time left while the base is still contested.
 *
 * @param {number | null | undefined} seconds
 * @param {Overtime | null | undefined} overtime
 * @returns {Stage}
 */
export function clockStage(seconds, overtime) {
  if (overtime) return overtime.left === 0 ? "hold" : "overtime";
  if (seconds == null || seconds < 0 || seconds > LOW_S) return "normal";
  return seconds > CRITICAL_S ? "low" : "critical";
}

/** @param {number | null | undefined} seconds */
export function formatTime(seconds) {
  if (seconds == null || seconds < 0) return "--:--";
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Tile and digit sizes in the units of the drawing. */
export const TILES = {
  normal: { w: 48, h: 19.2, cut: 2.4, font: 12 },
  low: { w: 68, h: 28, cut: 3, font: 19.5 },
  critical: { w: 75, h: 31, cut: 3.4, font: 21.5 },
  overtime: { w: 62, h: 32, cut: 3.4, font: 20 },
  hold: { w: 62, h: 32, cut: 3.4, font: 20 },
};

/**
 * @param {number} t
 * @param {readonly (readonly [number, number])[]} stops Pairs of time and value, in the order of time.
 */
function valueAt(t, stops) {
  let [lastT, lastV] = stops[0];
  if (t <= lastT) return lastV;
  for (const [stopT, stopV] of stops) {
    if (t <= stopT) return lastV + ((stopV - lastV) * (t - lastT)) / (stopT - lastT || 1);
    [lastT, lastV] = [stopT, stopV];
  }
  return lastV;
}

/** Shorter than a second, so the clock rests before the next beat. */
export const BEAT_S = 0.95;

const HIDDEN = [[0, 0]];
const ONE_BEAT = {
  tile: [[0, 1], [0.04, 1.12], [0.15, 1.06], [0.4, 1.01], [0.8, 1]],
  rings: [
    { scale: [[0, 1.05], [0.04, 1.18], [0.15, 1.36], [0.4, 1.6], [0.65, 1.75]], opacity: [[0, 0], [0.04, 0.9], [0.15, 0.55], [0.4, 0.2], [0.65, 0]] },
    { scale: [[0, 1]], opacity: HIDDEN },
  ],
};
const TWO_BEATS = {
  tile: [[0, 1], [0.04, 1.18], [0.2, 1.05], [0.41, 1.02], [0.45, 1.1], [0.62, 1.03], [0.9, 1]],
  rings: [
    { scale: [[0, 1.05], [0.04, 1.24], [0.2, 1.5], [0.45, 1.75], [0.55, 1.82]], opacity: [[0, 0], [0.04, 0.95], [0.2, 0.45], [0.45, 0.12], [0.55, 0]] },
    { scale: [[0.41, 1.05], [0.45, 1.2], [0.65, 1.45], [0.9, 1.65]], opacity: [[0.41, 0], [0.45, 0.8], [0.65, 0.35], [0.9, 0]] },
  ],
};

/**
 * @param {Stage} stage
 * @param {number | null | undefined} left Seconds left on the clock that beats.
 * @returns {{ beats: 0 | 1 | 2; force: number }} `force` grows from 5:00 to 1:00.
 */
export function beatOf(stage, left) {
  if (stage === "critical") return { beats: 2, force: 1 };
  if (stage === "overtime") return { beats: left != null && left <= OVERTIME_RUSH_S ? 2 : 1, force: 1 };
  if (stage !== "low") return { beats: 0, force: 0 };
  return { beats: 1, force: 1 - 0.3 * (((left ?? CRITICAL_S) - CRITICAL_S) / (LOW_S - CRITICAL_S)) };
}

/**
 * The look of the clock at `t` seconds after a new second.
 *
 * @param {number} t
 * @param {{ beats: 0 | 1 | 2; force: number }} beat
 */
export function beatAt(t, { beats, force }) {
  if (!beats || t >= BEAT_S) return { tile: 1, rings: [{ scale: 1, opacity: 0 }, { scale: 1, opacity: 0 }] };
  const track = beats === 2 ? TWO_BEATS : ONE_BEAT;
  return {
    tile: 1 + (valueAt(t, track.tile) - 1) * force,
    rings: track.rings.map((ring) => ({
      scale: 1 + (valueAt(t, ring.scale) - 1) * force,
      opacity: valueAt(t, ring.opacity) * force,
    })),
  };
}
