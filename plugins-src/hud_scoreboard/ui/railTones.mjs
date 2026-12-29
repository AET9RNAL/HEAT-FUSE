const INK = "#12191D";

/**
 * The dark partner of each game colour. A colour that the user picks gets a mix with the ink.
 *
 * @type {Record<string, string>}
 */
const DEEP = {
  "#7ABFDF": "#3F6273",
  "#FF6D46": "#99371C",
  "#78D098": "#3F7050",
  "#FFD85C": "#7D6A2C",
};

/** @param {string} bright "#RRGGBB" */
export function toneVars(bright) {
  return {
    "--bright": bright,
    "--deep": DEEP[bright.toUpperCase()] ?? `color-mix(in srgb, ${bright} 45%, ${INK})`,
  };
}

export const SQUAD_TONE = toneVars("#78D098");
export const SELF_TONE = toneVars("#FFD85C");
