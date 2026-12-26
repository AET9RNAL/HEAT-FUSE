import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { manifestWarnings } from "../src/host/manifestCheck.js";

const valid = {
  $schema: "../schema/manifest.schema.json",
  plugin_id: "my_plugin",
  name: "My Plugin",
  version: "1.0.0",
  author: "Someone",
  description: "What it does.",
  entry: "plugin:MyPlugin",
  runtime: "node",
  min_host_version: "5.0.0",
  dependencies: { accessors: ">=5.0.0" },
  optional_dependencies: ["fuse_ui"],
  permissions: { network: { reason: "Loads your match history." }, storage: {} },
  hotkeys: { toggle: "ctrl+t" },
  default_config: { opacity: 200 },
  frames: ["https://site.net"],
  apps: [{ id: "main_app", view: "App.vue" }],
};

test("a documented manifest gives no warnings", () => {
  assert.deepEqual(manifestWarnings(valid), []);
});

test("a dependency list is as valid as a range map", () => {
  assert.deepEqual(manifestWarnings({ ...valid, dependencies: ["accessors"] }), []);
});

test("a misspelt field names the field it is close to", () => {
  const [warning] = manifestWarnings({ ...valid, permisions: {} });
  assert.match(warning!, /'permisions'.*'permissions'/);
});

test("a misspelt field is found in any letter case", () => {
  const [warning] = manifestWarnings({ ...valid, Min_Host_Versoin: "5.0.0" });
  assert.match(warning!, /'min_host_version'/);
});

test("a key far from every field is the author's own and gives no warning", () => {
  assert.deepEqual(manifestWarnings({ ...valid, repository: "https://example.com", icon: "a.png" }), []);
});

test("a short key must be one edit from a field to warn", () => {
  assert.equal(manifestWarnings({ ...valid, tag: ["x"] }).length, 1);
  assert.deepEqual(manifestWarnings({ ...valid, url: "x" }), []);
});

test("a wrong type warns with the type that the field takes", () => {
  const warnings = manifestWarnings({ ...valid, version: 2, tags: "hud", core: "yes", hotkeys: { toggle: 5 } });
  assert.deepEqual(warnings.sort(), [
    "manifest 'core' must be true or false",
    "manifest 'hotkeys' must be action name -> key combo",
    "manifest 'tags' must be a list of strings",
    "manifest 'version' must be a string",
  ]);
});

test("a permission reason must be text", () => {
  assert.equal(manifestWarnings({ ...valid, permissions: { network: { reason: 1 } } }).length, 1);
  assert.equal(manifestWarnings({ ...valid, permissions: { network: "because" } }).length, 1);
});

test("a manifest with no version warns, because dependency ranges compare it", () => {
  const { version: _version, ...rest } = valid;
  assert.equal(manifestWarnings(rest).length, 1);
});

test("null values give no type warning", () => {
  assert.deepEqual(manifestWarnings({ ...valid, homepage: null }), []);
});

// The schema and the check describe the same fields, so a field added to one must go to the other.
test("the JSON Schema lists every field that the check knows", () => {
  const schema = JSON.parse(fs.readFileSync(new URL("../schema/manifest.schema.json", import.meta.url), "utf8")) as {
    properties: Record<string, unknown>;
  };
  const legacy = ["id", "sdkVersion", "config_schema"];
  const probe = (key: string) => manifestWarnings({ version: "1", [key]: Symbol("wrong type") });
  for (const key of [...Object.keys(schema.properties), ...legacy]) {
    assert.match(probe(key)[0] ?? "", new RegExp(`'${key.replace("$", "\\$")}' must be`), `check field '${key}'`);
  }
});
