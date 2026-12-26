import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fuse-dev-rebuild-"));
const src = path.join(root, "src");
const plugins = path.join(root, "plugins");
fs.mkdirSync(src, { recursive: true });
process.env.FUSE_DATA_DIR = path.join(root, "data");
process.env.FUSE_USER_PLUGINS_DIR = plugins;
process.env.FUSE_DEV_PLUGINS_SRC = src;
process.env.FUSE_DEV_PLUGINS = "*";

const { classifyChange, packPlugin } = await import("../src/host/devWatch.js");
const { DevSources } = await import("../src/host/devSources.js");

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

/** A plugin folder whose name differs from its plugin_id, as pack-plugins.mjs allows. */
function plugin(folder: string, code: string): string {
  const dir = path.join(src, folder);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = { plugin_id: `${folder}_id`, name: "Packed One", version: "1.2.3", entry: "plugin:P" };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, "plugin.ts"), code);
  return dir;
}

test("plugin code, the manifest and the locales need a repack", () => {
  for (const rel of ["plugin.ts", "lib/parse.ts", "Overlay.tsx", "manifest.json", "locales/en.json", "build.cjs"]) {
    assert.equal(classifyChange(rel), "code", rel);
  }
});

test("the raw js and overrides folders need a repack", () => {
  for (const rel of ["js/inject.js", "js\\inject.js", "overrides/night/apply.json", "overrides/night/preview.png"]) {
    assert.equal(classifyChange(rel), "code", rel);
  }
});

test("a js file that only the entry bundle carries needs a repack", () => {
  for (const rel of ["plugin.js", "plugin.mjs", "lib/util.js", "lib\\util.js"]) {
    assert.equal(classifyChange(rel), "code", rel);
  }
});

test("overlay files reload the overlay only", () => {
  const files = [
    "Overlay.vue",
    "components/Bar.vue",
    "ui/gl-host.mjs",
    "ui/fx.js",
    "components/anim.js",
    "assets/worker.js",
    "cam/renderer.mjs",
    "style.css",
    "assets/icon.svg",
    "assets/bg.png",
    "hud.riv",
  ];
  for (const rel of files) {
    assert.equal(classifyChange(rel), "overlay", rel);
  }
});

test("files that do not ship change nothing", () => {
  const files = ["node_modules/x/index.ts", "tools/gen.ts", "test/a.test.ts", "tests\\b.ts", "README.md", "notes.txt", ".env", ".git/config.json", "ui/.cache/a.vue"];
  for (const rel of files) {
    assert.equal(classifyChange(rel), null, rel);
  }
});

test("packPlugin packs a plugin folder into the plugins folder and gives the archive path", async () => {
  const dir = plugin("packed_one", "export class P {}\n");
  const packed = await packPlugin(dir);
  assert.equal(packed.file, path.join(plugins, "PackedOne-1.2.3.fuse"), packed.output);
  assert.ok(fs.existsSync(packed.file));
});

test("packPlugin gives no archive when the build fails, and the output holds the error", async () => {
  const dir = plugin("broken_one", "export class P {\n");
  const packed = await packPlugin(dir);
  assert.equal(packed.file, null);
  assert.match(packed.output, /ERROR/);
});

test("a plugin in the checkout folder can be packed until the App's folder maps the same plugin", () => {
  const dir = plugin("mapped_one", "export class P {}\n");
  const sources = new DevSources();
  assert.equal(sources.checkoutDir("mapped_one_id"), dir);
  sources.configure(true, dir);
  assert.equal(sources.dirFor("mapped_one_id"), dir);
  assert.equal(sources.checkoutDir("mapped_one_id"), null);
});
