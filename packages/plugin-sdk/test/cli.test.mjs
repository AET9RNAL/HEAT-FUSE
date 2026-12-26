import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unzipSync } from "fflate";

const PKG_DIR = fileURLToPath(new URL("..", import.meta.url));
const BIN = path.join(PKG_DIR, "bin", "fuse-plugin.mjs");
const read = (rel) => fs.readFileSync(path.join(PKG_DIR, rel), "utf-8");

function run(args, cwd) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf-8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fuse-plugin-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const entries = (file) => Object.keys(unzipSync(fs.readFileSync(file))).sort();

test("the package version is HOST_VERSION, so min_host_version can name the SDK version", () => {
  const hostVersion = /export const HOST_VERSION = "([^"]+)"/.exec(read("../../runtime/src/host/FuseHost.ts"))?.[1];
  assert.equal(JSON.parse(read("package.json")).version, hostVersion);
});

test("the build exports every value that the SDK source exports", async () => {
  const source = read("../../runtime/src/sdk/index.ts");
  const names = [...source.matchAll(/^export \{([^}]+)\} from/gm)].flatMap((m) => m[1].split(",").map((s) => s.trim()).filter(Boolean));
  const built = await import(pathToFileURL(path.join(PKG_DIR, "dist", "index.js")).href);
  assert.ok(names.length > 0);
  for (const name of names) assert.ok(name in built, `dist/index.js has no export '${name}'. Run npm run build.`);
});

test("init makes a plugin that packs into an archive the runtime can load", async (t) => {
  const root = tempDir(t);
  const dir = path.join(root, "my_plugin");
  const init = run(["init", dir], root);
  assert.equal(init.code, 0, init.out);
  assert.match(init.out, /Next:\n {2}cd my_plugin\n {2}npm install/);
  const manifest =JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8"));
  assert.equal(manifest.plugin_id, "my_plugin");
  assert.equal(manifest.entry, "plugin:MyPlugin");
  assert.equal(manifest.min_host_version, JSON.parse(read("package.json")).version);

  write(path.join(dir, "Overlay.vue"), "<template><div /></template>\n");
  write(path.join(dir, "assets", "icon.png"), "png");
  write(path.join(dir, "cam", "view.mjs"), "export {};\n");
  write(path.join(dir, "cam", "notes.txt"), "not shipped\n");
  write(path.join(dir, ".git", "hook.mjs"), "not shipped\n");
  write(path.join(dir, "node_modules", "x", "x.mjs"), "not shipped\n");
  write(path.join(dir, "test", "a.test.mjs"), "not shipped\n");

  const out = path.join(dir, "dist");
  const pack = run(["pack", "--out", out, "--release"], dir);
  assert.equal(pack.code, 0, pack.out);
  const archive = path.join(out, "MyPlugin-0.1.0.fuse");
  assert.deepEqual(entries(archive), [
    "my_plugin/Overlay.vue",
    "my_plugin/assets/icon.png",
    "my_plugin/cam/view.mjs",
    "my_plugin/manifest.json",
    "my_plugin/plugin.js",
  ]);

  // The bundle carries the SDK, so it loads with no node_modules beside it, as in the runtime's cache folder.
  const extracted = path.join(root, "extracted");
  for (const [name, bytes] of Object.entries(unzipSync(fs.readFileSync(archive)))) write(path.join(extracted, name), bytes);
  write(path.join(extracted, "my_plugin", "package.json"), '{ "type": "module" }');
  const mod = await import(pathToFileURL(path.join(extracted, "my_plugin", "plugin.js")).href);
  assert.equal(mod.MyPlugin.isFusePlugin, true);
  assert.doesNotMatch(fs.readFileSync(path.join(extracted, "my_plugin", "plugin.js"), "utf-8"), /sourceMappingURL/);
});

test("init keeps the files that exist and refuses a folder with a manifest", (t) => {
  const dir = tempDir(t);
  write(path.join(dir, "package.json"), '{ "name": "mine" }\n');
  const first = run(["init", "--id", "kept_plugin"], dir);
  assert.equal(first.code, 0, first.out);
  assert.equal(fs.readFileSync(path.join(dir, "package.json"), "utf-8"), '{ "name": "mine" }\n');
  assert.match(first.out, /kept the files that exist: package\.json/);
  assert.match(first.out, /Next:\n {2}npm install/);
  const second = run(["init", "--id", "kept_plugin"], dir);
  assert.equal(second.code, 1);
  assert.match(second.out, /exists already/);
});

test("a new archive replaces the other archives of the same plugin only", (t) => {
  const root = tempDir(t);
  const dir = path.join(root, "replace_me");
  assert.equal(run(["init", dir], root).code, 0);
  const out = path.join(root, "plugins");
  assert.equal(run(["pack", dir, "--out", out], root).code, 0);
  const other = path.join(root, "other");
  assert.equal(run(["init", other], root).code, 0);
  assert.equal(run(["pack", other, "--out", out], root).code, 0);

  const manifestFile = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf-8"));
  fs.writeFileSync(manifestFile, JSON.stringify({ ...manifest, version: "0.2.0" }));
  const r = run(["pack", dir, "--out", out], root);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /removed ReplaceMe-0\.1\.0\.fuse, another archive of replace_me/);
  assert.deepEqual(fs.readdirSync(out).sort(), ["Other-0.1.0.fuse", "ReplaceMe-0.2.0.fuse"]);
});

test("pack finds the plugins in the subfolders of a folder without a manifest", (t) => {
  const root = tempDir(t);
  assert.equal(run(["init", path.join(root, "one")], root).code, 0);
  assert.equal(run(["init", path.join(root, "two")], root).code, 0);
  write(path.join(root, "_shared", "manifest.json"), "{}");
  const r = run(["pack", "--out", path.join(root, "out")], root);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(fs.readdirSync(path.join(root, "out")).sort(), ["One-0.1.0.fuse", "Two-0.1.0.fuse"]);
});

test("check names a misspelt manifest field and exits with 1", (t) => {
  const dir = tempDir(t);
  assert.equal(run(["init", "--id", "checked"], dir).code, 0);
  assert.equal(run(["check"], dir).code, 0);
  const manifestFile = path.join(dir, "manifest.json");
  const { version, ...rest } = JSON.parse(fs.readFileSync(manifestFile, "utf-8"));
  fs.writeFileSync(manifestFile, JSON.stringify({ ...rest, verison: version }));
  const r = run(["check"], dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /Did you mean 'version'/);
});

test("dev packs again after a saved change, and a failed pack keeps the last archive", async (t) => {
  const root = tempDir(t);
  const dir = path.join(root, "live_plugin");
  assert.equal(run(["init", dir], root).code, 0);
  const out = path.join(root, "plugins");
  const child = spawn(process.execPath, [BIN, "dev", dir, "--out", out], { cwd: root });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  try {
    await devSession(child, dir, out);
  } finally {
    // The temp folder cleanup runs after this, and Windows does not remove the folder of a running process.
    child.kill();
    await exited;
  }
});

async function devSession(child, dir, out) {
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (re, from) => {
    for (const until = Date.now() + 20_000; !re.test(log.slice(from)); await sleep(50)) {
      if (Date.now() > until) throw new Error(`no ${re} in the dev output:\n${log}`);
    }
  };

  await waitFor(/Watching live_plugin/, 0);
  const archive = path.join(out, "LivePlugin-0.1.0.fuse");
  assert.ok(fs.existsSync(archive), log);

  let mark = log.length;
  write(path.join(dir, "Overlay.vue"), "<template><div /></template>\n");
  await waitFor(/packed live_plugin/, mark);
  assert.ok(entries(archive).includes("live_plugin/Overlay.vue"));

  mark = log.length;
  write(path.join(dir, "test", "a.test.mjs"), "not shipped\n");
  write(path.join(dir, "node_modules", "x", "index.js"), "not shipped\n");
  write(path.join(dir, ".git", "HEAD"), "not shipped\n");
  await sleep(800);
  assert.doesNotMatch(log.slice(mark), /changed/, "a file that never ships starts no pack");

  mark = log.length;
  const good = fs.readFileSync(archive);
  const source = fs.readFileSync(path.join(dir, "plugin.ts"), "utf-8");
  write(path.join(dir, "plugin.ts"), "export class {\n");
  await waitFor(/FAILED live_plugin/, mark);
  assert.deepEqual(fs.readFileSync(archive), good, "a failed pack keeps the last archive");

  mark = log.length;
  write(path.join(dir, "plugin.ts"), source);
  await waitFor(/packed live_plugin/, mark);
  assert.deepEqual(fs.readdirSync(out), ["LivePlugin-0.1.0.fuse"], "no temp file stays in the plugins folder");
}

test("a missing dependency fails the pack with the install step", (t) => {
  const dir = tempDir(t);
  assert.equal(run(["init", "--id", "needs_dep"], dir).code, 0);
  write(path.join(dir, "plugin.ts"), 'import "fuse-sdk-test-missing-dependency";\n');
  const r = run(["pack"], dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /Could not resolve "fuse-sdk-test-missing-dependency"/);
  assert.match(r.out, /Run: npm install fuse-sdk-test-missing-dependency/);
});
