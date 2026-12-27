# FUSE Plugin Exception

Additional permission under GNU GPL version 3 section 7

FUSE uses the GNU General Public License version 3 ([LICENSE](./LICENSE)). The copyright holders of FUSE add this exception under section 7 of the GPLv3, as an additional permission.

## Definitions

- **FUSE** means the FUSE App, the FUSE runtime and the other files of this repository. It includes a modified version that keeps this exception.
- **Plugin Interfaces** means the interfaces that FUSE makes available to plugins:
  - the plugin SDK (`@heat-fuse/plugin-sdk`, imported as `@fuse/plugin-sdk`)
  - the plugin manifest and archive formats
  - the messages between FUSE and plugin processes
  - the modules and functions that FUSE gives to plugin code in overlays and apps
- **Plugin** means a work that FUSE loads as a plugin and that uses FUSE only through the Plugin Interfaces.

## Permission

1. You have permission to make a Plugin and to convey it under terms of your choice. This applies to source code and object code.
2. The GPLv3 terms of FUSE do not apply to a Plugin because it uses the Plugin Interfaces. They also do not apply because FUSE loads, runs or combines with the Plugin.
3. You have permission to convey FUSE together with Plugins. FUSE stays under the GPLv3 with this exception.
4. This permission does not apply to code that you copy from FUSE into a Plugin. Code from the plugin SDK follows the MIT License, which its files state with the `SPDX-License-Identifier: MIT` header. Other code from FUSE follows the GPLv3.
5. This permission does not change the GPLv3 terms for FUSE itself, or for a modified version of FUSE.

## Modified Versions

When you convey a modified version of FUSE, you can keep or remove this exception. Section 7 of the GPLv3 permits both. If you remove it, also remove this file and the references to it.
