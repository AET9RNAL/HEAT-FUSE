import fs from "node:fs";
import path from "node:path";
import { NOT_PACKED } from "./pack.js";

/** An editor saves in a burst (a temp file, a rename, a formatter pass), so one save gives one pack. */
const DEBOUNCE_MS = 150;

type Stamp = { mtimeMs: number; size: number };

function readStamp(file: string): Stamp | null {
  try {
    const st = fs.statSync(file);
    return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
  } catch {
    return null;
  }
}

/** True for a path, relative to the plugin folder, that no archive takes in. */
function ignored(rel: string, srcDir: string, outDir: string): boolean {
  const segments = rel.split(/[\\/]/);
  if (segments.some((s) => s.startsWith(".") || s === "node_modules")) return true;
  if (NOT_PACKED.has(segments[0]!)) return true;
  // An archive never packs another archive, and the output folder can be inside the plugin folder.
  if (rel.toLowerCase().endsWith(".fuse")) return true;
  const abs = path.resolve(srcDir, rel);
  return abs === outDir || abs.startsWith(outDir + path.sep);
}

function snapshot(srcDir: string, outDir: string, dir = srcDir, stamps = new Map<string, Stamp>()): Map<string, Stamp> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return stamps;
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (ignored(path.relative(srcDir, file), srcDir, outDir)) continue;
    if (entry.isDirectory()) snapshot(srcDir, outDir, file, stamps);
    else {
      const stamp = readStamp(file);
      if (stamp) stamps.set(file, stamp);
    }
  }
  return stamps;
}

/**
 * Call `onChange` after each saved change in the plugin folder, and never twice at the same time.
 * Returns the function that stops the watch.
 */
export function watchPlugin(srcDir: string, outDir: string, onChange: () => Promise<void>): () => void {
  const stamps = snapshot(srcDir, outDir);
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;

  const run = async (): Promise<void> => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await onChange();
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), DEBOUNCE_MS);
  };

  // On Windows a read fires a watch event too, and each pack reads every file. Only a new size or time,
  // a new file or a removed file is a change, or each pack would start the next one.
  const changed = (file: string): boolean => {
    if (fs.statSync(file, { throwIfNoEntry: false })?.isDirectory()) {
      // A folder moved in gives one event for the folder. The files that it holds get their own events
      // only when they change, so a known file keeps its stamp here.
      let added = false;
      for (const [known, stamp] of snapshot(srcDir, outDir, file)) {
        if (stamps.has(known)) continue;
        stamps.set(known, stamp);
        added = true;
      }
      return added;
    }
    const next = readStamp(file);
    if (!next) {
      // A removed folder gives one event for the folder and none for its files.
      let removed = stamps.delete(file);
      for (const known of [...stamps.keys()]) {
        if (known.startsWith(file + path.sep)) removed = stamps.delete(known) || removed;
      }
      return removed;
    }
    const prev = stamps.get(file);
    if (prev && prev.mtimeMs === next.mtimeMs && prev.size === next.size) return false;
    stamps.set(file, next);
    return true;
  };

  const watcher = fs.watch(srcDir, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const rel = String(filename);
    if (ignored(rel, srcDir, outDir)) return;
    if (changed(path.join(srcDir, rel))) schedule();
  });
  watcher.on("error", (e) => console.error(`watch error in ${srcDir}: ${e.message}`));
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}
