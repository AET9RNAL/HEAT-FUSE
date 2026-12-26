import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveLoadOrder, versionSatisfies } from "../src/host/resolver.js";
import type { DiscoveredPlugin, Manifest } from "../src/host/types.js";

function plugin(pluginId: string, manifest: Manifest = {}, version = "1.0.0", isCore = false): DiscoveredPlugin {
  return {
    pluginId,
    name: pluginId,
    version,
    description: "",
    author: "",
    homepage: "",
    tags: [],
    isCore,
    archivePath: "",
    packageRoot: "",
    checksum: "",
    entryPath: "",
    entryClass: "",
    hasRuntime: true,
    requiresCalibration: false,
    calibrationStages: 1,
    lifecycle: "always",
    apps: [],
    manifest,
  };
}

function order(specs: DiscoveredPlugin[]): { ids: string[]; skipped: Record<string, string> } {
  const skipped: Record<string, string> = {};
  const ids = resolveLoadOrder(specs, (spec, reason) => (skipped[spec.pluginId] = reason)).map((s) => s.pluginId);
  return { ids, skipped };
}

test("versionSatisfies: each operator", () => {
  assert.equal(versionSatisfies("5.1.0", ">=5.0.0"), true);
  assert.equal(versionSatisfies("4.9.9", ">=5.0.0"), false);
  assert.equal(versionSatisfies("5.0.0", "<=5.0.0"), true);
  assert.equal(versionSatisfies("5.0.1", "<=5.0.0"), false);
  assert.equal(versionSatisfies("2.0", "==2.0.0"), true);
  assert.equal(versionSatisfies("2.0.1", "==2.0.0"), false);
  assert.equal(versionSatisfies("2.0.1", ">2.0.0"), true);
  assert.equal(versionSatisfies("2.0.0", ">2.0.0"), false);
  assert.equal(versionSatisfies("1.9.9", "<2.0.0"), true);
  assert.equal(versionSatisfies("2.0.0", "<2.0.0"), false);
});

test("versionSatisfies: any version for * or an empty range", () => {
  assert.equal(versionSatisfies("0.0.1", "*"), true);
  assert.equal(versionSatisfies("0.0.1", ""), true);
});

test("versionSatisfies: numbers compare as numbers, not as text", () => {
  assert.equal(versionSatisfies("5.10.0", ">=5.9.0"), true);
  assert.equal(versionSatisfies("10.0.0", ">2.0.0"), true);
});

test("versionSatisfies: a space after the operator is allowed", () => {
  assert.equal(versionSatisfies("5.1.0", ">= 5.0.0"), true);
});

test("versionSatisfies: a range with no operator must match the text exactly", () => {
  assert.equal(versionSatisfies("1.0.0", "1.0.0"), true);
  assert.equal(versionSatisfies("1.0", "1.0.0"), false);
});

test("a provider loads before its consumer, in any discovery order", () => {
  const { ids } = order([plugin("hud", { dependencies: ["accessors"] }), plugin("accessors")]);
  assert.deepEqual(ids, ["accessors", "hud"]);
});

test("a dependency chain loads from the bottom up", () => {
  const { ids } = order([
    plugin("c", { dependencies: { b: ">=1.0" } }),
    plugin("b", { dependencies: ["a"] }),
    plugin("a"),
  ]);
  assert.deepEqual(ids, ["a", "b", "c"]);
});

test("core plugins load before user plugins", () => {
  const { ids } = order([plugin("user"), plugin("core", {}, "1.0.0", true)]);
  assert.deepEqual(ids, ["core", "user"]);
});

test("a user plugin can depend on a core plugin", () => {
  const { ids, skipped } = order([plugin("user", { dependencies: ["core"] }), plugin("core", {}, "1.0.0", true)]);
  assert.deepEqual(ids, ["core", "user"]);
  assert.deepEqual(skipped, {});
});

test("a missing required dependency skips the consumer with a reason", () => {
  const { ids, skipped } = order([plugin("hud", { dependencies: ["accessors"] }), plugin("other")]);
  assert.deepEqual(ids, ["other"]);
  assert.match(skipped.hud!, /accessors/);
});

test("a dependency at the wrong version skips the consumer with a reason", () => {
  const { ids, skipped } = order([plugin("hud", { dependencies: { accessors: ">=5.0.0" } }), plugin("accessors", {}, "4.2.0")]);
  assert.deepEqual(ids, ["accessors"]);
  assert.match(skipped.hud!, />=5\.0\.0.*4\.2\.0/);
});

test("a missing optional dependency does not block loading", () => {
  const { ids, skipped } = order([plugin("hud", { optional_dependencies: ["minimap"] })]);
  assert.deepEqual(ids, ["hud"]);
  assert.deepEqual(skipped, {});
});

test("an optional dependency that is present loads first", () => {
  const { ids } = order([plugin("hud", { optional_dependencies: ["minimap"] }), plugin("minimap")]);
  assert.deepEqual(ids, ["minimap", "hud"]);
});

test("plugins in a dependency cycle are skipped, the others load", () => {
  const { ids, skipped } = order([
    plugin("a", { dependencies: ["b"] }),
    plugin("b", { dependencies: ["a"] }),
    plugin("free"),
  ]);
  assert.deepEqual(ids, ["free"]);
  assert.deepEqual(Object.keys(skipped).sort(), ["a", "b"]);
});

test("a consumer of a plugin that is skipped for its own missing dependency is skipped too", () => {
  const { ids, skipped } = order([plugin("hud", { dependencies: ["accessors"] }), plugin("accessors", { dependencies: ["absent"] })]);
  assert.deepEqual(ids, []);
  assert.match(skipped.accessors!, /absent/);
  assert.match(skipped.hud!, /accessors/);
});

test("a skip goes down a whole chain of consumers", () => {
  const { ids, skipped } = order([
    plugin("c", { dependencies: ["b"] }),
    plugin("b", { dependencies: ["a"] }),
    plugin("a", { dependencies: { base: ">=2.0" } }),
    plugin("base", {}, "1.0.0"),
  ]);
  assert.deepEqual(ids, ["base"]);
  assert.deepEqual(Object.keys(skipped).sort(), ["a", "b", "c"]);
});

test("a user plugin that requires a skipped core plugin is skipped", () => {
  const { ids, skipped } = order([
    plugin("user", { dependencies: ["core"] }),
    plugin("core", { dependencies: ["absent"] }, "1.0.0", true),
  ]);
  assert.deepEqual(ids, []);
  assert.match(skipped.user!, /core/);
});

test("each skipped plugin is reported once", () => {
  const reports: string[] = [];
  resolveLoadOrder(
    [plugin("c", { dependencies: ["b"] }), plugin("b", { dependencies: ["a"] }), plugin("a", { dependencies: ["absent"] })],
    (spec) => reports.push(spec.pluginId),
  );
  assert.deepEqual(reports.sort(), ["a", "b", "c"]);
});
