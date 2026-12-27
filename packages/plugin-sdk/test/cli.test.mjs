import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { unzipSync, zipSync } from "fflate";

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

test("init gives the plugin class a name that plugin.ts does not import from the SDK", (t) => {
  const root = tempDir(t);
  for (const [id, cls] of [["fuse_plugin", "MyFusePlugin"], ["fuse_context", "MyFuseContext"]]) {
    const dir = path.join(root, id);
    const init = run(["init", dir], root);
    assert.equal(init.code, 0, init.out);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf-8")).entry, `plugin:${cls}`);
    assert.match(fs.readFileSync(path.join(dir, "plugin.ts"), "utf-8"), new RegExp(`^export class ${cls} extends FusePlugin \\{$`, "m"));
    const pack = run(["pack", dir, "--out", path.join(root, "plugins")], root);
    assert.equal(pack.code, 0, pack.out);
  }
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

  // An archive comment can hold the bytes of the end record signature, and an entry can have a comment of its own.
  const commented = zipSync({ "replace_me/manifest.json": [new Uint8Array(2), { comment: "entry note" }] });
  const comment = Buffer.from("PK\x05\x06 in the comment");
  const withComment = Buffer.concat([Buffer.from(commented), comment]);
  withComment.writeUInt16LE(comment.length, commented.length - 2);
  fs.writeFileSync(path.join(out, "Commented.fuse"), withComment);
  // Kept: a zip with two top-level folders, and a file that is not a zip.
  fs.writeFileSync(path.join(out, "Mixed.fuse"), zipSync({ "replace_me/a.txt": new Uint8Array(1), "other/b.txt": new Uint8Array(1) }));
  fs.writeFileSync(path.join(out, "Broken.fuse"), "not a zip");

  const manifestFile = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf-8"));
  fs.writeFileSync(manifestFile, JSON.stringify({ ...manifest, version: "0.2.0" }));
  const r = run(["pack", dir, "--out", out], root);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /removed ReplaceMe-0\.1\.0\.fuse, another archive of replace_me/);
  assert.match(r.out, /removed Commented\.fuse, another archive of replace_me/);
  assert.deepEqual(fs.readdirSync(out).sort(), ["Broken.fuse", "Mixed.fuse", "Other-0.1.0.fuse", "ReplaceMe-0.2.0.fuse"]);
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

/**
 * A plugin whose overlay can import an ESM package with a subpath, a CommonJS package, and a package with one file for
 * `import` and one for `require`, as npm installs them.
 */
function vendorPlugin(t, id) {
  const dir = path.join(tempDir(t), id);
  assert.equal(run(["init", dir], path.dirname(dir)).code, 0);
  const pkgFile = path.join(dir, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf-8"));
  fs.writeFileSync(pkgFile, JSON.stringify({ ...pkg, dependencies: { "esm-lib": "1.0.0", "cjs-lib": "1.0.0", "dual-lib": "1.0.0" } }));
  const lib = path.join(dir, "node_modules");
  write(path.join(lib, "esm-lib", "package.json"), '{ "name": "esm-lib", "type": "module", "exports": { ".": "./index.js", "./extra": "./extra.js" } }');
  write(path.join(lib, "esm-lib", "index.js"), 'import { ref } from "vue";\nexport class Thing { r = ref(1); }\nexport default () => new Thing();\n');
  write(path.join(lib, "esm-lib", "extra.js"), 'import { Thing } from "./index.js";\nexport const isThing = (x) => x instanceof Thing;\n');
  write(path.join(lib, "cjs-lib", "package.json"), '{ "name": "cjs-lib", "main": "index.js" }');
  write(path.join(lib, "cjs-lib", "index.js"), 'module.exports = (s) => "[" + s + "]";\n');
  write(
    path.join(lib, "dual-lib", "package.json"),
    '{ "name": "dual-lib", "exports": { ".": { "import": "./index.mjs", "require": "./index.cjs" }, "./addon": "./addon.mjs" } }',
  );
  write(path.join(lib, "dual-lib", "index.mjs"), "export class Base {}\n");
  write(path.join(lib, "dual-lib", "index.cjs"), "exports.Base = class Base {};\n");
  write(path.join(lib, "dual-lib", "addon.mjs"), 'import { Base } from "dual-lib";\nexport class Addon extends Base {}\n');
  return dir;
}

test("pack bundles the npm modules of overlay code into vendor, with the host modules left out", async (t) => {
  const dir = vendorPlugin(t, "uses_npm");
  write(
    path.join(dir, "ui", "View.vue"),
    [
      "<template><Widget /></template>",
      '<script setup lang="ts">',
      '// import "commented-out";',
      'import type { Thing } from "esm-lib";',
      'import Widget from "esm-lib";',
      'import { isThing } from "esm-lib/extra";',
      'import * as dual from "dual-lib";',
      'import { Addon } from "dual-lib/addon";',
      'import { ref } from "vue";',
      'import Local from "./Local.vue";',
      "const text = \"import x from 'in-a-string'\";",
      "</script>",
    ].join("\n"),
  );
  write(path.join(dir, "ui", "util.js"), 'const pad = require("cjs-lib");\nexport default pad;\n');
  write(path.join(dir, "js", "game_hook.js"), 'import fs from "node:fs";\n');
  const out = path.join(dir, "dist");
  const r = run(["pack", "--out", out], dir);
  assert.equal(r.code, 0, r.out);
  // The test plugin has no SDK in node_modules, so the entry build warns about its tsconfig. Only that warning is expected.
  assert.doesNotMatch(r.out.replace(/^warning .*tsconfig\.base\.json"\n/gm, ""), /warning/);
  assert.match(r.out, /npm modules for overlays: cjs-lib, dual-lib, dual-lib\/addon, esm-lib, esm-lib\/extra \(\d+ bytes\)/);

  const files = unzipSync(fs.readFileSync(path.join(out, "UsesNpm-0.1.0.fuse")));
  const index = JSON.parse(new TextDecoder().decode(files["uses_npm/vendor/index.json"]));
  assert.match(index.bundle, /^modules-[0-9a-f]{16}\.cjs$/);
  assert.deepEqual(index.modules, ["cjs-lib", "dual-lib", "dual-lib/addon", "esm-lib", "esm-lib/extra"]);

  // The stage runs the bundle this way, with its own copy of each host module.
  const asked = [];
  const module = { exports: {} };
  const source = new TextDecoder().decode(files[`uses_npm/vendor/${index.bundle}`]);
  new Function("require", "module", "exports", source)(
    (id) => (asked.push(id), { __esModule: true, ref: (v) => ({ value: v }) }),
    module,
    module.exports,
  );
  const mods = module.exports;
  assert.deepEqual(asked, ["vue"]);
  assert.equal(mods["esm-lib/extra"].isThing(mods["esm-lib"].default()), true);
  // A CommonJS package is a namespace whose default export is module.exports, as Node gives it to `import`.
  assert.equal(mods["cjs-lib"].__esModule, true);
  assert.equal(mods["cjs-lib"].default("a"), "[a]");
  // The overlay and the addon import the same file of dual-lib, so the bundle has one Base.
  assert.equal(new mods["dual-lib/addon"].Addon() instanceof mods["dual-lib"].Base, true);
});

test("check names the overlay imports that the stage cannot load", (t) => {
  const dir = vendorPlugin(t, "bad_imports");
  const manifestFile = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf-8"));
  fs.writeFileSync(manifestFile, JSON.stringify({ ...manifest, min_host_version: "5.4.0", dependencies: { fuse_ui: ">=2.0.0" } }));
  write(
    path.join(dir, "Overlay.vue"),
    [
      "<script setup>",
      'import pad from "cjs-lib";',
      'import Button from "fuse_ui/ui/eButton.vue";',
      'import Map from "minimap/ui/Map.vue";',
      'import fs from "node:fs";',
      'import path from "path";',
      "</script>",
    ].join("\n"),
  );
  const r = run(["check"], dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Overlay\.vue imports 'minimap\/ui\/Map\.vue', which is not .*add 'minimap' to "dependencies"/);
  assert.match(r.out, /Overlay\.vue imports 'node:fs'\. The stage is a browser page/);
  assert.match(r.out, /Overlay\.vue imports 'path'\. The stage is a browser page/);
  assert.match(r.out, /"min_host_version": "5\.5\.0"/);
  assert.doesNotMatch(r.out, /fuse_ui/);
  assert.doesNotMatch(r.out, /cjs-lib/);
});

test("an overlay file that does not parse is a problem of that file only", (t) => {
  const dir = vendorPlugin(t, "one_broken");
  write(path.join(dir, "Overlay.vue"), '<script setup>\nimport fs from "node:fs";\n</script>\n');
  write(path.join(dir, "Broken.vue"), "<script setup>\nimport {\n</script>\n");
  const r = run(["check"], dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Broken\.vue does not parse, so its imports are not checked: Broken\.vue:\d+:\d+: /);
  assert.match(r.out, /Overlay\.vue imports 'node:fs'\. The stage is a browser page/);
});

test("a declared npm module that is not installed fails the pack with the install step", (t) => {
  const dir = vendorPlugin(t, "not_installed");
  fs.rmSync(path.join(dir, "node_modules", "cjs-lib"), { recursive: true });
  write(path.join(dir, "Overlay.vue"), '<script setup>\nimport pad from "cjs-lib";\n</script>\n');
  const r = run(["pack"], dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /Could not resolve "cjs-lib"/);
  assert.match(r.out, /cjs-lib is in .*package\.json but is not installed\. Run: npm install/);
});
