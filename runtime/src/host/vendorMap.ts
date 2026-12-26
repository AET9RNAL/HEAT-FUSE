/**
 * The npm modules that a plugin's overlay code imports. `fuse-plugin pack` bundles them into one file in `vendor/`
 * and lists them in `vendor/index.json`. The stage needs the list when it compiles a view, so the runtime sends it.
 */
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";

export interface VendorMap {
  /** The bundle file in `vendor/`. Its name holds a hash of its text. */
  bundle: string;
  /** The bare imports that the bundle exports, as the overlay code writes them. */
  modules: string[];
}

/** A plain file name, so that the stage URL cannot point outside `vendor/`. */
const BUNDLE_NAME = /^[A-Za-z0-9_-]+\.cjs$/;

/** The vendor map of an extracted package. Null when the package has none, or when its index is not valid. */
export function readVendorMap(packageRoot: string): VendorMap | null {
  const dir = path.join(packageRoot, "vendor");
  const indexFile = path.join(dir, "index.json");
  if (!fs.existsSync(indexFile)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile, "utf-8")) as { bundle?: unknown; modules?: unknown };
    const { bundle, modules } = raw;
    if (typeof bundle !== "string" || !BUNDLE_NAME.test(bundle)) throw new Error(`"bundle" must be a .cjs file name`);
    if (!Array.isArray(modules) || !modules.every((m) => typeof m === "string" && m.length > 0)) {
      throw new Error(`"modules" must be a list of import names`);
    }
    if (!fs.existsSync(path.join(dir, bundle))) throw new Error(`vendor/${bundle} is missing`);
    return { bundle, modules: [...(modules as string[])] };
  } catch (e) {
    logger.warning(`${indexFile} is not valid, so the overlays of this plugin get no npm modules: ${(e as Error).message}`);
    return null;
  }
}

export function sameVendorMap(a: VendorMap | null | undefined, b: VendorMap | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.bundle === b.bundle && a.modules.length === b.modules.length && a.modules.every((m, i) => m === b.modules[i]);
}
