import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { strFromU8, zipSync } from "fflate";
import { isStageSource, packageName, vendorModules, type StageSource } from "./vendor.js";

// runtime/scripts/pack-plugins.mjs runs this code for the plugins of the FUSE repository too.

/** Folders that ship whole. */
const PACKED = ["js", "assets", "ui", "components", "overrides"];
/** Files an overlay loads at run time. Code in other forms is bundled into the entry module. */
const OVERLAY_FILE = /\.(vue|mjs|css|riv)$/;
/** License texts at the plugin root ship with the archive, because MIT, Apache-2.0 and a LicenseRef- license need their text in each copy. */
const LICENSE_FILE = /^(LICEN[CS]E|COPYING|NOTICE)(-[\w-]+)?(\.(md|txt))?$/i;
/** Plugin folders that never ship. */
export const NOT_PACKED: ReadonlySet<string> = new Set(["node_modules", "tools", "test", "tests"]);
/** Native and optional modules that a plugin loads at run time, not from its bundle. */
const EXTERNAL = ["uiohook-napi", "chrome-remote-interface"];

const PRESET_KINDS = ["hangar", "world", "prefab"];
const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,48}$/;

export interface Manifest {
  plugin_id?: string;
  name?: string;
  version?: string;
  entry?: string;
  override?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface PackOptions {
  /** The folder for the archive. */
  outDir: string;
  /** The file that `@fuse/plugin-sdk` resolves to in the bundle. */
  sdkEntry: string;
  /** Leave out the inline source map. */
  release?: boolean;
}

export interface PackResult {
  pluginId: string;
  outPath: string;
  files: number;
  bytes: number;
  /** Archives of the same plugin that the new archive replaced. */
  replaced: string[];
  /** The npm modules that the overlay code imports, bundled into `vendor/`. */
  vendor: { modules: string[]; bytes: number };
  /** esbuild warnings as `file:line:column: text`, and overlay imports that the stage cannot load. */
  warnings: string[];
}

interface EsbuildMessage {
  text: string;
  location?: { file: string; line: number; column: number } | null;
}

const formatMessage = (m: EsbuildMessage): string => (m.location ? `${m.location.file}:${m.location.line}:${m.location.column}: ${m.text}` : m.text);

export function readManifest(srcDir: string): Manifest {
  const file = path.join(srcDir, "manifest.json");
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch {
    throw new Error(`no manifest.json in ${srcDir}`);
  }
  try {
    return JSON.parse(text) as Manifest;
  } catch (e) {
    throw new Error(`manifest.json is not valid JSON: ${(e as Error).message}`);
  }
}

/** Each preset names its kind, and its group from override.groups when it has one. At most one default per group. */
export function checkPresets(override: Record<string, unknown>): void {
  const presets = Array.isArray(override.presets) ? (override.presets as Record<string, unknown>[]) : [];
  if (override.groups !== undefined && !Array.isArray(override.groups)) throw new Error(`"override.groups" must be a list`);
  const groups = new Set<string>();
  for (const g of (override.groups as Record<string, unknown>[] | undefined) ?? []) {
    if (typeof g?.id !== "string" || !GROUP_ID_RE.test(g.id)) throw new Error(`override group id '${g?.id}' must match ${GROUP_ID_RE}`);
    if (groups.has(g.id)) throw new Error(`override group '${g.id}' is listed twice`);
    if (typeof g.name !== "string" || !g.name.trim()) throw new Error(`override group '${g.id}' needs a "name"`);
    groups.add(g.id);
  }
  const defaults = new Set<string>();
  for (const p of presets) {
    if (!PRESET_KINDS.includes(p?.kind as string)) throw new Error(`override preset '${p?.id}' needs "kind": ${PRESET_KINDS.join(" | ")}`);
    if (p.default !== undefined && typeof p.default !== "boolean") throw new Error(`override preset '${p.id}' "default" must be true or false`);
    if (p.group !== undefined && !groups.has(p.group as string)) {
      throw new Error(`override preset '${p.id}' names the group '${p.group}', which override.groups does not list`);
    }
    const group = (p.group as string | undefined) ?? "";
    if (p.default === true && defaults.has(group)) throw new Error(`more than one override preset of group '${group}' has "default": true`);
    if (p.default === true) defaults.add(group);
  }
  if ("default" in override) throw new Error(`"override.default" moved: put "default": true on the preset`);
}

/** The source file of the manifest `entry` module, or null for a plugin with only an override part. */
export function entrySource(srcDir: string, manifest: Manifest): { file: string; moduleName: string } | null {
  if (!manifest.entry && manifest.override) return null;
  const [moduleName] = String(manifest.entry ?? "").split(":");
  if (!moduleName) throw new Error(`manifest 'entry' must be 'module:Class'`);
  for (const ext of [".ts", ".tsx", ".js", ".mjs"]) {
    const file = path.join(srcDir, moduleName + ext);
    if (fs.existsSync(file)) return { file, moduleName };
  }
  throw new Error(`entry module '${moduleName}' not found in ${srcDir}`);
}

export function archiveName(manifest: Manifest, pluginId: string): string {
  return `${String(manifest.name ?? pluginId).replace(/\s+/g, "")}-${manifest.version ?? "0.0"}.fuse`;
}

function addDir(dir: string, prefix: string, files: Record<string, Uint8Array>, only: RegExp | null = null): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) addDir(abs, rel, files, only);
    else if (!only || only.test(entry.name)) files[rel] = fs.readFileSync(abs);
  }
}

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIZE = 22;
/** The end record holds a comment of up to 65,535 bytes. */
const MAX_TAIL = EOCD_SIZE + 0xffff;

/**
 * The top-level folder of an archive, read from the zip central directory only. A plugins folder can hold archives
 * of hundreds of megabytes, and each pack reads every archive in it. Null for a file that is not a zip with one
 * top-level folder, or that uses zip64, so that the pack keeps that file.
 */
function archivePluginId(file: string): string | null {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return null;
  }
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, MAX_TAIL);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    // The comment can hold the signature bytes too, so the record must end where its comment ends.
    let eocd = -1;
    for (let i = tailLen - EOCD_SIZE; i >= 0; i--) {
      if (tail.readUInt32LE(i) === EOCD_SIG && i + EOCD_SIZE + tail.readUInt16LE(i + 20) === tailLen) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return null;
    const count = tail.readUInt16LE(eocd + 10);
    const dirSize = tail.readUInt32LE(eocd + 12);
    const dirOffset = tail.readUInt32LE(eocd + 16);
    if (dirOffset + dirSize > size - tailLen + eocd) return null;
    const dir = Buffer.alloc(dirSize);
    fs.readSync(fd, dir, 0, dirSize, dirOffset);
    const roots = new Set<string>();
    for (let p = 0, n = 0; n < count; n++) {
      if (p + 46 > dirSize || dir.readUInt32LE(p) !== CENTRAL_SIG) return null;
      const nameLen = dir.readUInt16LE(p + 28);
      // Flag bit 11 marks a UTF-8 name, as fflate reads it.
      const name = dir.toString(dir.readUInt16LE(p + 8) & 0x800 ? "utf8" : "latin1", p + 46, p + 46 + nameLen);
      roots.add(name.split("/")[0]!);
      p += 46 + nameLen + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    return roots.size === 1 ? [...roots][0]! : null;
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * FUSE can read the plugins folder while a build writes to it: developer mode loads each new archive. A rename
 * puts the whole file in place at once. The temp name starts with a dot and has no `.fuse` end, so no reader
 * takes it for an archive.
 */
async function writeAtomic(file: string, data: Uint8Array): Promise<void> {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, data);
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      // On Windows, a scanner or a reader can hold the old archive for a moment.
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
}

export async function packPlugin(srcDir: string, opts: PackOptions): Promise<PackResult> {
  const manifest = readManifest(srcDir);
  const pluginId = manifest.plugin_id ?? path.basename(srcDir);
  if (manifest.override) checkPresets(manifest.override);
  const files: Record<string, Uint8Array> = {};
  const warnings: string[] = [];

  const entry = entrySource(srcDir, manifest);
  if (entry) {
    const result = await build({
      entryPoints: [entry.file],
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node20",
      write: false,
      // Plugins run from an extracted cache folder, so an external .map never resolves.
      sourcemap: opts.release ? false : "inline",
      sourcesContent: true,
      alias: { "@fuse/plugin-sdk": opts.sdkEntry },
      external: EXTERNAL,
      logLevel: "silent",
    });
    files[`${pluginId}/${entry.moduleName}.js`] = new TextEncoder().encode(result.outputFiles[0]!.text);
    warnings.push(...result.warnings.map(formatMessage));
  }

  files[`${pluginId}/manifest.json`] = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
  const outDir = path.resolve(opts.outDir);
  const packed = collectFiles(srcDir, pluginId, outDir);
  Object.assign(files, packed);

  // Not `files`: the entry bundle runs in the plugin process, and its Node imports are no fault.
  const vendor = await vendorModules(srcDir, manifest, pluginId, stageSources(packed, pluginId));
  warnings.push(...vendor.problems, ...vendor.buildWarnings);
  if (vendor.bundle) {
    files[`${pluginId}/vendor/${vendor.bundle.name}`] = new TextEncoder().encode(vendor.bundle.text);
    const index = { bundle: vendor.bundle.name, modules: vendor.modules };
    files[`${pluginId}/vendor/index.json`] = new TextEncoder().encode(JSON.stringify(index, null, 2));
  }

  const zipped = zipSync(files, { level: 6 });
  fs.mkdirSync(outDir, { recursive: true });
  const name = archiveName(manifest, pluginId);
  const outPath = path.join(outDir, name);
  await writeAtomic(outPath, zipped);

  // With two archives of one plugin in its plugins folder, the runtime loads the archive that it reads last.
  // That can be the older version, so remove the others.
  const replaced: string[] = [];
  for (const other of fs.readdirSync(outDir)) {
    if (other === name || !other.endsWith(".fuse")) continue;
    const file = path.join(outDir, other);
    if (archivePluginId(file) !== pluginId) continue;
    fs.rmSync(file);
    replaced.push(other);
  }
  return {
    pluginId,
    outPath,
    files: Object.keys(files).length,
    bytes: zipped.length,
    replaced,
    vendor: { modules: vendor.modules, bytes: vendor.bundle?.text.length ?? 0 },
    warnings,
  };
}

/** The files of a plugin folder that go into its archive, by archive path. The manifest and the entry module are not in it. */
export function collectFiles(srcDir: string, pluginId: string, outDir: string | null): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const sub of PACKED) {
    const dir = path.join(srcDir, sub);
    if (fs.existsSync(dir)) addDir(dir, `${pluginId}/${sub}`, files);
  }
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || PACKED.includes(entry.name) || NOT_PACKED.has(entry.name)) continue;
    // A plugin folder can also be a repository root, with .git and the output folder inside it.
    if (entry.name.startsWith(".") || (outDir && path.resolve(srcDir, entry.name) === outDir)) continue;
    addDir(path.join(srcDir, entry.name), `${pluginId}/${entry.name}`, files, OVERLAY_FILE);
  }
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isFile() && (entry.name.endsWith(".vue") || LICENSE_FILE.test(entry.name))) {
      files[`${pluginId}/${entry.name}`] = fs.readFileSync(path.join(srcDir, entry.name));
    }
  }
  return files;
}

/** The files of `files` that the stage compiles, by their path in the plugin folder. */
export function stageSources(files: Record<string, Uint8Array>, pluginId: string): StageSource[] {
  const prefix = `${pluginId}/`;
  return Object.entries(files)
    .map(([name, data]) => ({ rel: name.slice(prefix.length), data }))
    .filter(({ rel }) => isStageSource(rel))
    .map(({ rel, data }) => ({ rel, text: strFromU8(data) }));
}

const BARE_IMPORT = /Could not resolve "([^"./][^"]*)"/g;

function nearestPackageDir(dir: string): string | null {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, "package.json"))) return d;
    if (path.dirname(d) === d) return null;
  }
}

/** An unresolved import says nothing about its cause. Name the install step that is missing. */
export function installHint(err: unknown, srcDir: string): string {
  const errors = (err as { errors?: { text: string }[] })?.errors ?? [];
  const missing = new Set<string>();
  for (const e of errors) for (const m of e.text.matchAll(BARE_IMPORT)) missing.add(packageName(m[1]!));
  if (!missing.size) return "";
  const pkgDir = nearestPackageDir(srcDir);
  let declared = new Set<string>();
  if (pkgDir) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf-8"));
      declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
    } catch {
      // A broken package.json gives the same hint as a missing declaration.
    }
  }
  const lines: string[] = [];
  for (const dep of missing) {
    lines.push(
      declared.has(dep)
        ? `  ${dep} is in ${path.join(pkgDir!, "package.json")} but is not installed. Run: npm install`
        : `  ${dep} is not a dependency of the plugin. Run: npm install ${dep}`,
    );
  }
  return `\n${lines.join("\n")}`;
}

/** esbuild errors as `file:line:column: text` lines, or the message of any other error. */
export function formatError(err: unknown): string {
  const errors = (err as { errors?: EsbuildMessage[] })?.errors;
  if (!errors?.length) return (err as Error)?.message ?? String(err);
  return errors.map(formatMessage).join("\n");
}
