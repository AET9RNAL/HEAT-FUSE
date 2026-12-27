import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { resolveInside } from "../src/host/pluginFiles.js";

const base = path.resolve("plugins-cache", "demo");

test("a path inside the base resolves to a file under it", () => {
  assert.equal(resolveInside(base, "assets/bar.riv"), path.join(base, "assets", "bar.riv"));
  assert.equal(resolveInside(base, "./a/../b.txt"), path.join(base, "b.txt"));
});

test("a path that climbs out of the base is refused", () => {
  assert.equal(resolveInside(base, "../other/secret.json"), null);
  assert.equal(resolveInside(base, "assets/../../escape"), null);
});

test("an absolute path is refused", () => {
  assert.equal(resolveInside(base, path.resolve("/etc/passwd")), null);
});

test("the base itself is refused", () => {
  assert.equal(resolveInside(base, "."), null);
  assert.equal(resolveInside(base, ""), null);
});

// A prefix test on the text alone would let "demo-evil" pass as a child of "demo".
test("a sibling folder whose name starts with the base name is refused", () => {
  assert.equal(resolveInside(base, "../demo-evil/x"), null);
});
