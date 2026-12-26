import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "fuse-discovery-cache-"));
process.env.FUSE_DATA_DIR = path.join(root, "data");
process.env.FUSE_USER_PLUGINS_DIR = path.join(root, "plugins");
fs.mkdirSync(process.env.FUSE_USER_PLUGINS_DIR, { recursive: true });
const cache = path.join(process.env.FUSE_DATA_DIR, "plugins-cache");

const { discover } = await import("../src/host/discovery.js");

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test("discover removes every cache folder that no archive uses", async () => {
  for (const dir of ["old-1111/old", "gone-2222/gone"]) fs.mkdirSync(path.join(cache, dir), { recursive: true });
  await discover();
  assert.deepEqual(fs.readdirSync(cache), []);
});
