/**
 * Build + pack FUSE Node plugins into `.fuse` archives.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { zipSync } from "fflate";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_DIR = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(RUNTIME_DIR, "..");
// The runtime's dev rebuild sets both, so that it packs from its FUSE_DEV_PLUGINS_SRC into the folder that it scans.
const SRC_ROOT = process.env.FUSE_PACK_SRC_DIR ? path.resolve(process.env.FUSE_PACK_SRC_DIR) : path.join(REPO_ROOT, "plugins-src");
const OUT_DIR = process.env.FUSE_PACK_OUT_DIR ? path.resolve(process.env.FUSE_PACK_OUT_DIR) : path.join(REPO_ROOT, "plugins-dist");
const SDK_ENTRY = path.join(RUNTIME_DIR, "src/sdk/index.ts");

async function packOne(id) {
  const srcDir = path.join(SRC_ROOT, id);
  const manifest = JSON.parse(fs.readFileSync(path.join(srcDir, "manifest.json"), "utf-8"));
  const pluginId = manifest.plugin_id ?? id;
  if (manifest.override) checkPresets(id, manifest.override);
  // A plugin with only an override part has no code to bundle.
  const overrideOnly = !manifest.entry && !!manifest.override;
  const files = {};
  if (!overrideOnly) {
    const [moduleName] = String(manifest.entry).split(":");
    if (!moduleName) throw new Error(`${id}: manifest 'entry' must be 'module:Class'`);

    // Resolve the entry source file.
    let entrySrc = "";
    for (const ext of [".ts", ".tsx", ".js", ".mjs"]) {
      const c = path.join(srcDir, moduleName + ext);
      if (fs.existsSync(c)) {
        entrySrc = c;
        break;
      }
    }
    if (!entrySrc) throw new Error(`${id}: entry module '${moduleName}' not found in ${srcDir}`);

    // Bundle to an in-memory string.
    const result = await build({
      entryPoints: [entrySrc],
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node20",
      write: false,
      // Plugins run from an extracted cache dir, so an external .map never resolves;
      // inline is the only form a debugger can follow back to plugins-src.
      sourcemap: process.env.RELEASE === "true" ? false : "inline",
      sourcesContent: true,
      alias: { "@fuse/plugin-sdk": SDK_ENTRY },
      // Native/optional deps a plugin might use stay external (resolved at runtime).
      external: ["uiohook-napi", "chrome-remote-interface"],
      logLevel: "warning",
    });
    files[`${pluginId}/${moduleName}.js`] = new TextEncoder().encode(result.outputFiles[0].text);
  }

  // Stage the archive contents under `<pluginId>/`.
  files[`${pluginId}/manifest.json`] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  // `ui` carries raw UI-library sources (.vue/.js/.css/.riv) served to overlays; `components` holds an overlay's own child components.
  // `overrides` holds the preset folders of an override part: packs, apply.json, previews.
  const PACKED = ["js", "assets", "ui", "components", "overrides"];
  for (const sub of PACKED) {
    const dir = path.join(srcDir, sub);
    if (fs.existsSync(dir)) addDir(dir, `${pluginId}/${sub}`, files);
  }
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !PACKED.includes(entry.name) && !NOT_PACKED.has(entry.name)) {
      addDir(path.join(srcDir, entry.name), `${pluginId}/${entry.name}`, files, OVERLAY_FILE);
    }
  }

  // Copy root-level .vue files (Vue overlay components live in the plugin root).
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".vue")) {
      files[`${pluginId}/${entry.name}`] = fs.readFileSync(path.join(srcDir, entry.name));
    }
  }

  const zipped = zipSync(files, { level: 6 });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outName = `${String(manifest.name ?? pluginId).replace(/\s+/g, "")}-${manifest.version ?? "0.0"}.fuse`;
  const outPath = path.join(OUT_DIR, outName);
  fs.writeFileSync(outPath, zipped);
  // The runtime's dev rebuild reads the archive path from this line (PACKED_LINE in runtime/src/host/devWatch.ts).
  console.log(`packed ${id} →${path.relative(REPO_ROOT, outPath)} (${Object.keys(files).length} files, ${zipped.length} bytes)`);
}

const PRESET_KINDS = ["hangar", "world", "prefab"];
const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;

/** Each preset names its kind, and its group from override.groups when it has one. At most one default per group. */
function checkPresets(id, override) {
  const presets = Array.isArray(override.presets) ? override.presets : [];
  if (override.groups !== undefined && !Array.isArray(override.groups)) throw new Error(`${id}: "override.groups" must be a list`);
  const groups = new Set();
  for (const g of override.groups ?? []) {
    if (typeof g?.id !== "string" || !GROUP_ID_RE.test(g.id)) throw new Error(`${id}: override group id '${g?.id}' must match ${GROUP_ID_RE}`);
    if (groups.has(g.id)) throw new Error(`${id}: override group '${g.id}' is listed twice`);
    if (typeof g.name !== "string" || !g.name.trim()) throw new Error(`${id}: override group '${g.id}' needs a "name"`);
    groups.add(g.id);
  }
  const defaults = new Set();
  for (const p of presets) {
    if (!PRESET_KINDS.includes(p?.kind)) throw new Error(`${id}: override preset '${p?.id}' needs "kind": ${PRESET_KINDS.join(" | ")}`);
    if (p.default !== undefined && typeof p.default !== "boolean") throw new Error(`${id}: override preset '${p.id}' "default" must be true or false`);
    if (p.group !== undefined && !groups.has(p.group)) throw new Error(`${id}: override preset '${p.id}' names the group '${p.group}', which override.groups does not list`);
    const group = p.group ?? "";
    if (p.default === true && defaults.has(group)) throw new Error(`${id}: more than one override preset of group '${group}' has "default": true`);
    if (p.default === true) defaults.add(group);
  }
  if ("default" in override) throw new Error(`${id}: "override.default" moved: put "default": true on the preset`);
}

/** Libraries plugins may import, declared in plugins-src/package.json. */
function sharedDeps() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(SRC_ROOT, "package.json"), "utf-8"));
    return Object.keys(pkg.dependencies ?? {});
  } catch {
    return [];
  }
}

/**
 * A forgotten `npm install` in plugins-src shows up as an unresolvable import,
 * which says nothing about the cause. Name it.
 */
function installHint(err) {
  const text = (err?.errors ?? []).map((e) => e.text).join(" ");
  const missing = sharedDeps().filter((dep) => text.includes(`"${dep}"`));
  if (!missing.length) return "";
  const installed = fs.existsSync(path.join(SRC_ROOT, "node_modules"));
  return installed
    ? `\n  ${missing.join(", ")} is declared in plugins-src/package.json but did not resolve.` +
        `\n  Try: npm install --prefix plugins-src`
    : `\n  ${missing.join(", ")} comes from plugins-src/package.json, which has not been installed.` +
        `\n  Run: npm install --prefix plugins-src`;
}

/** Files an overlay loads at run time. Code in other forms is bundled into the entry module. */
const OVERLAY_FILE = /\.(vue|mjs|css|riv)$/;
/** Plugin folders that never ship. */
const NOT_PACKED = new Set(["node_modules", "tools", "test", "tests"]);

function addDir(dir, prefix, files, only = null) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) addDir(abs, rel, files, only);
    else if (!only || only.test(entry.name)) files[rel] = fs.readFileSync(abs);
  }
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
    console.error(`FAILED ${id}: ${e.message ?? e}${installHint(e)}`);
    process.exitCode = 1;
  }
}
