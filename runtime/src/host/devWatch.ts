import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";
import { REPO_ROOT } from "../utils/paths.js";
import { isServedPath, isSkippedSegment, type DevSources } from "./devSources.js";
import type { WsServer } from "../server/WsServer.js";
import { USER_PLUGINS_DIR } from "./discovery.js";

/** The files that reload the overlays in a source folder that the runtime does not pack. */
const WATCHED_EXT = new Set([".vue", ".js", ".mjs", ".css", ".json", ".svg", ".png", ".riv"]);
/** Files that the stage loads from the source folder in dev. A save reloads the overlay. */
const OVERLAY_EXT = new Set([".vue", ".js", ".mjs", ".css", ".svg", ".png", ".riv"]);
/**
 * Files that the plugin process reads from its packed archive: the entry module and its imports, the manifest,
 * the locales, and the raw `js` and `overrides` folders. A save repacks the plugin and loads the new archive.
 */
const CODE_EXT = new Set([".ts", ".tsx", ".mts", ".cts", ".cjs", ".json"]);
const CODE_DIRS = new Set(["js", "overrides"]);
/**
 * Folders that ship their .js files raw for the stage. pack-plugins.mjs ships no .js file from other folders and no
 * .js or .mjs file from the root, so such a file gets to the plugin only through the bundle of the entry module.
 */
const RAW_JS_DIRS = new Set(["ui", "components", "assets"]);
/** Folders that pack-plugins.mjs never ships. */
const SKIPPED_DIRS = new Set(["node_modules", "tools", "test", "tests"]);
const DEBOUNCE_MS = 80;
// One save can write several files (save all, a formatter), and one build covers them all.
const CODE_DEBOUNCE_MS = 250;
const PACK_SCRIPT = path.join(REPO_ROOT, "runtime", "scripts", "pack-plugins.mjs");
// The installed App has no repo checkout, so its watcher only reloads overlays, and the author repacks by hand.
const CAN_PACK = fs.existsSync(PACK_SCRIPT);
const PACK_TIMEOUT_MS = 60_000;
/** The line that pack-plugins.mjs prints for each archive. The path is relative to the repo root. */
const PACKED_LINE = /^packed \S+ →\s*(.+?) \(\d+ files, \d+ bytes\)$/m;
/** The line that pack-plugins.mjs prints for a failed pack. It holds the first error as `file:line:column: text`. */
const FAILED_LINE = /^FAILED \S+: (.+)$/m;

export type ChangeKind = "overlay" | "code";

/** What a save of `rel`, a path in the plugin's source folder, needs. Null for a file that does not ship. */
export function classifyChange(rel: string): ChangeKind | null {
  if (!isServedPath(rel)) return null;
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => SKIPPED_DIRS.has(p))) return null;
  const ext = path.extname(rel).toLowerCase();
  const top = parts.length > 1 ? (parts[0] ?? "") : "";
  if (CODE_EXT.has(ext) || CODE_DIRS.has(top)) return "code";
  if (ext === ".js") return RAW_JS_DIRS.has(top) ? "overlay" : "code";
  if (ext === ".mjs") return top ? "overlay" : "code";
  return OVERLAY_EXT.has(ext) ? "overlay" : null;
}

/** A save in a folder that the runtime does not pack can only reload the overlays. */
function overlayChange(rel: string): ChangeKind | null {
  return WATCHED_EXT.has(path.extname(rel).toLowerCase()) && isServedPath(rel) ? "overlay" : null;
}

export type PackOutcome = { file: string; output: string } | { file: null; output: string; error: string };

/**
 * Repack the plugin in `dir` into the plugins folder, with the script that `npm run pack:plugins` runs.
 * `file` is the archive that the script wrote. When the pack fails, `error` is the reason to show on the stage.
 */
export function packPlugin(dir: string): Promise<PackOutcome> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [PACK_SCRIPT, path.basename(dir)],
      {
        cwd: REPO_ROOT,
        // The App runs the runtime on Electron's Node with ELECTRON_RUN_AS_NODE, and the child gets it from this env.
        env: { ...process.env, FUSE_PACK_SRC_DIR: path.dirname(dir), FUSE_PACK_OUT_DIR: USER_PLUGINS_DIR },
        timeout: PACK_TIMEOUT_MS,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        const output = `${stdout}${stderr}`.trim();
        const packed = err ? null : PACKED_LINE.exec(stdout);
        if (packed) {
          resolve({ file: path.resolve(REPO_ROOT, packed[1]!), output });
          return;
        }
        // A script that does not start, or that the timeout stops, prints no FAILED line.
        const error = FAILED_LINE.exec(output)?.[1] ?? (output.split("\n").at(-1)?.trim() || "The App console gives the reason.");
        resolve({ file: null, output, error });
      },
    );
  });
}

type FileStamp = { mtimeMs: number; size: number };

function readStamp(file: string): FileStamp | null {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
  } catch {
    return null;
  }
}

/** The stamps of the watched files under `root`. The walk skips node_modules, which can hold many thousand files. */
function snapshot(
  root: string,
  watched: (rel: string) => boolean,
  dir = root,
  stamps = new Map<string, FileStamp>(),
): Map<string, FileStamp> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return stamps;
  }
  for (const entry of entries) {
    if (isSkippedSegment(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) snapshot(root, watched, file, stamps);
    else if (watched(path.relative(root, file))) {
      const stamp = readStamp(file);
      if (stamp) stamps.set(file, stamp);
    }
  }
  return stamps;
}

// On Windows, libuv asks ReadDirectoryChangesW for last-access and attribute
// changes too, so a plain read of a source file fires a watch event. Only a new
// mtime or size, a new file, or a removed file counts as a write.
function takeWrite(stamps: Map<string, FileStamp>, file: string): boolean {
  const next = readStamp(file);
  if (!next) return stamps.delete(file);
  const prev = stamps.get(file);
  if (prev && prev.mtimeMs === next.mtimeMs && prev.size === next.size) return false;
  stamps.set(file, next);
  return true;
}

/**
 * Overlay live reload: a saved source file reloads the overlays on the stage. In a FUSE checkout, a saved code file
 * of a plugin in FUSE_DEV_PLUGINS_SRC calls `onCodeChange`, which repacks the plugin.
 */
export class DevWatcher {
  private server: WsServer;
  private sources: DevSources;
  private onCodeChange: (pluginId: string) => void;
  private watchers = new Map<string, { dir: string; watcher: fs.FSWatcher }>();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(server: WsServer, sources: DevSources, onCodeChange: (pluginId: string) => void) {
    this.server = server;
    this.sources = sources;
    this.onCodeChange = onCodeChange;
  }

  /** Start watching the source folder of `pluginId`, if developer mode maps one. No-op otherwise. */
  watch(pluginId: string): void {
    const dir = this.sources.dirFor(pluginId);
    // `reloadPlugins` re-instantiates every plugin; keep the existing watcher.
    if (this.watchers.get(pluginId)?.dir === dir) return;
    this.unwatch(pluginId);
    if (!dir) return;
    // The App's source folder belongs to `fuse-plugin dev`, which packs the plugin itself.
    const inCheckout = this.sources.checkoutDir(pluginId) === dir;
    const kindOf = inCheckout && CAN_PACK ? classifyChange : overlayChange;
    try {
      const stamps = snapshot(dir, (rel) => kindOf(rel) !== null);
      const watcher = fs.watch(dir, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const rel = String(filename);
        const kind = kindOf(rel);
        if (!kind) return;
        if (!takeWrite(stamps, path.join(dir, rel))) return;
        this.schedule(pluginId, kind);
      });
      watcher.on("error", (e) => logger.warning(`dev watch error for '${pluginId}': ${String(e)}`));
      this.watchers.set(pluginId, { dir, watcher });
      const note = !inCheckout ? "" : CAN_PACK ? ", a code save repacks it" : `, no ${PACK_SCRIPT}, so a code save does not repack`;
      logger.info(`dev watch: ${pluginId} -> ${dir}${note}`);
    } catch (e) {
      logger.warning(`dev watch: failed to watch ${dir}: ${String(e)}`);
    }
  }

  /** Watch the mapped folders of `pluginIds` and no others. Call after the source folders or the plugins change. */
  sync(pluginIds: Iterable<string>): void {
    const wanted = new Set(pluginIds);
    for (const [pluginId, { dir }] of [...this.watchers]) {
      if (!wanted.has(pluginId) || this.sources.dirFor(pluginId) !== dir) this.unwatch(pluginId);
    }
    for (const pluginId of wanted) this.watch(pluginId);
  }

  private unwatch(pluginId: string): void {
    for (const kind of ["overlay", "code"] satisfies ChangeKind[]) {
      const key = `${kind}:${pluginId}`;
      clearTimeout(this.timers.get(key));
      this.timers.delete(key);
    }
    const current = this.watchers.get(pluginId);
    if (!current) return;
    current.watcher.close();
    this.watchers.delete(pluginId);
    logger.info(`dev watch: stopped ${pluginId}`);
  }

  private schedule(pluginId: string, kind: ChangeKind): void {
    const key = `${kind}:${pluginId}`;
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(
        () => {
          this.timers.delete(key);
          if (kind === "code") {
            this.onCodeChange(pluginId);
            return;
          }
          this.reloadOverlays(pluginId);
        },
        kind === "code" ? CODE_DEBOUNCE_MS : DEBOUNCE_MS,
      ),
    );
  }

  /** Tell every stage to load the overlay files of `pluginId` again from its source folder. */
  reloadOverlays(pluginId: string): void {
    logger.info(`dev reload: ${pluginId}`);
    this.server.broadcastOverlay({ type: "overlay:reload", pluginId, rev: Date.now() });
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const { watcher } of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }
}
