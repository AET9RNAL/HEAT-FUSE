import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
// Read from the source text, because an import of FuseHost.ts loads the native input modules.
const hostVersion = /export const HOST_VERSION = "([^"]+)"/.exec(read("../src/host/FuseHost.ts"))?.[1];

test("the SDK changelog has a section for HOST_VERSION", () => {
  assert.ok(hostVersion, "HOST_VERSION not found in FuseHost.ts");
  const headings = [...read("../src/sdk/CHANGELOG.md").matchAll(/^## (\S+)$/gm)].map((m) => m[1]);
  assert.ok(headings.includes(hostVersion), `add a "## ${hostVersion}" section to src/sdk/CHANGELOG.md`);
});

test("the runtime package version is HOST_VERSION, so the API reference shows the right version", () => {
  assert.equal(JSON.parse(read("../package.json")).version, hostVersion);
});

test("the SDK npm package version is HOST_VERSION, so min_host_version can name the SDK version", () => {
  assert.equal(JSON.parse(read("../../packages/plugin-sdk/package.json")).version, hostVersion);
});
