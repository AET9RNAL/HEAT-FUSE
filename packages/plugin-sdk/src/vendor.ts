import { createHash } from "node:crypto";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { build, type Loader, type Message, type Plugin } from "esbuild";
import { dependencyIds, versionSatisfies } from "../../../runtime/src/host/resolver.js";
import type { Manifest as RuntimeManifest } from "../../../runtime/src/host/types.js";
import type { Manifest } from "./pack.js";

/**
 * The modules that the stage gives every overlay. Keep this list the same as HOST_MODULES in
 * frontend/fuse/src/overlay/composables/useSfcComponent.ts: a module on one list only is bundled twice or not at all.
 */
export const HOST_MODULES: ReadonlySet<string> = new Set(["vue", "motion-v", "@rive-app/canvas", "chart.js", "chart.js/auto"]);
/** The first FUSE version that loads `vendor/`. */
export const VENDOR_MIN_HOST = "5.5.0";

/** `js/` holds scripts that a plugin runs in the game client, and `overrides/` holds game files. The stage runs neither. */
const NOT_STAGE = new Set(["js", "overrides"]);
const SCRIPT_BLOCK = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const LANG_ATTR = /\blang\s*=\s*["']?([A-Za-z]+)/i;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const NODE_BUILTINS = new Set(builtinModules);
const HOST_PACKAGES = new Set([...HOST_MODULES].map(packageName));

export interface StageSource {
  /** The path in the plugin folder, with forward slashes. */
  rel: string;
  text: string;
}

export interface VendorResult {
  /** The bare imports that the bundle holds, sorted. Empty when the overlays import no npm modules. */
  modules: string[];
  /** The bundle file in `vendor/`, named by a hash of its text so that a stage never runs an old copy. */
  bundle: { name: string; text: string } | null;
  /** Imports that the stage cannot load, and other faults of the plugin. */
  problems: string[];
  /** esbuild warnings about the bundled packages. */
  buildWarnings: string[];
}

/** A file that the stage can compile, by its path in the plugin folder. */
export function isStageSource(rel: string): boolean {
  const top = rel.split("/")[0]!;
  if (NOT_STAGE.has(top)) return false;
  if (rel.endsWith(".vue") || rel.endsWith(".mjs")) return true;
  return rel.endsWith(".js") && (top === "ui" || top === "components");
}

export function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

/** The `<script>` blocks of an SFC. Each block is a module of its own, so they are scanned one at a time. */
function scriptBlocks(sfc: string): { code: string; loader: Loader }[] {
  const out: { code: string; loader: Loader }[] = [];
  for (const m of sfc.matchAll(SCRIPT_BLOCK)) {
    const lang = LANG_ATTR.exec(m[1] ?? "")?.[1]?.toLowerCase();
    const loader: Loader = lang === "ts" || lang === "tsx" || lang === "jsx" ? lang : "js";
    out.push({ code: m[2] ?? "", loader });
  }
  return out;
}

const formatMessage = (m: Message): string => (m.location ? `${m.location.file}:${m.location.line}:${m.location.column}: ${m.text}` : m.text);

/**
 * The specifiers that one module imports, found by the esbuild parser so that comments and strings do not count.
 * esbuild drops a TypeScript import that it thinks is a type, and an import that only the template uses looks like
 * one. verbatimModuleSyntax keeps every import that is not marked `type`.
 */
async function importsOf(code: string, loader: Loader, sourcefile: string): Promise<string[]> {
  const found = new Set<string>();
  const record: Plugin = {
    name: "fuse-stage-imports",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        found.add(args.path);
        return { path: args.path, external: true };
      });
    },
  };
  await build({
    stdin: { contents: code, loader, sourcefile },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    logLevel: "silent",
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
    plugins: [record],
  });
  return [...found];
}

interface ScriptBlock {
  rel: string;
  code: string;
  loader: Loader;
}

interface ScannedBlock {
  rel: string;
  specifiers: string[];
  error: { errors?: Message[] } | null;
}

/**
 * The imports of all blocks from one build, because each build has a start cost and a plugin can have a hundred
 * blocks. Null when a block does not parse: one build cannot tell which other blocks it read in full.
 */
async function importsOfAll(blocks: ScriptBlock[]): Promise<ScannedBlock[] | null> {
  const found = blocks.map(() => new Set<string>());
  const record: Plugin = {
    name: "fuse-stage-imports",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === "entry-point") return { path: args.path, namespace: "fuse-block" };
        // Each import is external, so only the entry blocks load, and the importer is always a block index.
        found[Number(args.importer)]!.add(args.path);
        return { path: args.path, external: true };
      });
      b.onLoad({ filter: /.*/, namespace: "fuse-block" }, (args) => {
        const block = blocks[Number(args.path)]!;
        return { contents: block.code, loader: block.loader };
      });
    },
  };
  try {
    await build({
      entryPoints: blocks.map((_, i) => String(i)),
      bundle: true,
      write: false,
      outdir: "fuse-stage-imports",
      format: "esm",
      platform: "browser",
      logLevel: "silent",
      tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      plugins: [record],
    });
  } catch {
    return null;
  }
  return blocks.map((b, i) => ({ rel: b.rel, specifiers: [...found[i]!], error: null }));
}

/** Each bare specifier in the stage sources, with the files that import it. A file that does not parse is a problem. */
async function scanImports(sources: StageSource[], problems: string[]): Promise<Map<string, string[]>> {
  const blocks: ScriptBlock[] = sources.flatMap((src) =>
    (src.rel.endsWith(".vue") ? scriptBlocks(src.text) : [{ code: src.text, loader: "js" as Loader }]).map((b) => ({ ...b, rel: src.rel })),
  );
  const scanned =
    (blocks.length ? await importsOfAll(blocks) : []) ??
    (await Promise.all(
      blocks.map(
        (b): Promise<ScannedBlock> =>
          importsOf(b.code, b.loader, b.rel).then(
            (specifiers) => ({ rel: b.rel, specifiers, error: null }),
            (e: unknown) => ({ rel: b.rel, specifiers: [], error: e as { errors?: Message[] } }),
          ),
      ),
    ));
  const bySpecifier = new Map<string, string[]>();
  for (const { rel, specifiers, error } of scanned) {
    if (error) {
      const first = error.errors?.[0];
      problems.push(`${rel} does not parse, so its imports are not checked: ${first ? formatMessage(first) : String(error)}`);
      continue;
    }
    for (const s of specifiers) {
      if (s.startsWith(".") || s.startsWith("/")) continue;
      const files = bySpecifier.get(s) ?? [];
      if (!files.includes(rel)) files.push(rel);
      bySpecifier.set(s, files);
    }
  }
  return bySpecifier;
}

function nearestPackageJson(dir: string): string | null {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const file = path.join(d, "package.json");
    if (fs.existsSync(file)) return file;
    if (path.dirname(d) === d) return null;
  }
}

/** Every package that the nearest package.json names, in any of its dependency lists. */
function declaredPackages(srcDir: string): Set<string> {
  const file = nearestPackageJson(srcDir);
  if (!file) return new Set();
  try {
    const pkg = JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, Record<string, string> | undefined>;
    const lists = [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies, pkg.peerDependencies];
    return new Set(lists.flatMap((l) => Object.keys(l ?? {})));
  } catch {
    // A package.json that does not parse declares nothing. npm reports the fault itself.
    return new Set();
  }
}

/** Host modules stay out of the bundle. The stage gives the bundle its own copies, so that one Vue runs the page. */
const hostExternal: Plugin = {
  name: "fuse-host-modules",
  setup(b) {
    const exact = new RegExp(`^(${[...HOST_MODULES].map((m) => m.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})$`);
    b.onResolve({ filter: exact }, (args) => ({ path: args.path, external: true }));
  },
};

/**
 * One CommonJS bundle for all modules, so that two modules that share a package share one copy of it. The stage runs
 * CommonJS without a babel transform, which a large package such as three.js needs to load in good time.
 *
 * The entry loads each module with `import`, as the overlay code does. A package can give one file to `import` and a
 * different file to `require` in its exports map. A `require` entry then bundles the `require` file for the overlay and
 * the `import` file for the package's own modules, which makes two copies of each class.
 *
 * module.exports maps each specifier to the module namespace. The namespace sets `__esModule`, so that the stage gives
 * a default import the `default` export and not the full namespace. The copy keeps the getters, so the bindings stay live.
 */
async function bundleModules(srcDir: string, modules: string[]): Promise<{ text: string; warnings: string[] }> {
  const entry = [
    ...modules.map((m, i) => `import * as m${i} from ${JSON.stringify(m)};`),
    "const ns = (m) => Object.defineProperties(Object.create(null), { ...Object.getOwnPropertyDescriptors(m), __esModule: { value: true } });",
    ...modules.map((_, i) => `const n${i} = ns(m${i});`),
    `export { ${modules.map((m, i) => `n${i} as ${JSON.stringify(m)}`).join(", ")} };`,
  ].join("\n");
  const result = await build({
    stdin: { contents: entry, loader: "js", resolveDir: srcDir, sourcefile: "overlay-imports.js" },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "browser",
    target: "es2022",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    // The tsconfig.json of the plugin is for its own TypeScript. The entry build reports its faults already.
    tsconfigRaw: {},
    logLevel: "silent",
    plugins: [hostExternal],
  });
  return { text: result.outputFiles[0]!.text, warnings: result.warnings.map(formatMessage) };
}

/**
 * Sorts each bare import of the stage sources: a host module, a file of another plugin, or an npm package to bundle.
 * The stage takes any other bare import for a file of another plugin, and that load fails.
 */
export async function vendorModules(srcDir: string, manifest: Manifest, pluginId: string, sources: StageSource[]): Promise<VendorResult> {
  const problems: string[] = [];
  const bySpecifier = await scanImports(sources, problems);
  const plugins = new Set([pluginId, ...dependencyIds(manifest as RuntimeManifest)]);
  const declared = declaredPackages(srcDir);
  const modules: string[] = [];

  for (const [specifier, files] of [...bySpecifier].sort(([a], [b]) => a.localeCompare(b))) {
    const where = files.join(", ");
    if (HOST_MODULES.has(specifier)) continue;
    if (SCHEME.test(specifier)) {
      if (specifier.startsWith("node:")) problems.push(`${where} imports '${specifier}'. The stage is a browser page and has no Node built-in modules.`);
      continue;
    }
    if (plugins.has(specifier.split("/")[0]!)) continue;
    const pkg = packageName(specifier);
    if (declared.has(pkg)) {
      if (HOST_PACKAGES.has(pkg)) {
        problems.push(`${where} imports '${specifier}'. FUSE gives overlays ${[...HOST_MODULES].filter((m) => packageName(m) === pkg).join(" and ")} only, so the pack bundles a second copy of ${pkg}.`);
      }
      modules.push(specifier);
      continue;
    }
    if (NODE_BUILTINS.has(specifier)) {
      problems.push(`${where} imports '${specifier}'. The stage is a browser page and has no Node built-in modules.`);
      continue;
    }
    problems.push(
      `${where} imports '${specifier}', which is not a FUSE host module, a plugin in the manifest dependencies or a package in package.json. ` +
        `For a plugin, add '${specifier.split("/")[0]}' to "dependencies" in manifest.json. For an npm package, run: npm install ${pkg}`,
    );
  }

  if (!modules.length) return { modules, bundle: null, problems, buildWarnings: [] };
  const minHost = typeof manifest.min_host_version === "string" ? manifest.min_host_version : "";
  if (!minHost || !versionSatisfies(minHost, `>=${VENDOR_MIN_HOST}`)) {
    problems.push(`the overlays import npm modules, which FUSE loads from v${VENDOR_MIN_HOST}. Set "min_host_version": "${VENDOR_MIN_HOST}" in manifest.json.`);
  }
  const { text, warnings } = await bundleModules(srcDir, modules);
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
  return { modules, bundle: { name: `modules-${hash}.cjs`, text }, problems, buildWarnings: warnings };
}
