import { inject } from "vue";
import { CAMOS, EQUIPMENT, MODULES, OUTFITS, PERKS, STYLES, TALISMANS } from "./partIndex.mjs";

export const ASSETS = Symbol("heatStatsAssets");

const PARTS = {
  module: MODULES,
  equipment: EQUIPMENT,
  perk: PERKS,
  talisman: TALISMANS,
  camo: CAMOS,
  style: STYLES,
  outfit: OUTFITS,
};

/** Technical names whose render has another file name. In 1.3 the XM1 90 is `a13_xm1_90`. */
const TANK_ART = { a13_xm1_90: "a13_chrysler_xm1_ares_90" };

/** map_slug is the folder of the game's match background, /ui/assets/worlds/<slug>/. */
const MAPS = {
  "01_beirut": "scarred_city.jpg",
  "02_vietnam": "blossom_crash.jpg",
  "03_sunstroke": "sunstroke.jpg",
  "04_nordoko": "nord_oko.jpg",
  "05_friendshipdam": "nexus_dam.jpg",
  "06_aircraftcarrier": "aircraft_carrier.jpg",
  "07_projectphoenix": "phoenix.jpg",
  "08_inferno": "inferno_one.jpg",
  "09_moonshot": "moonshot.jpg",
  "10_eden": "eden.jpeg",
};

export function createAssets(state) {
  const root = () => `${state.base ?? ""}/assets`;
  return {
    logo: () => `${root()}/HSLogo.svg`,
    /** Vehicle keys are the slugs the renders are named after: `gb01_challenger`. */
    tank: (key) => (key ? `${root()}/tanks/${TANK_ART[key] ?? key}.webp` : ""),

    agent: (name) => (name ? `${root()}/agents/${String(name).toLowerCase()}.webp` : ""),

    /** Tag group icons; the slug is the file name, so it is also what the DB stores. */
    tag: (name) => (name ? `${root()}/icons/tags/${name}.svg` : ""),

    role: (role, outline = false) =>
      role ? `${root()}/classes/${String(role).toLowerCase()}${outline ? "_outline" : ""}.svg` : "",

    /** A loadout part by kind and game id: module, equipment, perk, talisman, camo, style or outfit. "" when there is no art. */
    part: (kind, id) => {
      const file = PARTS[kind]?.[id];
      return file ? `${root()}/${file}` : "";
    },

    map: (slug) => (MAPS[slug] ? `${root()}/maps/${MAPS[slug]}` : ""),
  };
}

export function useAssets() {
  return inject(ASSETS, () => createAssets({ base: "" }), true);
}
