import { ref } from "vue";

const FAMILY = "NormalidadExtended";
const WEIGHT = "700";

/** True when the font is in the page. A text width that depends on it is then measured again. */
export const fontReady = ref(false);

let loading;

/**
 * Loads Normalidad Extended Bold, because the App gives an overlay only the Compact cuts. The security policy of the
 * stage blocks a font URL on the plugin server but permits a fetch, so the font goes in as bytes.
 *
 * @param {string} assetRoot URL of the plugin's assets folder.
 */
export function loadDisplayFont(assetRoot) {
  loading ??= addFont(`${assetRoot}/fonts/Normalidad_Extended_Bold.otf`).catch((error) => {
    loading = undefined;
    console.warn("[hud_scoreboard] The display font did not load:", error);
  });
}

async function addFont(url) {
  // A live reload runs this module again in the same page.
  if (![...document.fonts].some((face) => face.family === FAMILY)) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const face = new FontFace(FAMILY, await response.arrayBuffer(), { weight: WEIGHT });
    document.fonts.add(await face.load());
  }
  fontReady.value = true;
}

// A canvas rounds small sizes to its pixel grid, so the text is measured large and scaled down.
const MEASURE_SIZE = 100;
const pen = document.createElement("canvas").getContext("2d");

/**
 * SVG text has no ellipsis of its own.
 *
 * @param {string} text
 * @param {number} size Font size in the units of the drawing.
 * @param {number} maxWidth Width in the same units.
 */
export function fitDisplayText(text, size, maxWidth) {
  if (!pen) return text;
  pen.font = `${WEIGHT} ${MEASURE_SIZE}px ${FAMILY}, Normalidad, system-ui, sans-serif`;
  const fits = (value) => (pen.measureText(value).width * size) / MEASURE_SIZE <= maxWidth;
  if (fits(text)) return text;
  const chars = [...text];
  while (chars.length > 1 && !fits(`${chars.join("").trimEnd()}…`)) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}
