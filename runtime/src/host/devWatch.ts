import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";
import { isServedPath, isSkippedSegment, type DevSources } from "./devSources.js";
import type { WsServer } from "../server/WsServer.js";

const WATCHED_EXT = new Set([".vue", ".js", ".mjs", ".css", ".json", ".svg", ".png", ".riv"]);
const DEBOUNCE_MS = 80;

type FileStamp = { mtimeMs: number; size: number };

function isWatched(rel: string): boolean {
  return WATCHED_EXT.has(path.extname(rel).toLowerCase()) && isServedPath(rel);
}

function readStamp(file: string): FileStamp | null {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
  } catch {
    return null;
  }
}

/** The stamps of the watched files. The walk skips node_modules, which can hold many thousand files. */
function snapshot(dir: string, stamps = new Map<string, FileStamp>()): Map<string, FileStamp> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return stamps;
  }
  for (const entry of entries) {
    if (isSkippedSegment(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) snapshot(file, stamps);
    else if (WATCHED_EXT.has(path.extname(entry.name).toLowerCase())) {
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

/** Overlay live reload: a saved source file reloads the overlays on the stage. */
export class DevWatcher {
  private server: WsServer;
  private sources: DevSources;
  private watchers = new Map<string, { dir: string; watcher: fs.FSWatcher }>();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(server: WsServer, sources: DevSources) {
    this.server = server;
    this.sources = sources;
  }

  /** Start watching the source folder of `pluginId`, if developer mode maps one. No-op otherwise. */
  watch(pluginId: string): void {
    const dir = this.sources.dirFor(pluginId);
    // `reloadPlugins` re-instantiates every plugin; keep the existing watcher.
    if (this.watchers.get(pluginId)?.dir === dir) return;
    this.unwatch(pluginId);
    if (!dir) return;
    try {
      const stamps = snapshot(dir);
      const watcher = fs.watch(dir, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        const rel = String(filename);
        if (!isWatched(rel)) return;
        if (!takeWrite(stamps, path.join(dir, rel))) return;
        this.schedule(pluginId);
      });
      watcher.on("error", (e) => logger.warning(`dev watch error for '${pluginId}': ${String(e)}`));
      this.watchers.set(pluginId, { dir, watcher });
      logger.info(`dev watch: ${pluginId} -> ${dir}`);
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
    clearTimeout(this.timers.get(pluginId));
    this.timers.delete(pluginId);
    const current = this.watchers.get(pluginId);
    if (!current) return;
    current.watcher.close();
    this.watchers.delete(pluginId);
    logger.info(`dev watch: stopped ${pluginId}`);
  }

  private schedule(pluginId: string): void {
    clearTimeout(this.timers.get(pluginId));
    this.timers.set(
      pluginId,
      setTimeout(() => {
        this.timers.delete(pluginId);
        logger.info(`dev reload: ${pluginId}`);
        this.server.broadcastOverlay({ type: "overlay:reload", pluginId, rev: Date.now() });
      }, DEBOUNCE_MS),
    );
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const { watcher } of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }
}
