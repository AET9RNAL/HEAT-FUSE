import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";
import { DEV_PLUGINS, DEV_PLUGINS_SRC, REPO_ROOT, isDevPlugin } from "../utils/paths.js";
import type { WsServer } from "../server/WsServer.js";
import { USER_PLUGINS_DIR } from "./discovery.js";

/** Files that the stage loads from plugins-src in dev. A save reloads the overlay. */
const OVERLAY_EXT = new Set([".vue", ".js", ".mjs", ".css", ".svg", ".png", ".riv"]);
/**
 * Files that the plugin process reads from its packed archive: the entry module and its imports, the manifest,
 * the locales, and the raw `js` and `overrides` folders. A save repacks the plugin and restarts its process.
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

export type ChangeKind = "overlay" | "code";

/** What a save of `rel`, a path in the plugin's source folder, needs. Null for a file that does not ship. */
export function classifyChange(rel: string): ChangeKind | null {
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => SKIPPED_DIRS.has(p))) return null;
  const ext = path.extname(rel).toLowerCase();
  const top = parts.length > 1 ? (parts[0] ?? "") : "";
  if (CODE_EXT.has(ext) || CODE_DIRS.has(top)) return "code";
  if (ext === ".js") return RAW_JS_DIRS.has(top) ? "overlay" : "code";
  if (ext === ".mjs") return top ? "overlay" : "code";
  return OVERLAY_EXT.has(ext) ? "overlay" : null;
}

/** Repack one plugin into the plugins folder, with the script that `npm run pack:plugins` runs. */
export function packPlugin(pluginId: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [PACK_SCRIPT, pluginId],
      {
        cwd: REPO_ROOT,
        // The App runs the runtime on Electron's Node with ELECTRON_RUN_AS_NODE, and the child gets it from this env.
        env: { ...process.env, FUSE_PACK_SRC_DIR: DEV_PLUGINS_SRC, FUSE_PACK_OUT_DIR: USER_PLUGINS_DIR },
        timeout: PACK_TIMEOUT_MS,
        windowsHide: true,
      },
      (err, stdout, stderr) => resolve({ ok: !err, output: `${stdout}${stderr}`.trim() }),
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

function snapshot(dir: string): Map<string, FileStamp> {
  const stamps = new Map<string, FileStamp>();
  for (const rel of fs.readdirSync(dir, { encoding: "utf8", recursive: true })) {
    if (!classifyChange(rel)) continue;
    const file = path.join(dir, rel);
    const stamp = readStamp(file);
    if (stamp) stamps.set(file, stamp);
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

export class DevWatcher {
  private server: WsServer;
  private onCodeChange: (pluginId: string) => void;
  private watchers = new Map<string, fs.FSWatcher>();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(server: WsServer, onCodeChange: (pluginId: string) => void) {
    this.server = server;
    this.onCodeChange = onCodeChange;
  }

  /** Start watching `pluginId` if it is opted into dev mode. No-op otherwise. */
  watch(pluginId: string): void {
    // `reloadPlugins` re-instantiates every plugin; keep the existing watcher.
    if (!isDevPlugin(pluginId) || this.watchers.has(pluginId)) return;
    const dir = path.join(DEV_PLUGINS_SRC, pluginId);
    if (!fs.existsSync(dir)) {
      if (DEV_PLUGINS.has(pluginId)) logger.warning(`dev watch: no source dir for '${pluginId}' at ${dir}`);
      return;
    }
    try {
      const stamps = snapshot(dir);
      const w = fs.watch(dir, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const rel = String(filename);
        const kind = classifyChange(rel);
        if (!kind) return;
        if (!takeWrite(stamps, path.join(dir, rel))) return;
        this.schedule(pluginId, kind === "code" && !CAN_PACK ? "overlay" : kind);
      });
      w.on("error", (e) => logger.warning(`dev watch error for '${pluginId}': ${String(e)}`));
      this.watchers.set(pluginId, w);
      logger.info(`dev watch: ${pluginId} -> ${dir}${CAN_PACK ? "" : ` (no ${PACK_SCRIPT}, so a code save does not repack)`}`);
    } catch (e) {
      logger.warning(`dev watch: failed to watch ${dir}: ${String(e)}`);
    }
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

  /** Tell every stage to load the overlay files of `pluginId` again from plugins-src. */
  reloadOverlays(pluginId: string): void {
    logger.info(`dev reload: ${pluginId}`);
    this.server.broadcastOverlay({ type: "overlay:reload", pluginId, rev: Date.now() });
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }
}
