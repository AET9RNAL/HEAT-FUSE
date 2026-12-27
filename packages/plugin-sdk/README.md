# FUSE Plugin SDK

The base class, the types and the build tool for [FUSE](https://github.com/AET9RNAL/HEAT-FUSE) plugins. With this package, a plugin can live in its own repository, without a copy of FUSE.

## Install

```
npm install --save-dev @fuse/plugin-sdk@npm:@heat-fuse/plugin-sdk typescript
```

The alias installs the package under the name `@fuse/plugin-sdk`. Plugin code imports that name:

```ts
import { FusePlugin, type FuseContext } from "@fuse/plugin-sdk";
```

## Start a plugin

```
npx --package @heat-fuse/plugin-sdk fuse-plugin init my_plugin
cd my_plugin
npm install
```

`init` writes `manifest.json`, `plugin.ts`, `tsconfig.json`, `package.json` and `.gitignore`. It does not change a file that exists.

## Build and load

| Script | Runs | Result |
|---|---|---|
| `npm run check` | `tsc && fuse-plugin check` | Type-checks the plugin and checks its manifest. |
| `npm run build` | `fuse-plugin pack` | Writes `dist/<Name>-<version>.fuse`. |
| `npm run deploy` | `fuse-plugin pack --install` | Writes the archive to the FUSE plugins folder, `%APPDATA%\fuse\plugins`. Press `Ctrl+R` in FUSE to load it. |
| `npm run dev` | `fuse-plugin dev` | Writes the archive to the FUSE plugins folder, then writes it again after each saved change. See [Developer mode](#developer-mode). |
| `npm run release` | `fuse-plugin pack --release` | Writes the archive without source maps, for distribution. |

A build keeps an inline source map, so a debugger shows `plugin.ts` and the SDK source.

## Developer mode

FUSE has two developer switches in **Settings > Developer**. They are separate, so you can use one, the other or both.

| Switch | What FUSE does | Use it for |
|---|---|---|
| **Overlay live reload** | Reads the overlay files (`.vue`, `.mjs`, `.css`, `.riv`, images) from the **Plugin source folder**, not from the archive. A saved file reloads the overlays at once. No build. | Overlay layout, style and animation work. |
| **Plugin reload** | Watches the plugins folder. When a build writes a new archive, FUSE loads it and starts that plugin again, and each plugin that depends on it. A change to overlay code only keeps the plugin process. | Plugin code, the manifest and permissions. |

The **Plugin source folder** is a plugin folder, or a folder of plugin folders. FUSE finds each plugin by the `plugin_id` in its `manifest.json`. It never reads `node_modules` or a file or folder whose name starts with a dot.

With **Plugin reload** on, run:

```
npm run dev
```

Each saved change packs the plugin again. When the pack fails, `dev` shows the error and keeps the last good archive in the plugins folder. Press `Ctrl+C` to stop. A file outside the plugin folder that `plugin.ts` imports does not start a pack. Save a file in the plugin folder to pack again.

While FUSE walks a first-time plugin setup, a new archive waits. FUSE loads it when the setup ends. A new plugin, one that FUSE did not load before, reloads all plugins.

## npm packages in overlays

Overlay files can import npm packages. Install the package, then import it in a `.vue` or `.mjs` file:

```
npm install three
```

```vue
<script setup lang="ts">
import { Scene } from "three";
</script>
```

`pack` finds the imports of the overlay files. It puts each package that `package.json` names into one bundle in `vendor/`. The stage loads the bundle once, and all overlays of the plugin use it. Two modules of one package share one copy of it, so `instanceof` works across them.

The stage resolves a bare import in this order:

1. `vue`, `motion-v`, `@rive-app/canvas`, `chart.js` and `chart.js/auto` come from FUSE. They never go into the bundle.
2. A package in the bundle of the plugin that holds the importing file.
3. A file of another plugin, as `<plugin_id>/<path>`. Name that plugin in the `dependencies` of `manifest.json`.

`pack` and `check` warn about an import that the stage cannot load: a package that `package.json` does not name, a plugin that the manifest does not name, or a Node built-in module such as `node:fs`. FUSE loads `vendor/` from version 5.5.0, so set `"min_host_version": "5.5.0"`.

The bundle is a browser build. A package that uses Node APIs, or that loads files next to itself through `import.meta.url`, does not work in an overlay.

The bundle comes from the archive, also when **Overlay live reload** reads the overlay files from the source folder. After you add a package, pack the plugin again: `npm run dev` with **Plugin reload** does this for you.

## TypeScript

```json
{
  "extends": "@fuse/plugin-sdk/tsconfig.base.json",
  "include": ["**/*.ts"]
}
```

The base config adds the Node types and declarations for `.css`, `.riv`, `.svg` and `.png` imports. Overlay files can import `vue`, `motion-v`, `@rive-app/canvas` and `chart.js`. The stage supplies these modules, so they never go into the archive. For their types in an editor, install them as dev dependencies.

## The CLI

```
fuse-plugin pack [dir...] [--out <dir> | --install] [--release]
fuse-plugin dev [dir...] [--out <dir>]
fuse-plugin check [dir...]
fuse-plugin init [dir] [--id <plugin_id>] [--name <name>]
```

A dir that holds a `manifest.json` is one plugin. In a dir without one, each subfolder that holds a `manifest.json` is a plugin. A subfolder whose name starts with `_` is not a plugin.

`pack` makes the same archive as the FUSE repository's packer:

- esbuild bundles the manifest `entry` with its imports and the SDK.
- `js/`, `assets/`, `ui/`, `components/` and `overrides/` ship whole.
- `.vue` files in the plugin root ship.
- Other folders ship only their `.vue`, `.mjs`, `.css` and `.riv` files.
- `node_modules`, `tools`, `test`, `tests`, folders that start with `.`, and the output folder never ship.
- The npm packages that the overlay files import go into `vendor/`. See [npm packages in overlays](#npm-packages-in-overlays).
- A new archive replaces the other archives of the same plugin in the output folder. With two archives of one plugin, FUSE loads only one, and that can be the older version.

`check` checks the manifest and the overlay imports. It exits with 1 when it finds a problem, so it can run in CI.

## Manifest schema

`init` adds this line, which gives autocomplete and checks in editors that read JSON Schema:

```json
"$schema": "./node_modules/@fuse/plugin-sdk/dist/manifest.schema.json"
```

## Versions

The package version is the FUSE runtime version whose API it describes. A plugin that uses an API from version X needs `"min_host_version": "X"` in its manifest. `init` sets it to the SDK version. The changes for each version are in [`dist/CHANGELOG.md`](https://github.com/AET9RNAL/HEAT-FUSE/blob/main/runtime/src/sdk/CHANGELOG.md).

The API reference is in the [FUSE README](https://github.com/AET9RNAL/HEAT-FUSE#for-developers).

## License

MIT. FUSE is under the GPLv3 with the [FUSE Plugin Exception](https://github.com/AET9RNAL/HEAT-FUSE/blob/main/PLUGIN-EXCEPTION.md), so you can publish a plugin under the license of your choice. Set it with `init --license <spdx>`, or in the `license` field of `manifest.json`. A plugin bundle contains a copy of the SDK, and that copy keeps the MIT notice.
