import { Dynamics } from "fuse_ui/ui/dynamics.mjs";

const LOW_HEALTH = 25;

/** @param {number} health Health from 0 to 100. */
export const isLow = (health) => health > 0 && health < LOW_HEALTH;

/**
 * Props of the motion element around the fill. The loss band stays outside it, so that a hit never blinks away.
 * `initial` is a value and not `false`, because `false` skips the first animation and a bar that starts low stays still.
 */
export const STEADY = { initial: { opacity: 1 }, animate: { opacity: 1 }, transition: Dynamics.quick };
export const BLINK = {
  initial: { opacity: 1 },
  animate: { opacity: [1, 0.25, 1] },
  transition: { duration: 0.6, repeat: Infinity, ease: /** @type {const} */ ("easeInOut") },
};
