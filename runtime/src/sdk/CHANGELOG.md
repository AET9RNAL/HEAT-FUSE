---
title: SDK changelog
---

# SDK changelog

The changes to `@fuse/plugin-sdk`, the manifest and the plugin formats, for each runtime version. Set `min_host_version` in the manifest to the lowest version that has all that the plugin uses. The runtime compares it with its `HOST_VERSION` and skips a plugin that needs a later version.

Each change that a plugin author can see adds a line under **Unreleased**: a new or changed SDK type, a manifest field, an archive rule or a host behavior. A release moves these lines under its version.

## Unreleased

## 5.5.1

### Fixed

- `fuse-plugin init` for a plugin with the name `fuse_plugin` or `fuse_context` makes a plugin that compiles. Before, the plugin class had the same name as an SDK import. Now its name starts with `My`, for example `MyFusePlugin`.

No change to the SDK types.

## 5.5.0

### Added

- The `Logger` type, the type of `ctx.logger`.
- The npm package `@heat-fuse/plugin-sdk`, which installs as `@fuse/plugin-sdk`. It holds the SDK, its types, a base `tsconfig`, the manifest schema and the `fuse-plugin` CLI (`pack`, `check`, `init`, `dev`). A plugin can build in its own repository.
- `fuse-plugin dev` packs a plugin into the FUSE plugins folder, then packs it again after each saved change. A failed pack keeps the last good archive.
- Developer mode in the App, **Settings > Developer**. **Overlay live reload** reads overlay files from a source folder: a plugin folder or a folder of plugin folders. **Plugin reload** loads each new archive in the plugins folder and starts that plugin and its dependents again. When only overlay code changed, the plugin process keeps running.
- Overlay files can import npm packages. `fuse-plugin pack` puts each package that the overlay files import and `package.json` names into one bundle in `vendor/`, and the stage loads it from there. `pack` and `check` warn about an overlay import that the stage cannot load. A runtime before 5.5.0 does not load `vendor/`, so set `min_host_version` to `5.5.0`.
- The manifest field `license`: the license of the plugin as an SPDX expression. `fuse-plugin init --license <spdx>` writes it to `manifest.json` and `package.json`.
- `fuse-plugin pack` puts a `LICENSE`, `COPYING` or `NOTICE` file from the plugin root into the archive.

### Changed

- The SDK and the `fuse-plugin` CLI are under the MIT License. FUSE stays under the GPLv3 and adds the FUSE Plugin Exception, so a plugin can use the license of its choice.
- Overlay live reload finds a source folder by the `plugin_id` in its `manifest.json`, also for `FUSE_DEV_PLUGINS_SRC`. Before, the folder name had to be the `plugin_id`.
- Overlay live reload does not read `node_modules`, or a file or folder whose name starts with a dot.
- `fuse-plugin pack` writes the archive to a temp file and then renames it, so FUSE never reads a partial archive.

No change to the SDK types.

## 5.4.0

### Added

- Override presets: the `project` list of `apply.json` takes three more edits. `put` writes a value at a path. `add` and `drop` add or remove a list item, and `match` names the fields that find the item. Two plugins can add different items to one list. A runtime before 5.4.0 refuses a preset with these edits, so set `min_host_version` to `5.4.0`.
- Override presets: a preset can change only the project file, for example a key binding. Then its pack holds no entries, and `entries` is an empty list.

No change to the SDK types.

## 5.3.0

### Added

- Override groups: `override.groups` in the manifest, and `group` on each preset. The presets of one group exclude each other, so FUSE applies at most one of them. All presets with no group form one group. `default: true` is for each group.
- `ctx.overrides.groups()` and `ctx.overrides.picks()`.
- `ctx.overrides.pick(preset, on)` adds a preset to the picks or removes it. An added preset replaces the pick of its group.
- `OverrideGroupInfo`. `OverridePresetInfo.group`. `OverridesSnapshot.groups`, `picks` and `blocked`.

### Changed

- `ctx.overrides.select(preset)` replaces all picks with this one preset.
- `ctx.overrides.active()` gives the pick in the worst state, as a summary of all picks.

## 5.2.0

### Added

- App views: `titleBar: false` in `window` or in a view removes the FUSE title bar and panel. The view draws all of the window, and its `fuse-drag` parts move it. A runtime before 5.2.0 shows the FUSE title bar.

No change to the SDK types.

## 5.1.1

### Added

- Override presets: each preset needs `kind`, one of `hangar`, `world` or `prefab`. The pack script refuses a preset with no kind.
- Override presets: `default: true` on a preset. At most one preset is the default.
- `OverridePresetKind`. `OverridePresetInfo.kind` and `isDefault`.

### Removed

- `override.default` in the manifest. Put `default: true` on the preset.

## 5.1.0

### Added

- Override plugins: the `override` part of the manifest, the `game_overrides` permission and `ctx.overrides`. Its types are `PluginOverrides`, `OverridePresetInfo`, `OverrideState`, `OverrideStatus` and `OverridesSnapshot`.
- FUSE Apps: the `apps` list in the manifest, windows on the stage and `ctx.apps`. Its types are `AppManager`, `AppWindow`, `AppWindowState`, `AppWindowCommand` and `AppHandlers`.
- Frame windows: `frame: true` in `window`.
- `TeardownReason` has `app_closed`: the last window of an app-only plugin closed.
- While the stage has the keyboard, only a hotkey with Ctrl or Alt fires.

## 5.0.0

The first version in this log. Each plugin runs in its own Node process with the Node permission model, and the context sends its changes to the runtime.

### Added

- `ctx.notifications`, `ctx.audio`, `ctx.permissions`, `ctx.storage`, `ctx.secrets`, `ctx.links` and `ctx.filesDir`.
- The overlay inspector, the keyboard service and the language service.
- `teardown(reason)` gets a `TeardownReason`.

### Changed

- `ctx.config`, `ctx.hotkeys`, `ctx.services` and `ctx.events` are SDK interfaces in place of host classes.
- `ctx.host` has no `getPlugin()`. A plugin calls another plugin through a service.
