/**
 * Developer mode: what a rebuilt archive changed, so that a one-plugin reload
 * restarts only what it must.
 */
import fs from "node:fs";
import path from "node:path";
import { dependencyIds } from "./resolver.js";
import type { DiscoveredPlugin } from "./types.js";

/**
 * Files that only the stage loads. Both packers bundle the process code into
 * the entry module, so a change to one of these files does not reach the
 * plugin process. Other files can: the process reads them through `ctx.assets`.
 */
const STAGE_CODE_EXT = new Set([".vue", ".mjs", ".js", ".css"]);

/** `fuse-plugin pack` writes the npm modules of the overlay code to `vendor/`. The process bundles its own modules. */
export function isVendorFile(rel: string): boolean {
  return rel.startsWith("vendor/");
}

export function isStageCode(rel: string): boolean {
  return isVendorFile(rel) || STAGE_CODE_EXT.has(path.extname(rel).toLowerCase());
}

/** Every file under `root`, by its path relative to `root` with forward slashes. */
function listFiles(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(child, childRel);
      else if (entry.isFile()) out.set(childRel, child);
    }
  };
  walk(root, "");
  return out;
}

function sameBytes(a: string, b: string): boolean {
  try {
    if (fs.statSync(a).size !== fs.statSync(b).size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

/** The files that were added, removed or changed between two extracted packages. */
export function changedFiles(prevRoot: string, nextRoot: string): string[] {
  const before = listFiles(prevRoot);
  const after = listFiles(nextRoot);
  const out: string[] = [];
  for (const [rel, file] of after) {
    const prev = before.get(rel);
    if (!prev || !sameBytes(prev, file)) out.push(rel);
  }
  for (const rel of before.keys()) if (!after.has(rel)) out.push(rel);
  return out.sort();
}

/** The plugin process would start with the same manifest and the same entry module. */
export function sameRuntime(prev: DiscoveredPlugin, next: DiscoveredPlugin): boolean {
  if (!sameBytes(path.join(prev.packageRoot, "manifest.json"), path.join(next.packageRoot, "manifest.json"))) return false;
  if (!prev.entryPath || !next.entryPath) return prev.entryPath === next.entryPath;
  if (path.relative(prev.packageRoot, prev.entryPath) !== path.relative(next.packageRoot, next.entryPath)) return false;
  return sameBytes(prev.entryPath, next.entryPath);
}

/** `pluginId` and every plugin that depends on it, directly or through other plugins. */
export function withDependents(pluginId: string, specs: Iterable<DiscoveredPlugin>): Set<string> {
  const all = [...specs];
  const out = new Set([pluginId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const spec of all) {
      if (out.has(spec.pluginId) || !dependencyIds(spec.manifest).some((id) => out.has(id))) continue;
      out.add(spec.pluginId);
      grew = true;
    }
  }
  return out;
}
