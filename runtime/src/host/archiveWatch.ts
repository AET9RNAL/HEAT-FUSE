/**
 * Developer mode: plugin reload. Watches the plugins folder and reports each
 * `.fuse` archive that a build wrote, after the write is complete.
 */
import fs from "node:fs";
import path from "node:path";
import { logger } from "../log.js";

/** A build writes in a burst (the archive, then the removal of the old version), so the events settle first. */
const SETTLE_MS = 200;
const RECHECK_MS = 150;
/** About 6 s: a copy that takes longer is not a build. */
const MAX_CHECKS = 40;
/** The zip end-of-central-directory record. A zip writer puts it last, so a partial archive does not end with it. */
const END_RECORD = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
/** The record is 22 bytes, plus a comment of at most 65535 bytes. */
const END_SPAN = 22 + 0xffff;

type Stamp = { size: number; mtimeMs: number };

function readStamp(file: string): Stamp | null {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

function hasEndRecord(file: string, size: number): boolean {
  const span = Math.min(size, END_SPAN);
  const buf = Buffer.alloc(span);
  try {
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, buf, 0, span, size - span);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // The writer can still hold the file open with no read share.
    return false;
  }
  return buf.lastIndexOf(END_RECORD) !== -1;
}

export class ArchiveWatcher {
  private readonly dir: string;
  private readonly onArchive: (file: string) => void;
  private watcher: fs.FSWatcher | null = null;
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(dir: string, onArchive: (file: string) => void) {
    this.dir = dir;
    this.onArchive = onArchive;
  }

  get running(): boolean {
    return this.watcher !== null;
  }

  start(): void {
    if (this.watcher) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const watcher = fs.watch(this.dir, (_event, filename) => {
        if (filename && String(filename).toLowerCase().endsWith(".fuse")) this.schedule(path.join(this.dir, String(filename)));
      });
      watcher.on("error", (e) => logger.warning(`plugin reload: watch error on ${this.dir}: ${String(e)}`));
      this.watcher = watcher;
      logger.info(`plugin reload: watching ${this.dir}`);
    } catch (e) {
      logger.warning(`plugin reload: could not watch ${this.dir}: ${String(e)}`);
    }
  }

  stop(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    if (!this.watcher) return;
    this.watcher.close();
    this.watcher = null;
    logger.info("plugin reload: stopped");
  }

  private schedule(file: string): void {
    clearTimeout(this.timers.get(file));
    this.timers.set(file, setTimeout(() => this.check(file, 0, null), SETTLE_MS));
  }

  /** The archive is done when two reads in a row see the same size and time, and the file ends with its end record. */
  private check(file: string, checks: number, prev: Stamp | null): void {
    this.timers.delete(file);
    if (!this.watcher) return;
    const now = readStamp(file);
    // A removed archive starts no reload: the plugin keeps running until the next full reload.
    if (!now) return;
    if (prev && now.size === prev.size && now.mtimeMs === prev.mtimeMs && now.size > 0 && hasEndRecord(file, now.size)) {
      this.onArchive(file);
      return;
    }
    if (checks >= MAX_CHECKS) {
      logger.warning(`plugin reload: ${path.basename(file)} did not finish writing, so it was not loaded`);
      return;
    }
    this.timers.set(file, setTimeout(() => this.check(file, checks + 1, now), RECHECK_MS));
  }
}
