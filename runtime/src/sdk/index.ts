// SPDX-License-Identifier: MIT
/**
 * Public plugin SDK surface - published as `@fuse/plugin-sdk`. Plugin authors
 * import their base class, context type, and helper classes from here.
 *
 * @module @fuse/plugin-sdk
 */
export { FusePlugin } from "./plugin.js";
export type { FuseContext, HostView, HostState, TeardownReason } from "./plugin.js";
export type { Logger } from "../log.js";
export { HotkeyRegistryView } from "./hotkeys.js";
export type { BindingInfo, HoldHandlers, PluginHotkeys } from "./hotkeys.js";
export type { KeyboardService } from "./keyboard.js";
export { PluginAssets } from "./assets.js";
export { ConfigCategory, ConfigEntry, serializeSchema } from "./configSchema.js";
export type { ConfigEntryType, ConfigEntryInit, ConfigSchemaItem } from "./configSchema.js";
export type { PluginConfigApi } from "./config.js";
export type { PluginEvents, EventHandler } from "./events.js";
export type { PluginServices, ServiceSpec, ServiceHandle } from "./services.js";
export type {
  OverlayManager,
  OverlayHandle,
  OverlayDeclaration,
  OverlayKind,
  Rect,
  Size,
} from "./overlay.js";
export { OVERLAY_FILES_DIR } from "./overlay.js";
export type { AppManager, AppWindow, AppWindowState, AppWindowCommand, AppHandlers } from "./apps.js";
export type {
  OverlayInspector,
  InspectorSection,
  InspectorControl,
  InputPhase,
  When,
  Option,
  ControlBase,
  SliderControl,
  NumberControl,
  Vec2Control,
  ToggleControl,
  SwitchControl,
  SegmentedControl,
  ButtonsControl,
  SelectControl,
  TextControl,
  ColorControl,
  RadioControl,
  ButtonControl,
  ButtonRowControl,
  KeybindControl,
  NoteControl,
  DividerControl,
} from "./inspector.js";
export type { StageNotifier, StageNotificationInit, StageNotificationType } from "./notifications.js";
export type { PluginAudio, PlayOptions } from "./audio.js";
export type { PluginPermissions, PermissionState } from "./permissions.js";
export type { PluginStorage, StorageCollection, StorageQuery, StorageWhere, StorageOp } from "./storage.js";
export type { PluginSecrets } from "./secrets.js";
export type { PluginLinks } from "./links.js";
export type {
  PluginOverrides,
  OverrideGroupInfo,
  OverridePresetInfo,
  OverridePresetKind,
  OverrideState,
  OverrideStatus,
  OverridesSnapshot,
} from "./overrides.js";
export type { LanguageService } from "./language.js";
