import { onBeforeUnmount, ref, watch } from "vue";
import { animate } from "motion-v";

const TICK_MS = 350;
const BITE = { duration: 0.2, ease: "easeOut" };
const SWEEP = { duration: 0.5, ease: "easeInOut" };
const SWEEP_SIZE = { min: 12, max: 40 };

/**
 * A number that glides to its target.
 *
 * @param {import("vue").Ref<number>} target
 * @param {() => object | null} transition Null jumps to the target.
 */
export function useGlide(target, transition) {
  const value = ref(target.value);
  let glide;
  watch(target, (next) => {
    glide?.stop();
    const options = transition();
    if (!options) {
      value.value = next;
      return;
    }
    glide = animate(value.value, next, { ...options, onUpdate: (now) => (value.value = now) });
  });
  onBeforeUnmount(() => glide?.stop());
  return value;
}

/**
 * The rate of change of a health bar. All values are in percent of the full bar.
 *
 * The health lost in the running tick is the part from `level` to `lossEnd`, so its size is the rate of loss. On the
 * tick it turns white (`level` to `biteEnd`) and closes. A gain sends one light sweep through the fill, and the gain
 * sets the size of the sweep.
 *
 * @param {import("vue").Ref<number>} level Health from 0 to 100.
 * @param {() => unknown} [owner] The player on the bar. A new owner resets the motion, so that no false hit shows.
 */
export function useHealthMotion(level, owner = () => undefined) {
  const lossEnd = ref(level.value);
  const biteEnd = ref(0);
  /** @type {import("vue").Ref<{ start: number, size: number } | null>} */
  const sweep = ref(null);

  let gained = 0;
  let sweptThisTick = false;
  let clock;
  let biteMotion;
  let sweepMotion;

  function closeLoss() {
    biteMotion?.stop();
    biteMotion = animate(lossEnd.value, level.value, {
      ...BITE,
      onUpdate: (end) => (biteEnd.value = end),
      onComplete: () => (biteEnd.value = 0),
    });
  }

  // A sweep can take longer than a tick. The gain waits for its end, because a restart would never cross the fill.
  function sweepGain() {
    if (gained <= 0 || sweptThisTick || sweep.value) return;
    const size = Math.min(SWEEP_SIZE.max, Math.max(SWEEP_SIZE.min, gained));
    gained = 0;
    sweptThisTick = true;
    sweepMotion = animate(0, 1, {
      ...SWEEP,
      onUpdate: (progress) => (sweep.value = { start: progress * (level.value + size) - size, size }),
      onComplete: () => (sweep.value = null),
    });
  }

  function tick() {
    const lost = lossEnd.value > level.value;
    if (lost) closeLoss();
    lossEnd.value = level.value;
    sweptThisTick = false;
    sweepGain();
    if (!lost && !sweptThisTick && gained === 0) stopClock();
  }

  function stopClock() {
    clearInterval(clock);
    clock = undefined;
  }

  function stop() {
    stopClock();
    biteMotion?.stop();
    sweepMotion?.stop();
  }

  function reset() {
    stop();
    lossEnd.value = level.value;
    biteEnd.value = 0;
    sweep.value = null;
    gained = 0;
    sweptThisTick = false;
  }

  watch([level, owner], ([next, player], [prev, prevPlayer]) => {
    if (player !== prevPlayer) return reset();
    if (next < prev) lossEnd.value = Math.max(lossEnd.value, prev);
    // A rise from zero is a new vehicle and not a repair.
    else if (prev > 0) {
      gained += next - prev;
      sweepGain();
    }
    clock ??= setInterval(tick, TICK_MS);
  });

  onBeforeUnmount(stop);

  return { lossEnd, biteEnd, sweep };
}
