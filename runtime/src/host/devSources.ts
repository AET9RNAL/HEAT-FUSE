/**
 * Developer mode: the source folders that overlay live reload reads.
 *
 * Two inputs give folders. The App's Developer settings name one folder: a
 * plugin folder, or a folder of plugin folders. FUSE_DEV_PLUGINS and
 * FUSE_DEV_PLUGINS_SRC give the folders of a FUSE checkout. Each folder maps to
 * the plugin_id in its manifest.json, as the packers name the archive folder, so
 * a folder name that differs from its plugin_id still maps.
 */
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";
import { DEV_PLUGINS, DEV_PLUGINS_ALL, DEV_PLUGINS_SRC } from "../utils/paths.js";

/** Folders that never go into an archive. They can hold secrets (`.env`) and many files (`node_modules`). */
export function isSkippedSegment(segment: string): boolean {
  return segment === "node_modules" || segment.startsWith(".");
}

/** A relative path with no empty, dot or node_modules segment. */
export function isServedPath(rel: string): boolean {
  return rel.split(/[\\/]/).every((segment) => segment !== "" && !isSkippedSegment(segment));
}

/** The plugin_id of a plugin folder, its folder name when the manifest has none, or null with no manifest. */
function manifestId(dir: string): string | null {
  let raw: string;
  try {
    raw = fs.readFileSync(path.join(dir, "manifest.json"), "utf8");
  } catch {
    return null;
  }
  try {
    const manifest = JSON.parse(raw) as { plugin_id?: unknown } | null;
    if (manifest && typeof manifest.plugin_id === "string" && manifest.plugin_id) return manifest.plugin_id;
  } catch {
    // A manifest that does not parse fails the build too. Its folder name is the best guess until then.
  }
  return path.basename(dir);
}

/** `dir` itself when it holds a manifest.json, otherwise each plugin folder directly inside it. */
function pluginFolders(dir: string): Array<[string, string]> {
  const own = manifestId(dir);
  if (own) return [[own, dir]];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Array<[string, string]> = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || isSkippedSegment(entry.name)) continue;
    const sub = path.join(dir, entry.name);
    const id = manifestId(sub);
    if (id) out.push([id, sub]);
  }
  return out;
}

export class DevSources {
  private enabled = false;
  private folder = "";
  private dirs = new Map<string, string>();
  private fromSetting: string[] = [];
  private warned = new Set<string>();

  constructor() {
    this.rescan();
  }

  /** The App's Developer settings. True when the map of source folders changed. */
  configure(enabled: boolean, folder: string): boolean {
    const before = this.key();
    this.enabled = enabled;
    this.folder = folder;
    this.rescan();
    return this.key() !== before;
  }

  /** Read the folders again. A plugin folder that is added later maps only after this. */
  rescan(): void {
    const next = new Map<string, string>();
    const fromSetting: string[] = [];
    if (this.enabled && this.folder) {
      for (const [id, dir] of pluginFolders(this.folder)) {
        if (next.has(id)) continue;
        next.set(id, path.resolve(dir));
        fromSetting.push(id);
      }
    }
    if ((DEV_PLUGINS_ALL || DEV_PLUGINS.size) && fs.existsSync(DEV_PLUGINS_SRC)) {
      for (const [id, dir] of pluginFolders(DEV_PLUGINS_SRC)) {
        // The App's folder wins: it is the newer choice.
        if (next.has(id)) continue;
        if (DEV_PLUGINS_ALL || DEV_PLUGINS.has(id) || DEV_PLUGINS.has(path.basename(dir))) next.set(id, path.resolve(dir));
      }
    }
    for (const id of DEV_PLUGINS) {
      if (id === "*" || next.has(id) || [...next.values()].some((dir) => path.basename(dir) === id) || this.warned.has(id)) continue;
      this.warned.add(id);
      logger.warning(`dev watch: FUSE_DEV_PLUGINS names '${id}', but no plugin folder in ${DEV_PLUGINS_SRC} has that id`);
    }
    this.dirs = next;
    this.fromSetting = fromSetting;
  }

  /** The source folder of `pluginId`, or null when developer mode does not cover it. */
  dirFor(pluginId: string): string | null {
    return this.dirs.get(pluginId) ?? null;
  }

  /** The source folder of `pluginId` when it comes from FUSE_DEV_PLUGINS_SRC and not from the App's folder. */
  checkoutDir(pluginId: string): string | null {
    return this.fromSetting.includes(pluginId) ? null : this.dirFor(pluginId);
  }

  /** The plugins found in the App's folder. */
  settingIds(): string[] {
    return [...this.fromSetting];
  }

  private key(): string {
    return [...this.dirs].map(([id, dir]) => `${id}=${dir}`).join("\n");
  }
}
