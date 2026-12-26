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
| `npm run release` | `fuse-plugin pack --release` | Writes the archive without source maps, for distribution. |

A build keeps an inline source map, so a debugger shows `plugin.ts` and the SDK source.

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
- A new archive replaces the other archives of the same plugin in the output folder. With two archives of one plugin, FUSE loads only one, and that can be the older version.

`check` exits with 1 when it finds a problem, so it can run in CI.

## Manifest schema

`init` adds this line, which gives autocomplete and checks in editors that read JSON Schema:

```json
"$schema": "./node_modules/@fuse/plugin-sdk/dist/manifest.schema.json"
```

## Versions

The package version is the FUSE runtime version whose API it describes. A plugin that uses an API from version X needs `"min_host_version": "X"` in its manifest. `init` sets it to the SDK version. The changes for each version are in [`dist/CHANGELOG.md`](https://github.com/AET9RNAL/HEAT-FUSE/blob/main/runtime/src/sdk/CHANGELOG.md).

The API reference is in the [FUSE README](https://github.com/AET9RNAL/HEAT-FUSE#for-developers).

## License

GPL-3.0-only
