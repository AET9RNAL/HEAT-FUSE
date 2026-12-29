/**
 * A box with four cut corners.
 *
 * @param {number} w
 * @param {number} h
 * @param {number} cut Length of a cut along each side.
 */
export function cutBox(w, h, cut) {
  return `M${cut} 0H${w - cut}L${w} ${cut}V${h - cut}L${w - cut} ${h}H${cut}L0 ${h - cut}V${cut}Z`;
}

const INK = "#12191D";
const LIGHT = "#F8F7F6";

/** @param {string} hex "#RRGGBB" */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** @param {number} a @param {number} b */
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * The text color that is easier to read on a team color. The user can pick a dark one.
 *
 * @param {string} hex "#RRGGBB"
 */
export function textOn(hex) {
  const team = luminance(hex);
  return contrast(team, luminance(INK)) >= contrast(team, luminance(LIGHT)) ? INK : LIGHT;
}
