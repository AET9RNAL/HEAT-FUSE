/**
 * Build + pack FUSE Node plugins into `.fuse` archives.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(RUNTIME_DIR, "..");
// The runtime's dev rebuild sets both, so that it packs from its FUSE_DEV_PLUGINS_SRC into the folder that it scans.
const SRC_ROOT = process.env.FUSE_PACK_SRC_DIR ? path.resolve(process.env.FUSE_PACK_SRC_DIR) : path.join(REPO_ROOT, "plugins-src");
const OUT_DIR = process.env.FUSE_PACK_OUT_DIR ? path.resolve(process.env.FUSE_PACK_OUT_DIR) : path.join(REPO_ROOT, "plugins-dist");
const SDK_ENTRY = path.join(RUNTIME_DIR, "src/sdk/index.ts");
const SDK_PACKAGE = path.join(REPO_ROOT, "packages/plugin-sdk");

// Inside the SDK package, so that the built pack code imports esbuild and fflate from the SDK's own node_modules.
const CACHE_DIR = path.join(SDK_PACKAGE, "node_modules", ".cache", "fuse-pack");
// Two checkouts can share one node_modules through a link, so each checkout has its own cache files.
const CACHE_KEY = createHash("sha256").update(SDK_PACKAGE).digest("hex").slice(0, 8);
const CACHE_INDEX = path.join(CACHE_DIR, `index-${CACHE_KEY}.json`);

function stamp(file) {
  try {
    const st = fs.statSync(file);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return "";
  }
}

/** Write through a temp name, because a dev rebuild can pack two plugins at the same time. */
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** Bundle the pack code into the cache. The index keeps a stamp of each source file, to find a stale bundle. */
async function buildPackCode() {
  const { build } = await import(pathToFileURL(createRequire(path.join(SDK_PACKAGE, "package.json")).resolve("esbuild")).href);
  const started = Date.now();
  const result = await build({
    entryPoints: [path.join(SDK_PACKAGE, "src/pack.ts")],
    absWorkingDir: SDK_PACKAGE,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    packages: "external",
    metafile: true,
    write: false,
    logLevel: "silent",
  });
  const text = result.outputFiles[0].text;
  const prefix = `pack-${CACHE_KEY}-`;
  const file = `${prefix}${createHash("sha256").update(text).digest("hex").slice(0, 16)}.mjs`;
  const inputs = Object.fromEntries(Object.keys(result.metafile.inputs).map((f) => [path.resolve(SDK_PACKAGE, f), stamp(path.resolve(SDK_PACKAGE, f))]));
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  writeAtomic(path.join(CACHE_DIR, file), text);
  // A source file saved during the build can be newer than the bundle text, so the next run builds again.
  const changed = Object.keys(inputs).some((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs >= started);
  if (!changed) writeAtomic(CACHE_INDEX, JSON.stringify({ file, inputs }));
  for (const old of fs.readdirSync(CACHE_DIR)) if (old.startsWith(prefix) && old !== file) fs.rmSync(path.join(CACHE_DIR, old), { force: true });
  return file;
}

/**
 * The pack code of `fuse-plugin pack`, so that a plugin in this repository and a plugin in an author's repository
 * get the same archive. The script bundles the TypeScript source when it changes, so a change to the pack code
 * needs no SDK build first.
 */
async function loadPackCode() {
  if (!fs.existsSync(path.join(SDK_PACKAGE, "node_modules"))) {
    throw new Error("the SDK package has no node_modules. Run: npm install --prefix packages/plugin-sdk");
  }
  let file = null;
  try {
    const index = JSON.parse(fs.readFileSync(CACHE_INDEX, "utf-8"));
    const fresh = Object.entries(index.inputs).every(([f, s]) => stamp(f) === s);
    if (fresh && fs.existsSync(path.join(CACHE_DIR, index.file))) file = index.file;
  } catch {
    // No index yet, or a broken one: build the pack code again.
  }
  file ??= await buildPackCode();
  return import(pathToFileURL(path.join(CACHE_DIR, file)).href);
}

let packCode;
try {
  packCode = await loadPackCode();
} catch (e) {
  console.error(`FAILED: the SDK pack code does not load: ${e.message ?? e}`);
  process.exit(1);
}
const { packPlugin, formatError, installHint } = packCode;

async function packOne(id) {
  const srcDir = path.join(SRC_ROOT, id);
  const r = await packPlugin(srcDir, { outDir: OUT_DIR, sdkEntry: SDK_ENTRY, release: process.env.RELEASE === "true" });
  for (const w of r.warnings) console.warn(`warning ${id}: ${w}`);
  // The runtime's dev rebuild reads the archive path from this line (PACKED_LINE in runtime/src/host/devWatch.ts).
  console.log(`packed ${id} →${path.relative(REPO_ROOT, r.outPath)} (${r.files} files, ${r.bytes} bytes)`);
  if (r.vendor.modules.length) console.log(`  npm modules for overlays: ${r.vendor.modules.join(", ")} (${r.vendor.bytes} bytes)`);
  for (const old of r.replaced) console.log(`  removed ${old}, another archive of ${r.pluginId}`);
}

const args = process.argv.slice(2);
const ids = args.length
  ? args
  : fs
      .readdirSync(SRC_ROOT)
      // `_` marks a directory that isn't a plugin; node_modules holds the
      // libraries plugins import, installed from plugins-src/package.json.
      .filter(
        (n) => !n.startsWith("_") && n !== "node_modules" && fs.statSync(path.join(SRC_ROOT, n)).isDirectory(),
      );

for (const id of ids) {
  try {
    await packOne(id);
  } catch (e) {
    // The runtime's dev rebuild shows the text after `FAILED <id>: ` (FAILED_LINE in runtime/src/host/devWatch.ts).
    console.error(`FAILED ${id}: ${formatError(e)}${installHint(e, path.join(SRC_ROOT, id))}`);
    process.exitCode = 1;
  }
}
