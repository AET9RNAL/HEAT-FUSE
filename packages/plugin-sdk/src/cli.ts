import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { manifestWarnings } from "../../../runtime/src/host/manifestCheck.js";
import { initPlugin } from "./init.js";
import { checkPresets, entrySource, formatError, installHint, packPlugin, readManifest } from "./pack.js";

const HELP = `Usage: fuse-plugin <command> [options]

Commands:
  pack [dir...]    Build each plugin and write a .fuse archive.
  check [dir...]   Check the manifest.json of each plugin.
  init [dir]       Make a new plugin in dir.

A dir that holds a manifest.json is one plugin. In a dir without one, each
subfolder that holds a manifest.json is a plugin. The default dir is the
current folder.

Options for pack:
  --out <dir>      The folder for the archives. Default: dist
  --install        Write the archives to the FUSE plugins folder,
                   %APPDATA%\\fuse\\plugins. Then press Ctrl+R in FUSE.
  --release        Leave out the inline source maps.

Options for init:
  --id <id>        The plugin_id. Default: made from the folder name.
  --name <name>    The display name. Default: made from the plugin_id.

  -v, --version    Show the SDK version.
  -h, --help       Show this help.
`;

const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf-8")) as { name: string; version: string };
// The CLI bundles the SDK build that it ships with, so the SDK in a plugin always matches the CLI version.
const SDK_ENTRY = fileURLToPath(new URL("./index.js", import.meta.url));

/** The plugin folders that `dirs` name. */
function pluginDirs(dirs: string[]): string[] {
  const found: string[] = [];
  for (const dir of dirs.length ? dirs : ["."]) {
    const abs = path.resolve(dir);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`${dir} is not a folder`);
    if (fs.existsSync(path.join(abs, "manifest.json"))) {
      found.push(abs);
      continue;
    }
    // `_` marks a folder that is not a plugin, as in plugins-src.
    const subs = fs
      .readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !/^[_.]/.test(e.name) && e.name !== "node_modules")
      .map((e) => path.join(abs, e.name))
      .filter((d) => fs.existsSync(path.join(d, "manifest.json")));
    if (!subs.length) throw new Error(`no manifest.json in ${dir} or in its subfolders`);
    found.push(...subs);
  }
  return found;
}

function fusePluginsDir(): string {
  const appData = process.env.APPDATA;
  if (process.platform !== "win32" || !appData) throw new Error("--install needs Windows, where FUSE runs. Use --out <dir>.");
  const dir = path.join(appData, "fuse", "plugins");
  if (!fs.existsSync(dir)) throw new Error(`${dir} does not exist. Start FUSE once to make it, or use --out <dir>.`);
  return dir;
}

async function pack(dirs: string[], values: { out?: string; install?: boolean; release?: boolean }): Promise<number> {
  if (values.install && values.out) throw new Error("give --out or --install, not both");
  const outDir = values.install ? fusePluginsDir() : path.resolve(values.out ?? "dist");
  let failed = 0;
  for (const dir of pluginDirs(dirs)) {
    const label = path.basename(dir);
    try {
      for (const w of manifestWarnings(readManifest(dir))) console.warn(`warning ${label}: ${w}`);
      const r = await packPlugin(dir, { outDir, sdkEntry: SDK_ENTRY, release: values.release });
      for (const w of r.warnings) console.warn(`warning ${label}: ${w}`);
      console.log(`packed ${r.pluginId} -> ${path.relative(process.cwd(), r.outPath) || r.outPath} (${r.files} files, ${r.bytes} bytes)`);
      for (const old of r.replaced) console.log(`  removed ${old}, another archive of ${r.pluginId}`);
    } catch (e) {
      console.error(`FAILED ${label}: ${formatError(e)}${installHint(e, dir)}`);
      failed++;
    }
  }
  if (values.install && !failed) console.log("Press Ctrl+R in FUSE to load the new archives.");
  return failed ? 1 : 0;
}

function check(dirs: string[]): number {
  let problems = 0;
  for (const dir of pluginDirs(dirs)) {
    const label = path.basename(dir);
    const found: string[] = [];
    try {
      const manifest = readManifest(dir);
      found.push(...manifestWarnings(manifest));
      if (manifest.override) checkPresets(manifest.override);
      entrySource(dir, manifest);
    } catch (e) {
      found.push(formatError(e));
    }
    for (const p of found) console.error(`${label}: ${p}`);
    if (!found.length) console.log(`ok ${label}`);
    problems += found.length;
  }
  return problems ? 1 : 0;
}

function init(dirs: string[], values: { id?: string; name?: string }): number {
  if (dirs.length > 1) throw new Error("init takes one dir");
  const dir = path.resolve(dirs[0] ?? ".");
  const r = initPlugin(dir, { id: values.id, name: values.name, sdkPackage: pkg.name, sdkVersion: pkg.version });
  console.log(`made ${r.pluginId} in ${dir}: ${r.written.join(", ")}`);
  if (r.kept.length) console.log(`kept the files that exist: ${r.kept.join(", ")}`);
  const rel = path.relative(process.cwd(), dir);
  const cd = rel ? `\n  cd ${/\s/.test(rel) ? `"${rel}"` : rel}` : "";
  console.log(`
Next:${cd}
  npm install
  npm run check     type-check the plugin and check its manifest
  npm run deploy    pack it into the FUSE plugins folder, then press Ctrl+R in FUSE`);
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      install: { type: "boolean" },
      release: { type: "boolean" },
      id: { type: "string" },
      name: { type: "string" },
      version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.version) {
    console.log(pkg.version);
    return 0;
  }
  const [command, ...dirs] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  switch (command) {
    case "pack":
      return pack(dirs, values);
    case "check":
      return check(dirs);
    case "init":
      return init(dirs, values);
    default:
      console.error(`unknown command '${command}'\n\n${HELP}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    console.error(formatError(e));
    process.exitCode = 1;
  },
);
