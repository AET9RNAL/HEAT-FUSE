import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";

// paths.ts reads these at import time, so set them before the first import of discovery.ts.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "fuse-discovery-"));
const pluginsDir = path.join(root, "plugins");
fs.mkdirSync(pluginsDir);
process.env.FUSE_REPO_ROOT = root;
process.env.FUSE_USER_PLUGINS_DIR = pluginsDir;
const { discover } = await import("../src/host/discovery.js");
const { unsafeEntryName } = await import("../src/host/archivePaths.js");

const manifest = strToU8(JSON.stringify({ plugin_id: "p", version: "1.0.0", entry: "plugin:P" }));
const plugin = strToU8("export class P {}");

function writeArchive(name: string, files: Record<string, Uint8Array>): void {
  fs.writeFileSync(path.join(pluginsDir, name), zipSync(files));
}

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => path.join(dir, f));
}

test("a valid archive loads", async () => {
  fs.rmSync(pluginsDir, { recursive: true, force: true });
  fs.mkdirSync(pluginsDir);
  writeArchive("p.fuse", { "p/manifest.json": manifest, "p/plugin.js": plugin, "p/ui/a.min.js": plugin });
  const errors: string[] = [];
  const found = await discover((_file, reason) => errors.push(reason));
  assert.deepEqual(errors, []);
  assert.equal(found.length, 1);
  assert.equal(found[0]!.pluginId, "p");
});

for (const evil of ["..\\..\\escaped.txt", "p/..\\..\\..\\escaped.txt", "p/.. /.. /escaped.txt", "p/plugin.js:stream"]) {
  test(`an archive with the entry ${JSON.stringify(evil)} is refused and writes nothing`, async () => {
    fs.rmSync(pluginsDir, { recursive: true, force: true });
    fs.mkdirSync(pluginsDir);
    const before = new Set(filesUnder(root));
    writeArchive("evil.fuse", { "p/manifest.json": manifest, "p/plugin.js": plugin, [evil]: strToU8("x") });
    const errors: string[] = [];
    const found = await discover((_file, reason) => errors.push(reason));
    assert.equal(found.length, 0);
    assert.equal(errors.length, 1);
    const written = filesUnder(root).filter((f) => !before.has(f) && !f.startsWith(pluginsDir));
    assert.deepEqual(written.filter((f) => f.endsWith("escaped.txt")), []);
  });
}

test("unsafeEntryName", () => {
  for (const ok of ["p/manifest.json", "p/", "p/ui/a.min.js", "p/.hidden", "p/a b.png"]) {
    assert.equal(unsafeEntryName(ok), false, ok);
  }
  for (const bad of ["/abs", "\\abs", "C:/x", "p/../x", "p\\..\\x", "p/.. /x", "p/.../x", "p//x", "p/a:b", "p/a\u0000"]) {
    assert.equal(unsafeEntryName(bad), true, bad);
  }
});
