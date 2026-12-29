/**
 * The line of the fuse, from the outer end to the clock. It follows the lower edge of the ally bar, in the units of the
 * bar drawing.
 *
 * @param {number} reach Distance from the outer end of the bar to the clock.
 * @returns {[number, number][]}
 */
function points(reach) {
  return [[27, 14.7], [205, 14.7], [217.7, 22.5], [reach, 22.5]];
}

const length = ([ax, ay], [bx, by]) => Math.hypot(bx - ax, by - ay);

/**
 * Starts at the clock, so a dash of the length `left` leaves the burnt end empty.
 *
 * @param {number} reach
 */
export function fusePath(reach) {
  return points(reach)
    .reverse()
    .map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`)
    .join("");
}

/**
 * The burning point.
 *
 * @param {number} reach
 * @param {number} left Part of the fuse that is left, 0 to 1.
 * @returns {[number, number]}
 */
export function burningPoint(reach, left) {
  const line = points(reach).reverse();
  const total = line.slice(1).reduce((sum, point, i) => sum + length(line[i], point), 0);
  let rest = Math.min(1, Math.max(0, left)) * total;
  for (let i = 1; i < line.length; i++) {
    const [from, to] = [line[i - 1], line[i]];
    const part = length(from, to);
    if (rest <= part) return [from[0] + ((to[0] - from[0]) * rest) / part, from[1] + ((to[1] - from[1]) * rest) / part];
    rest -= part;
  }
  return line[line.length - 1];
}
