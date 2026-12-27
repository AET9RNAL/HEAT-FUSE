import fs from "node:fs";
import { defineConfig } from "tsup";

// The SDK source stays in runtime/src/sdk, the one copy that the runtime and this package share.
const SDK_ENTRY = "../../runtime/src/sdk/index.ts";

export default defineConfig({
  entry: { index: SDK_ENTRY, cli: "src/cli.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  dts: { entry: { index: SDK_ENTRY } },
  // A plugin bundle inlines dist/index.js. esbuild follows these maps, so a debugger shows the SDK source.
  sourcemap: true,
  // Keep `node:` prefixes, because some builtins load only with the prefix.
  removeNodeProtocol: false,
  async onSuccess() {
    // npm packs only files inside the package folder, so copy the files that the runtime owns.
    fs.copyFileSync("../../runtime/schema/manifest.schema.json", "dist/manifest.schema.json");
    fs.copyFileSync("../../runtime/src/sdk/CHANGELOG.md", "dist/CHANGELOG.md");
    // The map names the sources by their path in this repository. In a plugin's node_modules that path
    // points outside the package, so give it a path inside the package. The map carries the source text.
    const map = JSON.parse(fs.readFileSync("dist/index.js.map", "utf-8")) as { sources: string[] };
    map.sources = map.sources.map((s) => s.replace(/^(\.\.\/)+runtime\/src\//, "../src/"));
    fs.writeFileSync("dist/index.js.map", JSON.stringify(map));
  },
});
