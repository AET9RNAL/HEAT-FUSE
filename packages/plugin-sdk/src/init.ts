import fs from "node:fs";
import path from "node:path";

export interface InitOptions {
  id?: string;
  name?: string;
  /** An SPDX expression for the manifest and package.json. */
  license?: string;
  /** The npm name of this package, which can differ from the `@fuse/plugin-sdk` import name. */
  sdkPackage: string;
  sdkVersion: string;
}

export interface InitResult {
  pluginId: string;
  written: string[];
  kept: string[];
}

const PLUGIN_ID = /^[a-z][a-z0-9_]*$/;

function defaultId(dir: string): string {
  return path
    .basename(path.resolve(dir))
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function words(id: string): string[] {
  return id.split("_").filter(Boolean);
}

/** The SDK names that the generated plugin.ts imports. A class with one of these names is a duplicate declaration. */
const SDK_IMPORTS = new Set(["FusePlugin", "FuseContext"]);

function className(name: string): string {
  const pascal = name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
  if (SDK_IMPORTS.has(pascal)) return `My${pascal}`;
  return /^[A-Za-z]/.test(pascal) ? pascal : `Plugin${pascal}`;
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export function initPlugin(dir: string, opts: InitOptions): InitResult {
  const pluginId = opts.id ?? defaultId(dir);
  if (!PLUGIN_ID.test(pluginId)) {
    throw new Error(`'${pluginId}' is not a valid plugin_id. Use lower case letters, digits and _, and start with a letter. Give one with --id.`);
  }
  const name = opts.name ?? words(pluginId).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
  const cls = className(name);
  const license = opts.license?.trim() || undefined;
  if (fs.existsSync(path.join(dir, "manifest.json"))) throw new Error(`${path.join(dir, "manifest.json")} exists already`);

  // An npm alias installs this package under its import name, so the plugin source keeps `@fuse/plugin-sdk`.
  const sdkSpec = opts.sdkPackage === "@fuse/plugin-sdk" ? `^${opts.sdkVersion}` : `npm:${opts.sdkPackage}@^${opts.sdkVersion}`;
  const files: Record<string, string> = {
    "manifest.json": json({
      $schema: "./node_modules/@fuse/plugin-sdk/dist/manifest.schema.json",
      plugin_id: pluginId,
      name,
      version: "0.1.0",
      author: "",
      description: "",
      ...(license ? { license } : {}),
      entry: `plugin:${cls}`,
      runtime: "node",
      min_host_version: opts.sdkVersion,
    }),
    "plugin.ts": [
      `import { FusePlugin, type FuseContext } from "@fuse/plugin-sdk";`,
      ``,
      `export class ${cls} extends FusePlugin {`,
      `  private ctx!: FuseContext;`,
      ``,
      `  override setup(ctx: FuseContext): void {`,
      `    this.ctx = ctx;`,
      `    ctx.logger.info(${JSON.stringify(`${name} is ready`)});`,
      `  }`,
      `}`,
      ``,
    ].join("\n"),
    "tsconfig.json": json({
      extends: "@fuse/plugin-sdk/tsconfig.base.json",
      include: ["**/*.ts"],
      exclude: ["node_modules", "dist"],
    }),
    "package.json": json({
      name: pluginId.replace(/_/g, "-"),
      version: "0.1.0",
      // npm reads UNLICENSED as "no rights given", which matches a plugin without a license.
      license: license ?? "UNLICENSED",
      private: true,
      type: "module",
      scripts: {
        build: "fuse-plugin pack",
        release: "fuse-plugin pack --release",
        deploy: "fuse-plugin pack --install",
        dev: "fuse-plugin dev",
        check: "tsc && fuse-plugin check",
      },
      devDependencies: {
        "@fuse/plugin-sdk": sdkSpec,
        typescript: "^5.7.2",
      },
    }),
    ".gitignore": "node_modules/\ndist/\n",
  };

  fs.mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  const kept: string[] = [];
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(dir, file);
    if (fs.existsSync(target)) {
      kept.push(file);
      continue;
    }
    fs.writeFileSync(target, text);
    written.push(file);
  }
  return { pluginId, written, kept };
}
