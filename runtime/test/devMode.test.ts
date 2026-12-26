import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";

// paths.ts reads these at import time. An empty FUSE_DEV_PLUGINS turns the checkout flow off.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "fuse-devmode-"));
const pluginsDir = path.join(root, "plugins");
fs.mkdirSync(pluginsDir);
process.env.FUSE_REPO_ROOT = root;
process.env.FUSE_USER_PLUGINS_DIR = pluginsDir;
process.env.FUSE_DEV_PLUGINS = "";
const { DevSources, isServedPath } = await import("../src/host/devSources.js");
const { changedFiles, isStageCode, sameRuntime, withDependents } = await import("../src/host/pluginReload.js");
const { ArchiveWatcher } = await import("../src/host/archiveWatch.js");
const { pruneCacheFor, scanArchive } = await import("../src/host/discovery.js");
const { PLUGINS_CACHE_DIR } = await import("../src/utils/paths.js");
type DiscoveredPlugin = import("../src/host/types.js").DiscoveredPlugin;

function writeTree(dir: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

function archive(name: string, files: Record<string, string>): string {
  const file = path.join(pluginsDir, name);
  fs.writeFileSync(file, zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))));
  return file;
}

const manifest = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ plugin_id: "p", version: "1.0.0", entry: "plugin:P", ...extra });

test("served paths have no empty, dot or node_modules segment", () => {
  for (const ok of ["ui/a.vue", "assets/x.riv", "a.vue", "ui\\a.vue"]) assert.equal(isServedPath(ok), true, ok);
  for (const bad of [".env", "ui/.secret", "node_modules/x/index.js", "ui//a.vue", ".git/config"]) {
    assert.equal(isServedPath(bad), false, bad);
  }
});

test("a plugin folder maps to the plugin_id of its manifest", () => {
  const dir = path.join(root, "src-one", "my_folder");
  writeTree(dir, { "manifest.json": JSON.stringify({ plugin_id: "myPlugin" }) });
  const sources = new DevSources();
  assert.equal(sources.configure(true, dir), true);
  assert.equal(sources.dirFor("myPlugin"), path.resolve(dir));
  assert.equal(sources.dirFor("my_folder"), null);
  assert.equal(sources.configure(true, dir), false, "the same settings change nothing");
  assert.equal(sources.configure(false, dir), true);
  assert.equal(sources.dirFor("myPlugin"), null);
});

test("a folder of plugin folders maps each one, and skips dot and node_modules folders", () => {
  const dir = path.join(root, "src-many");
  writeTree(dir, {
    "a/manifest.json": JSON.stringify({ plugin_id: "a" }),
    "b_folder/manifest.json": "{ not json",
    ".hidden/manifest.json": JSON.stringify({ plugin_id: "hidden" }),
    "node_modules/manifest.json": JSON.stringify({ plugin_id: "nm" }),
    "notes/readme.txt": "x",
  });
  const sources = new DevSources();
  sources.configure(true, dir);
  assert.deepEqual(sources.settingIds().sort(), ["a", "b_folder"]);
  assert.equal(sources.dirFor("hidden"), null);
  assert.equal(sources.dirFor("nm"), null);
});

test("a folder added later maps after a rescan", () => {
  const dir = path.join(root, "src-later");
  fs.mkdirSync(dir, { recursive: true });
  const sources = new DevSources();
  sources.configure(true, dir);
  assert.equal(sources.dirFor("late"), null);
  writeTree(dir, { "late/manifest.json": JSON.stringify({ plugin_id: "late" }) });
  sources.rescan();
  assert.equal(sources.dirFor("late"), path.join(path.resolve(dir), "late"));
});

test("stage code is the files that the process bundle never reads", () => {
  for (const ok of ["ui/a.vue", "js/x.mjs", "ui/index.js", "ui/style.css"]) assert.equal(isStageCode(ok), true, ok);
  for (const bad of ["manifest.json", "assets/data.json", "assets/a.riv", "assets/a.png"]) assert.equal(isStageCode(bad), false, bad);
});

test("changedFiles lists added, removed and changed files", () => {
  const a = path.join(root, "cmp-a");
  const b = path.join(root, "cmp-b");
  writeTree(a, { "same.txt": "1", "changed.vue": "old", "removed.css": "x", "ui/deep.mjs": "1" });
  writeTree(b, { "same.txt": "1", "changed.vue": "new", "added.json": "{}", "ui/deep.mjs": "1" });
  assert.deepEqual(changedFiles(a, b), ["added.json", "changed.vue", "removed.css"]);
});

function spec(id: string, packageRoot: string, extra: Partial<DiscoveredPlugin> = {}): DiscoveredPlugin {
  return {
    pluginId: id,
    name: id,
    version: "1.0.0",
    description: "",
    author: "",
    homepage: "",
    tags: [],
    isCore: false,
    archivePath: "",
    packageRoot,
    checksum: "",
    entryPath: path.join(packageRoot, "plugin.js"),
    entryClass: "P",
    hasRuntime: true,
    requiresCalibration: false,
    calibrationStages: 1,
    lifecycle: "plugin",
    apps: [],
    manifest: {},
    ...extra,
  } as DiscoveredPlugin;
}

test("sameRuntime compares the manifest and the entry module", () => {
  const a = path.join(root, "rt-a");
  const b = path.join(root, "rt-b");
  const c = path.join(root, "rt-c");
  writeTree(a, { "manifest.json": manifest(), "plugin.js": "export class P {}", "ui/a.vue": "1" });
  writeTree(b, { "manifest.json": manifest(), "plugin.js": "export class P {}", "ui/a.vue": "2" });
  writeTree(c, { "manifest.json": manifest(), "plugin.js": "export class P { x = 1 }" });
  assert.equal(sameRuntime(spec("p", a), spec("p", b)), true);
  assert.equal(sameRuntime(spec("p", a), spec("p", c)), false);
  const d = path.join(root, "rt-d");
  writeTree(d, { "manifest.json": manifest({ version: "1.0.1" }), "plugin.js": "export class P {}" });
  assert.equal(sameRuntime(spec("p", a), spec("p", d)), false);
});

test("withDependents follows required and optional dependencies through other plugins", () => {
  const specs = [
    spec("lib", root),
    spec("ui", root, { manifest: { dependencies: ["lib"] } }),
    spec("app", root, { manifest: { dependencies: { ui: ">=1.0" } } }),
    spec("extra", root, { manifest: { optional_dependencies: ["lib"] } }),
    spec("other", root),
  ];
  assert.deepEqual([...withDependents("lib", specs)].sort(), ["app", "extra", "lib", "ui"]);
  assert.deepEqual([...withDependents("other", specs)], ["other"]);
});

test("pruneCacheFor removes only the old folders of that plugin", async () => {
  const first = await scanArchive(archive("p-1.fuse", { "p/manifest.json": manifest(), "p/plugin.js": "export class P {}" }));
  const second = await scanArchive(archive("p-2.fuse", { "p/manifest.json": manifest(), "p/plugin.js": "export class P { y = 2 }" }));
  const other = await scanArchive(archive("pq.fuse", { "p-q/manifest.json": JSON.stringify({ plugin_id: "p-q", entry: "plugin:P" }), "p-q/plugin.js": "export class P {}" }));
  assert.ok(first && second && other);
  pruneCacheFor("p", [second.packageRoot]);
  assert.equal(fs.existsSync(first.packageRoot), false);
  assert.equal(fs.existsSync(second.packageRoot), true);
  assert.equal(fs.existsSync(other.packageRoot), true, "a plugin id that starts with 'p-' keeps its folder");
  assert.ok(fs.readdirSync(PLUGINS_CACHE_DIR).length >= 2);
});

test("the archive watcher reports a finished archive once, and not a removed one", async () => {
  const seen: string[] = [];
  const watcher = new ArchiveWatcher(pluginsDir, (file) => seen.push(path.basename(file)));
  watcher.start();
  try {
    archive("watched.fuse", { "w/manifest.json": "{}" });
    fs.writeFileSync(path.join(pluginsDir, "notes.txt"), "not an archive");
    const removed = archive("removed.fuse", { "r/manifest.json": "{}" });
    fs.rmSync(removed);
    const until = Date.now() + 5000;
    while (!seen.includes("watched.fuse") && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 600));
    assert.deepEqual(seen, ["watched.fuse"]);
  } finally {
    watcher.stop();
  }
});

test("the archive watcher waits for the end record of a partial archive", async () => {
  const seen: string[] = [];
  const watcher = new ArchiveWatcher(pluginsDir, (file) => seen.push(path.basename(file)));
  watcher.start();
  try {
    const bytes = zipSync({ "s/manifest.json": strToU8("{}") });
    const file = path.join(pluginsDir, "slow.fuse");
    fs.writeFileSync(file, bytes.subarray(0, bytes.length - 22));
    await new Promise((r) => setTimeout(r, 900));
    assert.deepEqual(seen, [], "a file with no end record is not reported");
    fs.writeFileSync(file, bytes);
    const until = Date.now() + 5000;
    while (!seen.length && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(seen, ["slow.fuse"]);
  } finally {
    watcher.stop();
  }
});
