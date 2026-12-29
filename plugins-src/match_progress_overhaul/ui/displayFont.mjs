// Another plugin can load the same font into the page of the stage, so this family has its own name.
const FAMILY = "MatchProgressDisplay";
const CUTS = [
  { weight: "500", file: "Normalidad_Extended_Medium.otf" },
  { weight: "700", file: "Normalidad_Extended_Bold.otf" },
];

let loading;

/**
 * Loads Normalidad Extended, because the App gives an overlay only the Compact cuts. The security policy of the stage
 * blocks a font URL on the plugin server but permits a fetch, so the font goes in as bytes.
 *
 * @param {string} assetRoot URL of the plugin's assets folder.
 */
export function loadDisplayFont(assetRoot) {
  loading ??= Promise.all(CUTS.map((cut) => addCut(assetRoot, cut))).catch((error) => {
    loading = undefined;
    console.warn("[match_progress_overhaul] The display font did not load:", error);
  });
}

async function addCut(assetRoot, { weight, file }) {
  // A live reload runs this module again in the same page.
  if ([...document.fonts].some((face) => face.family === FAMILY && face.weight === weight)) return;
  const response = await fetch(`${assetRoot}/fonts/${file}`);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${file}`);
  const face = new FontFace(FAMILY, await response.arrayBuffer(), { weight });
  document.fonts.add(await face.load());
}
