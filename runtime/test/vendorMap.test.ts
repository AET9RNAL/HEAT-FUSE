import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// paths.ts reads these at import time. An empty FUSE_DEV_PLUGINS turns the checkout flow off.
const root = fs.mkdtempSync(path.join(os.tmpdir(), "fuse-vendor-"));
process.env.FUSE_REPO_ROOT = root;
process.env.FUSE_USER_PLUGINS_DIR = path.join(root, "plugins");
process.env.FUSE_DEV_PLUGINS = "";
const { readVendorMap, sameVendorMap } = await import("../src/host/vendorMap.js");
const { isStageCode, isVendorFile } = await import("../src/host/pluginReload.js");
const { OverlayHub } = await import("../src/host/OverlayManager.js");
const { DevSources } = await import("../src/host/devSources.js");
type WsServer = import("../src/server/WsServer.js").WsServer;

function pkg(name: string, files: Record<string, string>): string {
  const dir = path.join(root, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const index = (bundle: string, modules: unknown) => JSON.stringify({ bundle, modules });

test("a vendor index names its bundle and its modules", () => {
  const dir = pkg("valid", { "vendor/index.json": index("modules-ab12.cjs", ["three", "three/addons/x.js"]), "vendor/modules-ab12.cjs": "" });
  assert.deepEqual(readVendorMap(dir), { bundle: "modules-ab12.cjs", modules: ["three", "three/addons/x.js"] });
  assert.equal(readVendorMap(pkg("none", { "ui/a.vue": "" })), null);
});

test("a vendor index that is not valid gives no modules", () => {
  const cases: Record<string, Record<string, string>> = {
    "bad-json": { "vendor/index.json": "{", "vendor/m.cjs": "" },
    "bad-name": { "vendor/index.json": index("../ui/a.cjs", ["x"]), "ui/a.cjs": "" },
    "bad-ext": { "vendor/index.json": index("m.js", ["x"]), "vendor/m.js": "" },
    "bad-modules": { "vendor/index.json": index("m.cjs", ["x", 3]), "vendor/m.cjs": "" },
    "no-bundle": { "vendor/index.json": index("m.cjs", ["x"]) },
  };
  for (const [name, files] of Object.entries(cases)) assert.equal(readVendorMap(pkg(name, files)), null, name);
});

test("vendor maps compare by bundle and module order", () => {
  const a = { bundle: "m.cjs", modules: ["a", "b"] };
  assert.equal(sameVendorMap(a, { bundle: "m.cjs", modules: ["a", "b"] }), true);
  assert.equal(sameVendorMap(a, { bundle: "n.cjs", modules: ["a", "b"] }), false);
  assert.equal(sameVendorMap(a, { bundle: "m.cjs", modules: ["a"] }), false);
  assert.equal(sameVendorMap(null, undefined), true);
  assert.equal(sameVendorMap(a, null), false);
});

test("vendor files are stage code, so a new npm module keeps the plugin process", () => {
  for (const rel of ["vendor/index.json", "vendor/modules-ab12.cjs"]) {
    assert.equal(isVendorFile(rel), true, rel);
    assert.equal(isStageCode(rel), true, rel);
  }
  assert.equal(isStageCode("assets/data.json"), false);
  assert.equal(isVendorFile("ui/vendor/a.vue"), false);
});

test("the hub sends a plugin's vendor map once per change, and hydrates a new stage with it", () => {
  const sent: Record<string, unknown>[] = [];
  const server = { broadcastOverlay: (m: Record<string, unknown>) => sent.push(m) } as unknown as WsServer;
  const hub = new OverlayHub(server, new DevSources());
  const v1 = pkg("hub-v1", { "vendor/index.json": index("m1.cjs", ["three"]), "vendor/m1.cjs": "" });
  const v1Copy = pkg("hub-v1-copy", { "vendor/index.json": index("m1.cjs", ["three"]), "vendor/m1.cjs": "" });
  const v2 = pkg("hub-v2", { "vendor/index.json": index("m2.cjs", ["three", "d3"]), "vendor/m2.cjs": "" });
  const plain = pkg("hub-plain", { "ui/a.vue": "" });

  hub.registerPackage("p", `${v1}/assets`, v1);
  hub.registerPackage("p", `${v1Copy}/assets`, v1Copy);
  hub.registerPackage("q", `${plain}/assets`, plain);
  assert.deepEqual(sent, [{ type: "overlay:vendors", vendors: { p: { bundle: "m1.cjs", modules: ["three"] } } }]);

  hub.registerPackage("p", `${v2}/assets`, v2);
  assert.deepEqual(hub.vendorHydration(), { p: { bundle: "m2.cjs", modules: ["three", "d3"] } });
  hub.registerPackage("p", `${plain}/assets`, plain);
  assert.deepEqual(sent.at(-1), { type: "overlay:vendors", vendors: { p: null } });
  assert.deepEqual(hub.vendorHydration(), {});
  assert.equal(sent.length, 3);
});
