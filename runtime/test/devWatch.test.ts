import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyChange } from "../src/host/devWatch.js";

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
  for (const rel of ["node_modules/x/index.ts", "tools/gen.ts", "test/a.test.ts", "tests\\b.ts", "README.md", "notes.txt"]) {
    assert.equal(classifyChange(rel), null, rel);
  }
});
