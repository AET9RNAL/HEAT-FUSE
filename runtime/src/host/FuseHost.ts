/**
 * Plugin host
 *
 * Owns the hotkey registry, event bus, service hub, overlay hub, the
 * calibrate/locked state machine (Ctrl+L toggle, Ctrl+P quit, Ctrl+R reload),
 * per-plugin config, and PluginState tracking. Every plugin runs in its own
 * process (PluginProcess). Setup is sequential and queue-driven, kicked off
 * after the first authenticated WS client connects.
 */
import os from "node:os";
import path from "node:path";
import { logger } from "../log.js";
import { GAME_REPLAYS_DIR, PLUGIN_FILES_DIR } from "../utils/paths.js";
import { ConfigManager, PluginConfig } from "./config.js";
import { EventBus } from "./EventBus.js";
import { OverlayHub } from "./OverlayManager.js";
import { AppHub } from "./AppHub.js";
import { NotificationHub } from "./NotificationHub.js";
import { AudioHub } from "./AudioHub.js";
import { PermissionManager } from "./permissions.js";
import { PluginProcess, type HostAudio, type ProcessMetrics } from "./PluginProcess.js";
import { ServiceHub } from "./ServiceHub.js";
import { StorageHub } from "./StorageHub.js";
import { ElectronBridge } from "./ElectronBridge.js";
import { StageMeter } from "./stageMeter.js";
import { resolvePluginNode, type PluginNode } from "./pluginNode.js";
import { DevWatcher, packPlugin } from "./devWatch.js";
import { DevSources } from "./devSources.js";
import { ArchiveWatcher } from "./archiveWatch.js";
import { changedFiles, isStageCode, isVendorFile, sameRuntime, withDependents } from "./pluginReload.js";
import { GameProbe } from "./gameProbe.js";
import { discover, pruneCacheFor, scanArchive, USER_PLUGINS_DIR } from "./discovery.js";
import { OverrideHub } from "./OverrideHub.js";
import { resolveLoadOrder } from "./resolver.js";
import { PluginState } from "./types.js";
import type { DiscoveredPlugin } from "./types.js";
import { HotkeyRegistry } from "../sdk/hotkeys.js";
import { serializeSchema } from "../sdk/configSchema.js";
import { OVERLAY_FILES_DIR } from "../sdk/overlay.js";
import { resolveInside } from "./pluginFiles.js";
import type { HostState, TeardownReason } from "../sdk/plugin.js";
import { HotkeyInput, type MouseCallback } from "../input/hotkeys.js";
import type { PluginHydration, RuntimeBridge, WsServer } from "../server/WsServer.js";

/**
 * 5.1.0: manifest `apps` and `lifecycle`, `ctx.apps`. 5.4.0: apply.json project ops `put`, `add` and `drop`.
 * 5.5.0: developer mode, with overlay live reload from a source folder and the reload of one plugin.
 */
export const HOST_VERSION = "5.5.0";
const HOST_CONFIG_FILENAME = "fuse_host.json";
/** Who asked for a one-plugin reload: Plugin reload saw the archive, or a dev rebuild in the checkout packed it. */
type ArchiveSource = "watch" | "rebuild";
// Also the action names the app's keybind settings and hotkey_overrides use.
const LOCK_HOTKEY_LABEL = "Toggle Calibrate/Lock";
const INTERACTIVE_HOTKEY_LABEL = "Toggle Interactive";
const CONSOLE_HOTKEY_LABEL = "Open Console";
/** A stage that records a combo and then goes silent does not keep the hotkeys off. */
const CAPTURE_TIMEOUT_MS = 30_000;
/** Unexpected exits allowed within CRASH_WINDOW_MS before a plugin is left stopped. */
const MAX_RESTARTS = 3;
const CRASH_WINDOW_MS = 120_000;
const RESTART_DELAY_MS = 2_000;
const METRICS_EVERY_MS = 1_000;
const SECRET_KEY_RE = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_SECRET_BYTES = 16 * 1024;
const MAX_LINK_LENGTH = 2048;
const LANGUAGE_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const DEFAULT_CDP_PORT = 17503;
const GAME_PORT_NOTICE_ID = "game-port";
const CORES = os.availableParallelism();
/** Resource warnings, once per plugin per session: half a core for 30 s, or 1 GB. */
const HOG_CORE_SHARE = 0.5;
const HOG_CPU_SECONDS = 30;
const HOG_RAM_BYTES = 1024 ** 3;

interface GameInstall {
  /** The App's platform key: "steam" or "wgc". */
  platform: string;
  dir: string;
}

interface GameConfigState {
  port: number;
  enabled: boolean;
  valid: boolean;
  reachable: boolean;
  checkedAt: number;
  /** The game folders the App knows, one per platform. */
  installs: GameInstall[];
  replaysDir: string | null;
  [key: string]: unknown;
}

/** A site, or every subdomain of one. https only, with no port, path or query. */
const FRAME_SOURCE_RE = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function frameSources(raw: unknown, pluginId: string): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    logger.warning(`${pluginId}: manifest 'frames' is not a list - ignored`);
    return [];
  }
  return raw.flatMap((entry) => {
    const source = String(entry).trim().toLowerCase().replace(/\/$/, "");
    if (FRAME_SOURCE_RE.test(source)) return [source];
    logger.warning(`${pluginId}: frames entry '${String(entry)}' ignored - use https://site.net or https://*.site.net`);
    return [];
  });
}

/** `{ steam: "C:\\...", wgc: "" }` from the App; empty and relative folders drop out. */
function parseInstalls(raw: unknown): GameInstall[] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return Object.entries(raw as Record<string, unknown>).flatMap(([platform, dir]) =>
    typeof dir === "string" && path.isAbsolute(dir) ? [{ platform, dir: path.resolve(dir) }] : [],
  );
}

interface HostConfigState {
  enabled_plugins: string[] | null;
  disabled_plugins: string[];
  hotkey_overrides: Record<string, Record<string, string>>;
  /** Plugin -> its override picks (OverrideHub `PickMap` and the older forms that it reads). Key order is pick order. */
  override_picks?: Record<string, unknown>;
  /** Taskbar, console, favorites and window places (AppHub). */
  apps?: unknown;
  [key: string]: unknown;
}

function versionTuple(v: string): number[] {
  const parts = String(v).split(".").map((x) => Number.parseInt(x, 10));
  return parts.some(Number.isNaN) ? [0] : parts;
}

function cmpTuple(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

/** Null when the host satisfies the manifest, otherwise the user-facing reason it doesn't. */
function compatIssue(manifest: Record<string, unknown>, name: string): string | null {
  const minVer = manifest.min_host_version as string | undefined;
  if (!minVer) return null;
  if (cmpTuple(versionTuple(String(minVer)), versionTuple(HOST_VERSION)) > 0) {
    logger.error(`Plugin '${name}' requires host v${minVer} but FUSE is v${HOST_VERSION} - skipping.`);
    return `Requires FUSE runtime v${minVer}, this is v${HOST_VERSION}.`;
  }
  return null;
}

/** Plain https only; throws with the reason otherwise. */
function parseLink(raw: string): URL {
  if (raw.length > MAX_LINK_LENGTH) throw new Error(`links are limited to ${MAX_LINK_LENGTH} characters`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`'${raw.slice(0, 80)}' isn't a valid URL`);
  }
  if (url.protocol !== "https:") throw new Error("only https links can be opened");
  if (url.username || url.password) throw new Error("links can't carry a user name or password");
  return url;
}

/** "ctrl+l" -> "Ctrl+L", matching the app's shortcut hints. */
function formatCombo(combo: string): string {
  return combo
    .split("+")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("+");
}

export class FuseHost implements RuntimeBridge {
  readonly hostVersion = HOST_VERSION;

  readonly hotkeys = new HotkeyRegistry();
  readonly events = new EventBus();
  readonly permissions: PermissionManager;
  private services: ServiceHub;
  private storage = new StorageHub();
  private overrides: OverrideHub;
  private bridge: ElectronBridge;
  private warnedScopes = new Set<string>();
  /** Consecutive seconds each plugin has been over the CPU threshold. */
  private busySeconds = new Map<string, number>();
  private resourceWarned = new Set<string>();
  private stageMeter = new StageMeter();
  private stagePerfWidget = false;
  /** The App asks the stage to show its tour. The App keeps "seen", this only relays it. */
  private stageTour = false;
  /** The stage shows a tour: the first-run one or a replay. */
  private stageTourRunning = false;
  private appLanguage = "en";
  /** What the App last said about coldwar.project, plus what the probe found. */
  private gameConfig: GameConfigState = {
    port: DEFAULT_CDP_PORT,
    enabled: false,
    valid: false,
    reachable: false,
    checkedAt: 0,
    installs: [],
    replaysDir: GAME_REPLAYS_DIR,
  };
  private gameProbe: GameProbe;
  private sendToElectron: ((msg: Record<string, unknown>) => void) | null;
  private overlayHub: OverlayHub;
  private appHub!: AppHub;
  private notificationHub: NotificationHub;
  private audioHub: AudioHub;
  private server: WsServer;
  private input: HotkeyInput;
  private devWatcher: DevWatcher;
  private devSources = new DevSources();
  private archiveWatcher = new ArchiveWatcher(USER_PLUGINS_DIR, (file) => void this.queueArchiveReload(file, "watch"));
  /** One-plugin reloads run one at a time, in the order the builds landed. */
  private archiveReloads: Promise<void> = Promise.resolve();
  /** Builds that landed while the setup walk or a full reload ran. They load when the walk ends. */
  private deferredArchives = new Map<string, ArchiveSource>();
  private fullReloadRunning = false;
  private pluginNode: PluginNode;

  private hostConfig = new ConfigManager(HOST_CONFIG_FILENAME);
  private hostCfgState!: HostConfigState;

  /** Running plugin processes, in load order. */
  private procs = new Map<string, PluginProcess>();
  private pluginStates = new Map<string, PluginState>();
  private discovered = new Map<string, DiscoveredPlugin>();
  /** Unexpected exit times per plugin, for the restart budget. */
  private crashes = new Map<string, number[]>();
  /** Dev rebuilds in progress. `again` is set by a save during the build, so one more build follows. */
  private devBuilds = new Map<string, { again: boolean }>();

  private _state: HostState = "calibrate";
  private lastLockToggle = 0;
  private lastInteractiveToggle = 0;
  private lastTick = performance.now() / 1000;
  private quitting = false;
  private capturingRebind = false;
  private captureTimer: NodeJS.Timeout | null = null;
  /** The stage window has the keyboard (Electron main reports focus and blur). */
  private stageFocused = false;
  private networkNoticeShown = false;

  private mouseSubscribers: MouseCallback[] = [];

  private setupPending: DiscoveredPlugin[] = [];
  private setupActive: DiscoveredPlugin | null = null;
  private autoLockQueue = false;
  // A stage tour comes before the setup walk. The tour teaches calibrate, lock and interactive on its DEMO overlay.
  // A walk under the tour blocks Ctrl+I, and its consent cards and real overlays cover the tour cards.
  private setupHeld = false;
  /** The setup plugin that a tour interrupted. Its walk continues after the tour. */
  private setupResume: DiscoveredPlugin | null = null;
  private setupCalibStage = 1;
  private calibStage = 1;
  private dequeueStarted = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private metricsTimer: NodeJS.Timeout | null = null;
  private lastStateNotice: string | null = null;

  constructor(server: WsServer, send: ((msg: Record<string, unknown>) => void) | null = null) {
    this.server = server;
    this.overlayHub = new OverlayHub(server, this.devSources);
    this.overlayHub.setHotkeyBridge({
      combo: (pluginId, action) => this.hotkeys.listBindings(pluginId).find((b) => b.label === action)?.combo,
      rebind: (pluginId, action, combo) => this.rpcHotkeyRebind({ plugin_id: pluginId, action, combo }).ok === true,
    });
    this.hotkeys.onChange = (owner) => {
      this.overlayHub.refreshKeybinds(owner);
      this.procs.get(owner)?.syncHotkeys();
    };
    this.notificationHub = new NotificationHub(server);
    this.permissions = new PermissionManager(this.notificationHub, send);
    this.permissions.onChange((pluginId) => this.onPermissionsChanged(pluginId));
    this.bridge = new ElectronBridge(send);
    this.sendToElectron = send;
    this.services = new ServiceHub((consumer, service, scope, owner, use) =>
      this.authorizeService(consumer, service, scope, owner, use),
    );
    this.audioHub = new AudioHub(server, (pluginId, rel) => this.overlayHub.resolveAsset(pluginId, rel));
    this.devWatcher = new DevWatcher(server, this.devSources, (pluginId) => void this.devRebuild(pluginId));
    this.input = new HotkeyInput({
      onKey: (mods, key, pressed) => this.onKeyEvent(mods, key, pressed),
      onMouse: (x, y, button, pressed) => this.onMouseEvent(x, y, button, pressed),
    });

    this.pluginNode = resolvePluginNode();
    logger.info(
      `Plugins run on Node ${this.pluginNode.version} (network permission ${this.pluginNode.netFlag ? "enforced" : "NOT enforced"})`,
    );

    const keyboard = this.input.keyboard;
    this.services.provideHost("keyboard", keyboard, {
      reads: { isHeld: "held" },
      methods: ["press", "release", "tap"],
      state: () => ({ held: Object.fromEntries(keyboard.heldKeys().map((k) => [k, true])) }),
    });
    this.services.provideHost("language", { get: () => this.appLanguage }, {
      methods: ["get"],
      state: () => ({ language: this.appLanguage }),
      scopes: { get: "language" },
      stateScope: "language",
    });
    // One owned port for every plugin that talks to the game; no plugin guesses it.
    this.services.provideHost("game_config", { get: () => ({ ...this.gameConfig }) }, {
      methods: ["get"],
      state: () => ({ ...this.gameConfig }),
      scopes: { get: "game_config" },
      stateScope: "game_config",
    });

    this.gameProbe = new GameProbe(this.gameConfig.port, (probe, notice) => this.onProbe(probe, notice));

    this.hostCfgState = this.hostConfig.load<HostConfigState>({
      enabled_plugins: null,
      disabled_plugins: [],
      hotkey_overrides: {},
    });

    this.overrides = new OverrideHub({
      send: (msg) => this.sendToElectron?.(msg),
      gameDir: () => this.gameConfig.installs.find((i) => i.dir)?.dir ?? null,
      contentPatchDirs: () => [path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "coldwar", ".content_patch")],
      isEnabled: (id) => {
        const state = this.pluginStates.get(id);
        return state !== PluginState.DISABLED && state !== PluginState.SKIPPED;
      },
      allowed: (id) => this.permissions.has(id, "game_overrides"),
      picks: () => ({ ...(this.hostCfgState.override_picks ?? {}) }),
      savePicks: (picks) => {
        this.hostCfgState.override_picks = picks;
        this.hostConfig.save(this.hostCfgState as unknown as Record<string, unknown>);
      },
      onChange: (id) => this.onOverridesChanged(id),
    });

    this.appHub = new AppHub({
      plugins: () => this.discovered.values(),
      pluginState: (id) => this.pluginStates.get(id),
      isRunning: (id) => this.procs.has(id),
      ensureRunning: (id) => this.ensureAppRunning(id),
      stopApp: (id) => this.stopAppPlugin(id),
      sendToPlugin: (id, msg) => this.procs.get(id)?.deliver(msg),
      broadcastStage: (msg) => this.server.broadcastStage(msg),
      broadcastOverlay: (msg) => this.server.broadcastOverlay(msg),
      broadcastControl: (msg) => this.server.broadcastControl(msg),
      noteUserAction: (id) => this.permissions.noteUserAction(id),
      setHotkeyCapture: (on) => this.setHotkeyCapture(on),
      notifyError: (title, message) =>
        this.notificationHub.notify("host", { id: `app-error-${title}`, type: "error", title, message, duration: 8000 }),
      hostState: () => this._state,
      consoleHotkey: () => this.hostHotkeys().console,
      hotkeys: this.hotkeys,
      loadState: () => this.hostCfgState.apps,
      saveState: (state) => {
        this.hostCfgState.apps = state;
        this.hostConfig.save(this.hostCfgState as unknown as Record<string, unknown>);
      },
    });

    this.registerGlobalHotkeys();
    this.applyHotkeyOverrides("host");

    // A page loss can mean the game closed or the port moved; ask the port again.
    this.events.subscribe("accessors.disconnected", () => this.gameProbe.recheck(), "core");
    this.events.subscribe("accessors.page_disconnected", () => this.gameProbe.recheck(), "core");

    this.events.subscribe(
      "host_state_changed",
      (p) => {
        this.server.notifyHostStateChanged(String(p.state), Number(p.calib_stage ?? 1));
        this.broadcastPluginList();
        this.notifyStateChange();
      },
      "core",
    );
  }

  // ======================================================================
  // Lifecycle
  // ======================================================================

  async loadPlugins(): Promise<void> {
    const enabled = this.hostCfgState.enabled_plugins;
    const disabledSet = new Set(this.hostCfgState.disabled_plugins ?? []);

    const rawSpecs = await discover((file, reason) =>
      this.notifyLoadError(`archive-${file}`, `${file} couldn't be loaded`, reason),
    );
    this.permissions.resetRegistrations();
    for (const spec of rawSpecs) {
      this.discovered.set(spec.pluginId, spec);
      this.pluginStates.set(spec.pluginId, PluginState.PENDING);
      this.permissions.register(spec);
    }
    void this.overrides.sync(rawSpecs);
    if (!this.pluginNode.netFlag && rawSpecs.some((s) => s.manifest.permissions?.network)) {
      this.notifyNetworkUnenforced();
    }

    const eligible: DiscoveredPlugin[] = [];
    for (const spec of rawSpecs) {
      if (enabled !== null && !enabled.includes(spec.pluginId)) {
        logger.info(`Plugin excluded by enabled_plugins list: ${spec.name}`);
        this.pluginStates.set(spec.pluginId, PluginState.DISABLED);
        continue;
      }
      if (disabledSet.has(spec.pluginId)) {
        logger.info(`Plugin disabled: ${spec.name}`);
        this.pluginStates.set(spec.pluginId, PluginState.DISABLED);
        continue;
      }
      const incompatible = compatIssue(spec.manifest, spec.name);
      if (incompatible) {
        this.pluginStates.set(spec.pluginId, PluginState.SKIPPED);
        this.notifyLoadError(spec.pluginId, `${spec.name} skipped`, incompatible);
        continue;
      }
      eligible.push(spec);
    }

    const ordered = resolveLoadOrder(eligible, (spec, reason) =>
      this.notifyLoadError(spec.pluginId, `${spec.name} skipped`, reason),
    );
    const orderedIds = new Set(ordered.map((s) => s.pluginId));
    for (const spec of eligible) {
      if (!orderedIds.has(spec.pluginId)) this.pluginStates.set(spec.pluginId, PluginState.SKIPPED);
    }
    // Asset roots are known at discovery: the launcher needs them before an app
    // plugin's first window starts its process.
    this.overlayHub.clearPackages();
    for (const spec of ordered) this.overlayHub.registerPackage(spec.pluginId, `${spec.packageRoot}/assets`, spec.packageRoot);
    // Plugins with no process serve overlay files too (UI libraries, app plugins before their first window).
    this.devSources.rescan();
    this.devWatcher.sync(ordered.map((s) => s.pluginId));
    this.setupPending = [...ordered];
    this.publishFrames();
    this.appHub.sync();
  }

  /** The sites enabled plugins declared in `frames`. Electron lets the stage show only these in an iframe. */
  private publishFrames(): void {
    const sources = new Set<string>();
    for (const [pluginId, spec] of this.discovered) {
      const state = this.pluginStates.get(pluginId);
      if (state === PluginState.DISABLED || state === PluginState.SKIPPED) continue;
      for (const source of frameSources(spec.manifest.frames, pluginId)) sources.add(source);
    }
    this.sendToElectron?.({ type: "stage:frames", sources: [...sources] });
  }

  private async instantiate(spec: DiscoveredPlugin): Promise<void> {
    if (this.procs.has(spec.pluginId)) return;
    const pluginLogger = logger.bind(spec.pluginId);
    const cfg = new PluginConfig(spec.pluginId);
    cfg.defaults(spec.manifest.default_config ?? {});

    const overlays = this.overlayHub.registerPlugin(spec.pluginId, `${spec.packageRoot}/assets`, spec.packageRoot, cfg);
    this.devWatcher.watch(spec.pluginId);

    const proc = new PluginProcess(
      spec,
      {
        node: this.pluginNode,
        config: cfg,
        overlays,
        apps: this.appHub.scoped(spec.pluginId),
        hotkeys: this.hotkeys,
        hotkeyOverride: (label, action) => {
          const saved = this.hostCfgState.hotkey_overrides?.[spec.pluginId] ?? {};
          // a manifest-name entry comes from a rebind while the plugin was not running: newer than a label entry
          return (action ? saved[action] : undefined) ?? saved[label];
        },
        events: this.events,
        notifications: this.notificationHub.scoped(spec.pluginId),
        audio: this.hostAudio(spec.pluginId),
        permissions: this.permissions,
        services: this.services,
        gameReadPaths: () => this.gameReadPaths(),
        filesDir: path.join(PLUGIN_FILES_DIR, spec.pluginId),
        storage: (op, collection, args) => this.brokerStorage(spec.pluginId, op, collection, args),
        secrets: (op, key, value) => this.brokerSecrets(spec.pluginId, op, key, value),
        overrides: (op, args) => this.brokerOverrides(spec.pluginId, op, args),
        overridesSnapshot: () => this.overrides.snapshot(spec.pluginId),
        openLink: (url) => this.openLink(spec.pluginId, url),
        broadcast: (message) => this.server.broadcastControl(message),
        onUnexpectedExit: (p, detail) => this.onPluginExited(p, detail),
      },
      this._state,
    );

    this.pluginStates.set(spec.pluginId, PluginState.LOADING);
    this.notifyPluginStatusChanged(spec.pluginId, PluginState.LOADING);
    try {
      await proc.start();
      spec.requiresCalibration = proc.requiresCalibration;
      spec.calibrationStages = proc.calibrationStages;
      await proc.setup();
    } catch (e) {
      pluginLogger.exception("setup failed", e);
      this.notifyLoadError(spec.pluginId, `${spec.name} failed to start`, e);
      proc.kill();
      this.pluginStates.set(spec.pluginId, PluginState.ERROR);
      this.releasePlugin(spec.pluginId);
      this.notifyPluginStatusChanged(spec.pluginId, PluginState.ERROR);
      return;
    }

    this.pluginStates.set(spec.pluginId, PluginState.ACTIVE);
    this.procs.set(spec.pluginId, proc);
    pluginLogger.info(`Loaded v${spec.version} in process ${proc.pid ?? "?"}${proc.sandboxed ? "" : " (not sandboxed)"}`);
    this.notifyPluginRegistered(spec, PluginState.ACTIVE);
    this.appHub.onPluginStarted(spec.pluginId);
  }

  /** Start the process of a plugin for one of its app windows. */
  private async ensureAppRunning(pluginId: string): Promise<void> {
    if (this.procs.has(pluginId)) return;
    const spec = this.discovered.get(pluginId);
    const state = this.pluginStates.get(pluginId);
    if (!spec) throw new Error(`there is no plugin '${pluginId}'`);
    if (state === PluginState.DISABLED || state === PluginState.SKIPPED) throw new Error(`${spec.name} is off`);
    if (state === PluginState.PENDING || state === PluginState.LOADING) throw new Error(`${spec.name} is still starting`);
    // A user launch gets a fresh restart budget.
    this.crashes.delete(pluginId);
    await this.permissions.ensureConsent(pluginId);
    await this.instantiate(spec);
    const proc = this.procs.get(pluginId);
    if (!proc) throw new Error(`${spec.name} did not start`);
    this.enterCurrentState(proc);
    this.notifyPluginStatusChanged(pluginId, PluginState.ACTIVE);
  }

  /** The last window of an app-only plugin closed: its process stops, and it waits for the next launch. */
  private async stopAppPlugin(pluginId: string): Promise<void> {
    const proc = this.procs.get(pluginId);
    if (!proc || this.discovered.get(pluginId)?.lifecycle !== "app") return;
    this.procs.delete(pluginId);
    await proc.teardown("app_closed");
    this.releasePlugin(pluginId);
    // A disable during the teardown wins.
    if (this.pluginStates.get(pluginId) === PluginState.ACTIVE) this.pluginStates.set(pluginId, PluginState.IDLE);
    this.notifyPluginStatusChanged(pluginId, this.pluginStates.get(pluginId) ?? PluginState.IDLE);
    logger.info(`Plugin '${pluginId}' stopped: its last app window closed.`);
  }

  /** An app-only plugin waits for its first window with no process. */
  private idleAppPlugin(spec: DiscoveredPlugin): void {
    this.pluginStates.set(spec.pluginId, PluginState.IDLE);
    logger.info(`App plugin ${spec.name} [${spec.pluginId}] v${spec.version} waits for its first window`);
    this.notifyPluginRegistered(spec, PluginState.IDLE);
    this.appHub.sync();
    // A reload keeps the open windows: their plugin starts again.
    if (this.appHub.windowCount(spec.pluginId)) {
      this.ensureAppRunning(spec.pluginId).catch((e) => logger.warning(`${spec.pluginId}: did not restart for its windows: ${String(e)}`));
    }
  }

  /** `ctx.audio` for one plugin, refused unless it declared the `audio` scope. */
  private hostAudio(pluginId: string): HostAudio {
    const allowed = (): boolean => this.permissions.check(pluginId, "audio");
    return {
      preload: (assets) => {
        if (allowed()) this.audioHub.preload(pluginId, assets);
      },
      play: (asset, opts, id) => {
        if (allowed()) this.audioHub.play(pluginId, asset, opts, id);
      },
      stop: (id) => this.audioHub.stop(pluginId, id),
      stopAll: () => this.audioHub.stopAll(pluginId),
    };
  }

  /** Stage-side resources a plugin leaves behind when its process stops. */
  private releasePlugin(pluginId: string): void {
    this.overlayHub.removePlugin(pluginId);
    this.audioHub.removePlugin(pluginId);
    this.storage.close(pluginId);
  }

  // ======================================================================
  // Brokered services: storage, secrets, links
  // ======================================================================

  /** Messages from Electron main: answers to bridge requests, link callbacks, permission decisions. */
  onElectronMessage(msg: Record<string, unknown>): void {
    if (this.bridge.onMessage(msg)) return;
    if (msg.type === "stage:processes") {
      // Ids still in flight when the widget was turned off don't reopen anything.
      if (this.stagePerfWidget) this.stageMeter.setProcesses(Number(msg.rendererPid) || 0, Number(msg.gpuPid) || 0);
      return;
    }
    if (msg.type === "overrides:status") {
      this.overrides.onMainStatus(msg);
      return;
    }
    if (msg.type === "overrides:recheck") {
      void this.overrides.recompute();
      return;
    }
    if (msg.type === "stage:focus") {
      this.stageFocused = msg.focused === true;
      if (!this.stageFocused) this.setHotkeyCapture(false);
      return;
    }
    if (msg.type === "links:callback") {
      const pluginId = String(msg.pluginId ?? "");
      const proc = this.procs.get(pluginId);
      if (proc) proc.linkCallback(String(msg.url ?? ""));
      else logger.warning(`links: a callback for '${pluginId}', which isn't running - dropped`);
      return;
    }
    this.permissions.onMessage(msg);
  }

  private authorizeService(consumerId: string, service: string, scope: string, owner: string, use: "read" | "call"): boolean {
    // Every plugin reads every service's state at start, so only a call counts as undeclared use.
    if (owner === "host") return use === "call" ? this.permissions.check(consumerId, scope) : this.permissions.has(consumerId, scope);
    const id = `${service}.${scope}`;
    if (!this.permissions.isServiceScope(id, owner)) {
      if (!this.warnedScopes.has(id)) {
        this.warnedScopes.add(id);
        logger.warning(`services: '${owner}' guards '${service}' with '${id}', which its manifest doesn't declare - refused`);
      }
      return false;
    }
    return this.permissions.check(consumerId, id);
  }

  private async brokerStorage(pluginId: string, op: string, collection: string, args: unknown[]): Promise<unknown> {
    if (!this.permissions.check(pluginId, "storage")) throw new Error("storage needs the 'storage' permission");
    return this.storage.handle(pluginId, op, collection, args);
  }

  private async brokerSecrets(pluginId: string, op: string, key: unknown, value: unknown): Promise<unknown> {
    if (!this.permissions.check(pluginId, "secrets")) throw new Error("secrets need the 'secrets' permission");
    if (!["get", "set", "delete", "has"].includes(op)) throw new Error(`unknown secrets operation '${op}'`);
    if (typeof key !== "string" || !SECRET_KEY_RE.test(key)) {
      throw new Error("secret keys are 1-128 letters, digits, '.', '_' or '-'");
    }
    if (op === "set") {
      if (typeof value !== "string") throw new Error("secret values must be strings");
      if (Buffer.byteLength(value, "utf8") > MAX_SECRET_BYTES) {
        throw new Error(`secret values are limited to ${MAX_SECRET_BYTES} bytes`);
      }
    }
    return this.bridge.request("secrets", { op, pluginId, key, ...(op === "set" ? { value } : {}) });
  }

  /** Invalid links throw; a valid one without a recent user action returns false. */
  /** `ctx.overrides.select` and `ctx.overrides.pick` from the plugin's process. */
  private async brokerOverrides(pluginId: string, op: string, args: unknown[]): Promise<unknown> {
    if (op !== "select" && op !== "pick") throw new Error(`unknown overrides operation '${op}'`);
    if (!this.permissions.check(pluginId, "game_overrides")) throw new Error("overrides need the 'game_overrides' permission");
    if (op === "pick") return (await this.overrides.pick(pluginId, String(args[0] ?? ""), args[1] === true)).picks;
    return this.overrides.select(pluginId, args[0] === null || args[0] === undefined ? null : String(args[0]));
  }

  /** An override-only plugin has no process: it is active once it is on and its scopes are answered. */
  private activateOverrideOnly(spec: DiscoveredPlugin): void {
    this.pluginStates.set(spec.pluginId, PluginState.ACTIVE);
    logger.info(`Loaded override-only plugin ${spec.name} [${spec.pluginId}] v${spec.version}`);
    this.notifyPluginRegistered(spec, PluginState.ACTIVE);
    void this.overrides.recompute();
  }

  /** The override part of a plugin changed: its process, the App and the stage hear it. */
  private onOverridesChanged(pluginId: string): void {
    const snapshot = this.overrides.snapshot(pluginId);
    this.procs.get(pluginId)?.pushOverrides(snapshot);
    this.server.broadcastControl({ type: "plugin:overrides", plugin_id: pluginId, overrides: snapshot });
    this.broadcastPluginList();
  }

  private async openLink(pluginId: string, url: string): Promise<boolean> {
    const target = parseLink(url);
    if (!this.permissions.consumeUserAction(pluginId)) {
      logger.warning(`links: ${pluginId} tried to open ${target.host} without a user action - ignored`);
      return false;
    }
    await this.bridge.request("links:open", { pluginId, url: target.href });
    const name = this.discovered.get(pluginId)?.name ?? pluginId;
    this.notificationHub.notify("host", {
      id: `link-${pluginId}`,
      type: "info",
      icon: "external",
      title: `${name} opened a page`,
      message: `${target.host} is open in your browser.`,
      duration: 5000,
    });
    return true;
  }

  /** Per-plugin process resources for the stage's info bars, and the resource warnings. */
  private broadcastMetrics(): void {
    const metrics: Record<string, ProcessMetrics> = {};
    for (const [pluginId, proc] of this.procs) {
      if (!proc.metrics) continue;
      // Disk is the plugin's, not its process's, so it is joined on here rather
      // than measured with RAM and CPU.
      const disk = this.storage.usage(pluginId);
      metrics[pluginId] = disk
        ? { ...proc.metrics, storage: disk.bytes, storageLimit: disk.limit }
        : proc.metrics;
      this.watchResources(proc);
    }
    if (this.server.hasOverlayClient()) this.server.broadcastOverlay({ type: "plugin:metrics", metrics });
    // Sampled only while someone can see it.
    if (this.stagePerfWidget && this.server.hasOverlayClient()) {
      const stage = this.stageMeter.sample();
      if (stage) this.server.broadcastStage({ type: "stage:metrics", ...stage });
    }
  }

  /** Warns, never stops: a plugin can be busy for a good reason. */
  private watchResources(proc: PluginProcess): void {
    const m = proc.metrics;
    if (!m) return;
    const busy = m.cpu !== null && m.cpu >= (HOG_CORE_SHARE * 100) / CORES;
    const seconds = busy ? (this.busySeconds.get(proc.pluginId) ?? 0) + METRICS_EVERY_MS / 1000 : 0;
    this.busySeconds.set(proc.pluginId, seconds);
    const name = proc.spec.name;
    if (seconds >= HOG_CPU_SECONDS && m.cpu !== null) {
      this.warnResources(proc, "cpu", `${name} is using a lot of CPU`, `About ${Math.round(m.cpu * CORES)}% of one core for ${HOG_CPU_SECONDS} seconds. If your game stutters, disable it in the App.`);
    }
    if (m.ram >= HOG_RAM_BYTES) {
      this.warnResources(proc, "memory", `${name} is using a lot of memory`, `${(m.ram / 1024 ** 3).toFixed(1)} GB. If your PC slows down, disable it in the App.`);
    }
  }

  private warnResources(proc: PluginProcess, kind: "cpu" | "memory", title: string, message: string): void {
    const key = `${proc.pluginId}:${kind}`;
    if (this.resourceWarned.has(key)) return;
    this.resourceWarned.add(key);
    logger.warning(`${proc.pluginId}: ${title}. ${message}`);
    this.notificationHub.notify("host", { id: `resources-${key}`, type: "warning", icon: kind, title, message, duration: 10_000 });
  }

  async reloadPlugins(): Promise<void> {
    // A one-plugin reload that runs now finishes first, because both replace processes and cache folders.
    await this.archiveReloads;
    await this.fullReload();
  }

  private async fullReload(): Promise<void> {
    this.fullReloadRunning = true;
    try {
      await this.reloadAll();
    } finally {
      this.fullReloadRunning = false;
    }
  }

  private async reloadAll(): Promise<void> {
    logger.info("FUSE: hot-reloading plugins...");
    this.setupPending = [];
    this.setupActive = null;
    // The reload replaces the process. The new queue runs in auto-lock mode and never walks this plugin.
    this.setupResume = null;

    // No process runs from the teardown to the next start, and the App only edits the config of a plugin it sees as active.
    const before = new Set(this.discovered.keys());
    for (const [pluginId, state] of this.pluginStates) {
      if (state === PluginState.DISABLED || state === PluginState.SKIPPED) continue;
      this.pluginStates.set(pluginId, PluginState.PENDING);
      this.server.broadcastControl({ type: "plugin:status_changed", plugin_id: pluginId, status: PluginState.PENDING.valueOf() });
    }

    await this.stopAll("restart");
    this.pluginStates.clear();
    this.discovered.clear();

    this._state = "locked";
    this.autoLockQueue = true;
    await this.permissions.waitForDecisions(3000);
    await this.loadPlugins();
    for (const pluginId of before) {
      if (!this.discovered.has(pluginId)) this.server.broadcastControl({ type: "plugin:deregistered", plugin_id: pluginId });
    }
    for (const [pluginId, state] of this.pluginStates) {
      this.server.broadcastControl({ type: "plugin:status_changed", plugin_id: pluginId, status: state.valueOf() });
    }
    this.broadcastPluginList();
    setImmediate(() => void this.dequeueNextPlugin());
    logger.info("FUSE: plugin reload queued.");
  }

  /** Tear every plugin down, consumers before the providers they call. */
  private async stopAll(reason: TeardownReason): Promise<void> {
    const procs = [...this.procs.values()].reverse();
    this.procs.clear();
    for (const proc of procs) {
      await proc.teardown(reason);
      this.releasePlugin(proc.pluginId);
      this.appHub.onPluginStopped(proc.pluginId, false);
    }
  }

  beginPluginInit(): void {
    if (this.dequeueStarted) return;
    this.dequeueStarted = true;
    setImmediate(() => void this.dequeueNextPlugin());
  }

  /** Launch straight to locked, skipping every plugin's calibration walk (Ctrl+L until locked). */
  setAutoLockOnStart(on: boolean): void {
    if (this.dequeueStarted) return;
    this.autoLockQueue = on;
    if (on) this._state = "locked";
  }

  /** The App's first `stage.setTour` comes after the queue starts, so the spawn gives the first-run request. */
  setStageTourOnStart(on: boolean): void {
    this.stageTour = on;
  }

  private tourHoldsSetup(): boolean {
    return this.stageTour || this.stageTourRunning;
  }

  /** Call after each change to `stageTour` or `stageTourRunning`. */
  private syncSetupHold(): void {
    if (this.tourHoldsSetup()) {
      this.pauseSetupWalk();
      return;
    }
    if (!this.setupHeld) return;
    this.setupHeld = false;

    // The walk calibrates one plugin at a time, so every other plugin locks.
    if (this._state !== "locked") {
      this._state = "locked";
      this.calibStage = 1;
      this.syncStates();
      for (const proc of this.procs.values()) proc.enterLocked();
    }
    const spec = this.setupResume;
    this.setupResume = null;
    const proc = spec ? this.procs.get(spec.pluginId) : undefined;
    if (spec && proc && this.pluginStates.get(spec.pluginId) === PluginState.ACTIVE) this.beginSetup(spec, proc);
    else setImmediate(() => void this.dequeueNextPlugin());
  }

  /**
   * A queue between plugins stops at its next step by itself. A plugin in setup goes back to the normal mode, so that
   * Ctrl+L and Ctrl+I act on all plugins during the tour.
   */
  private pauseSetupWalk(): void {
    const spec = this.setupActive;
    if (!spec) return;
    this.setupActive = null;
    this.setupResume = spec;
    this.setupHeld = true;
    this.calibStage = 1;
    for (const proc of this.procs.values()) this.enterCurrentState(proc);
    // No host_state_changed event, because its toast covers the tour card. The reset lets the toast show at the resume.
    this.lastStateNotice = null;
    this.server.notifyHostStateChanged(this._state, this.calibStage);
    this.broadcastPluginList();
  }

  private async dequeueNextPlugin(): Promise<void> {
    this.setupActive = null;
    // The empty queue waits too. Its final lock cancels a tour step that accepts only calibrate.
    if (this.tourHoldsSetup()) {
      this.setupHeld = true;
      return;
    }

    if (!this.setupPending.length) {
      logger.info("All plugins initialized.");
      this.autoLockQueue = false;
      this._state = "locked";
      this.calibStage = 1;
      this.syncStates();
      this.events.emit("host_state_changed", { state: this._state, calib_stage: 1 });
      this.events.emit("host_ready", {});
      this.flushDeferredArchives();
      return;
    }

    const spec = this.setupPending.shift()!;
    if (spec.lifecycle === "app") {
      // No process and no consent until its first window.
      this.idleAppPlugin(spec);
      setImmediate(() => void this.dequeueNextPlugin());
      return;
    }
    this._state = this.autoLockQueue ? "locked" : "calibrate";
    await this.permissions.ensureConsent(spec.pluginId);
    if (!spec.hasRuntime) {
      this.activateOverrideOnly(spec);
      setImmediate(() => void this.dequeueNextPlugin());
      return;
    }
    await this.instantiate(spec);

    const proc = this.procs.get(spec.pluginId);
    if (!proc || this.pluginStates.get(spec.pluginId) !== PluginState.ACTIVE) {
      setImmediate(() => void this.dequeueNextPlugin());
      return;
    }

    if (this.autoLockQueue) {
      proc.setState("locked");
      proc.enterLocked();
      this.events.emit("host_state_changed", { state: this._state, calib_stage: 1 });
      setImmediate(() => void this.dequeueNextPlugin());
      return;
    }

    this.beginSetup(spec, proc);
  }

  private beginSetup(spec: DiscoveredPlugin, proc: PluginProcess): void {
    // A tour that started while the plugin loaded holds its walk.
    if (this.tourHoldsSetup()) {
      this.setupResume = spec;
      this.setupHeld = true;
      this.enterCurrentState(proc);
      return;
    }

    this._state = "calibrate";
    this.setupActive = spec;
    this.setupCalibStage = 1;
    proc.setState("calibrate");
    proc.enterCalibrate(1);

    if (!proc.requiresCalibration) {
      proc.enterLocked();
      proc.setState("locked");
      this.setupActive = null;
      setImmediate(() => void this.dequeueNextPlugin());
      return;
    }

    this.events.emit("host_state_changed", { state: this._state, calib_stage: this.setupCalibStage });
  }

  /** The host's own saved rebinds. A plugin's saved rebinds apply when it registers each hotkey (PluginProcess). */
  private applyHotkeyOverrides(onlyOwner: "host"): void {
    const overrides = this.hostCfgState.hotkey_overrides ?? {};
    for (const [pluginId, bindings] of Object.entries(overrides)) {
      if (pluginId !== onlyOwner) continue;
      for (const [action, newCombo] of Object.entries(bindings)) {
        const current = this.hotkeys.listBindings(pluginId).find((b) => b.label === action);
        if (!current) {
          logger.warning(`hotkey_overrides: action '${action}' not found for '${pluginId}' - skipped.`);
          continue;
        }
        if (current.combo === newCombo) continue;
        if (this.hotkeys.reregister(current.mods, current.key, newCombo)) {
          logger.info(`Applied hotkey override: ${pluginId}/${action} => '${newCombo}'`);
        } else {
          logger.warning(`hotkey_overrides: rebind conflict for ${pluginId}/${action}`);
        }
      }
    }
  }

  // ======================================================================
  // Public plugin management
  // ======================================================================

  setOverlaysVisible(visible: boolean): void {
    // The game lost focus: no held combo outlives it.
    if (!visible) this.hotkeys.releaseAll();
    for (const proc of this.procs.values()) proc.setOverlayVisible(visible);
  }

  async disablePlugin(pluginId: string): Promise<void> {
    const disabled = [...(this.hostCfgState.disabled_plugins ?? [])];
    if (!disabled.includes(pluginId)) {
      disabled.push(pluginId);
      this.hostCfgState.disabled_plugins = disabled;
      this.hostConfig.save(this.hostCfgState as unknown as Record<string, unknown>);
    }
    this.pluginStates.set(pluginId, PluginState.DISABLED);
    this.appHub.onPluginDisabled(pluginId);
    this.appHub.sync();
    this.notifyPluginStatusChanged(pluginId, PluginState.DISABLED);
    this.publishFrames();
    // A plugin that is off keeps nothing in the game files.
    void this.overrides.recompute();

    const proc = this.procs.get(pluginId);
    if (!proc) return;
    this.procs.delete(pluginId);
    await proc.teardown("disable");
    this.releasePlugin(pluginId);
    logger.info(`Plugin '${pluginId}' disabled and torn down.`);
  }

  async enablePlugin(pluginId: string): Promise<void> {
    const disabled = [...(this.hostCfgState.disabled_plugins ?? [])];
    const idx = disabled.indexOf(pluginId);
    if (idx >= 0) {
      disabled.splice(idx, 1);
      this.hostCfgState.disabled_plugins = disabled;
      this.hostConfig.save(this.hostCfgState as unknown as Record<string, unknown>);
    }
    if (this.pluginStates.get(pluginId) === PluginState.ACTIVE) return;

    const spec = this.discovered.get(pluginId);
    if (!spec) {
      logger.warning(`enablePlugin: '${pluginId}' not in discovered set.`);
      return;
    }
    this.crashes.delete(pluginId);
    if (spec.lifecycle === "app") {
      if (this.pluginStates.get(pluginId) === PluginState.IDLE) return;
      this.idleAppPlugin(spec);
      this.publishFrames();
      this.notifyPluginStatusChanged(pluginId, PluginState.IDLE);
      return;
    }
    await this.permissions.ensureConsent(pluginId);
    if (!spec.hasRuntime) {
      this.activateOverrideOnly(spec);
      this.publishFrames();
      this.notifyPluginStatusChanged(pluginId, PluginState.ACTIVE);
      return;
    }
    await this.instantiate(spec);
    this.publishFrames();
    this.appHub.sync();
    void this.overrides.recompute();
    const proc = this.procs.get(pluginId);
    if (!proc) return;
    this.enterCurrentState(proc);
    logger.info(`Plugin '${pluginId}' enabled at runtime (state=${this._state}).`);
    this.notifyPluginStatusChanged(pluginId, PluginState.ACTIVE);
  }

  /** Bring a plugin that started outside the setup queue into the host's current state. */
  private enterCurrentState(proc: PluginProcess): void {
    proc.setState(this._state);
    if (this._state === "locked") proc.enterLocked();
    else if (this._state === "interactive") proc.enterInteractive();
    else proc.enterCalibrate(this.calibStage);
  }

  private async restartPlugin(pluginId: string): Promise<void> {
    if (this.quitting || this.procs.has(pluginId)) return;
    if ((this.hostCfgState.disabled_plugins ?? []).includes(pluginId)) return;
    const spec = this.discovered.get(pluginId);
    if (!spec) return;
    await this.permissions.ensureConsent(pluginId);
    await this.instantiate(spec);
    const proc = this.procs.get(pluginId);
    if (!proc) return;
    this.enterCurrentState(proc);
    this.notifyPluginStatusChanged(pluginId, PluginState.ACTIVE);
  }

  private onPluginExited(proc: PluginProcess, detail: string): void {
    const { pluginId, spec } = proc;
    if (this.procs.get(pluginId) !== proc) return;
    this.procs.delete(pluginId);
    this.releasePlugin(pluginId);
    this.pluginStates.set(pluginId, PluginState.ERROR);
    this.appHub.onPluginStopped(pluginId, true);
    this.notifyPluginStatusChanged(pluginId, PluginState.ERROR);
    if (this.setupActive?.pluginId === pluginId) {
      this.setupActive = null;
      setImmediate(() => void this.dequeueNextPlugin());
    }
    if (this.quitting) return;
    // An app-only plugin restarts from its window's Restart button, not on its own.
    if (spec.lifecycle === "app") {
      this.notificationHub.notify("host", {
        id: `plugin-restart-${pluginId}`,
        type: "warning",
        title: `${spec.name} stopped unexpectedly`,
        message: `Its windows can restart it (${detail}).`,
        duration: 6000,
      });
      return;
    }

    const now = Date.now();
    const recent = (this.crashes.get(pluginId) ?? []).filter((t) => now - t < CRASH_WINDOW_MS);
    recent.push(now);
    this.crashes.set(pluginId, recent);
    if (recent.length > MAX_RESTARTS) {
      this.notifyLoadError(
        pluginId,
        `${spec.name} stopped`,
        `It exited ${recent.length} times in ${CRASH_WINDOW_MS / 60_000} minutes (${detail}). Re-enable it to try again.`,
      );
      return;
    }
    this.notificationHub.notify("host", {
      id: `plugin-restart-${pluginId}`,
      type: "warning",
      title: `${spec.name} stopped unexpectedly`,
      message: `Restarting it (${detail}).`,
      duration: 6000,
    });
    setTimeout(() => void this.restartPlugin(pluginId), RESTART_DELAY_MS * recent.length);
  }

  private onPermissionsChanged(pluginId: string): void {
    this.broadcastPluginList();
    this.server.broadcastControl({ type: "plugin:permissions", plugin_id: pluginId, permissions: this.permissions.summary(pluginId) });
    if (this.overrides.has(pluginId)) void this.overrides.recompute();
    const proc = this.procs.get(pluginId);
    if (!proc) return;
    // Process-kind scopes are spawn flags: a different answer needs a new process.
    if (proc.grantsChanged) {
      logger.info(`${pluginId}: a process permission changed - restarting its process`);
      void this.restartForPermissions(proc);
      return;
    }
    proc.pushPermissions();
    this.services.refresh(proc);
  }

  /** A moved game folder changes the `game_files` flags. */
  private restartForGameFolders(): void {
    for (const proc of this.procs.values()) {
      if (!proc.grantsChanged) continue;
      logger.info(`${proc.pluginId}: the game folders changed - restarting its process`);
      void this.restartForPermissions(proc);
    }
  }

  private gameReadPaths(): string[] {
    // The whole game folder
    const paths = this.gameConfig.installs.map((i) => i.dir);
    return this.gameConfig.replaysDir ? [this.gameConfig.replaysDir, ...paths] : paths;
  }

  private async restartForPermissions(proc: PluginProcess): Promise<void> {
    if (this.procs.get(proc.pluginId) !== proc) return;
    this.procs.delete(proc.pluginId);
    await proc.teardown("restart");
    this.releasePlugin(proc.pluginId);
    this.appHub.onPluginStopped(proc.pluginId, false);
    await this.restartPlugin(proc.pluginId);
  }

  /**
   * Dev: a code file of a plugin in the FUSE checkout changed. Repack the plugin, then load the new archive as Plugin
   * reload does: the plugin and its dependents start again, and the other plugins keep running, with their state.
   */
  private async devRebuild(pluginId: string): Promise<void> {
    const build = this.devBuilds.get(pluginId);
    if (build) {
      build.again = true;
      return;
    }
    const job = { again: false };
    this.devBuilds.set(pluginId, job);
    try {
      do {
        job.again = false;
        const dir = this.devSources.checkoutDir(pluginId);
        if (!dir) return;
        const started = performance.now();
        const packed = await packPlugin(dir);
        if (this.quitting) return;
        if (!packed.file) {
          logger.error(`dev rebuild: ${pluginId} failed to pack\n${packed.output}`);
          // esbuild puts the file, line and message of an error on the last line that holds "ERROR".
          const lines = packed.output.split("\n").map((l) => l.trim()).filter(Boolean);
          const reason = lines.findLast((l) => l.includes("ERROR")) ?? lines.at(-1) ?? "The App console gives the reason.";
          this.notifyLoadError(`dev-${pluginId}`, `${pluginId} failed to build`, reason);
          continue;
        }
        this.notificationHub.dismiss("host", `load-error-dev-${pluginId}`);
        logger.info(`dev rebuild: ${pluginId} packed in ${Math.round(performance.now() - started)} ms`);
        // Plugin reload can see the same archive. The shared queue loads it once, because the second scan finds no change.
        await this.queueArchiveReload(packed.file, "rebuild");
        // A code save can change a file that the overlays read too, such as a .json file in assets.
        this.devWatcher.reloadOverlays(pluginId);
      } while (job.again && !this.quitting);
    } finally {
      this.devBuilds.delete(pluginId);
    }
  }

  // ======================================================================
  // Developer mode
  // ======================================================================

  /** The App's Developer settings: overlay live reload from a source folder, and plugin reload from the plugins folder. */
  rpcDevSetMode(params: Record<string, unknown>): Record<string, unknown> {
    const overlayReload = params.overlayReload === true;
    const raw = typeof params.sourceDir === "string" ? params.sourceDir.trim() : "";
    // A relative folder resolves against the working folder of the runtime, which the user does not see.
    const sourceDir = raw && path.isAbsolute(raw) ? path.resolve(raw) : "";
    if (this.devSources.configure(overlayReload, sourceDir)) {
      this.devWatcher.sync(this.livePluginIds());
      // Overlays load again, from the source folder or back from the archive.
      this.server.broadcastOverlay({ type: "overlay:reload", rev: Date.now() });
      const found = this.devSources.settingIds();
      logger.info(
        overlayReload && sourceDir
          ? `dev mode: overlay live reload from ${sourceDir} (${found.length ? found.join(", ") : "no plugin folder"})`
          : "dev mode: overlay live reload is off",
      );
    }
    const pluginReload = params.pluginReload === true;
    if (pluginReload) this.archiveWatcher.start();
    else this.archiveWatcher.stop();
    return { ok: true, overlayReload, sourceDir, pluginReload, plugins: this.devSources.settingIds() };
  }

  /** The plugins that are on. Their package roots are registered with the overlay hub. */
  private livePluginIds(): string[] {
    return [...this.discovered.keys()].filter((id) => {
      const state = this.pluginStates.get(id);
      return state !== PluginState.DISABLED && state !== PluginState.SKIPPED;
    });
  }

  private queueArchiveReload(file: string, source: ArchiveSource): Promise<void> {
    this.archiveReloads = this.archiveReloads
      .then(() => this.reloadArchive(file, source))
      .catch((e) => logger.exception(`plugin reload: ${path.basename(file)} failed`, e));
    return this.archiveReloads;
  }

  private flushDeferredArchives(): void {
    const files = [...this.deferredArchives];
    this.deferredArchives.clear();
    for (const [file, source] of files) void this.queueArchiveReload(file, source);
  }

  /** The setup walk and a full reload own every process, so a one-plugin reload waits for them. */
  private setupBusy(): boolean {
    return (
      this.fullReloadRunning ||
      !this.dequeueStarted ||
      this.setupActive !== null ||
      this.setupPending.length > 0 ||
      this.setupHeld
    );
  }

  /** A build wrote `file` to the plugins folder. A dev rebuild loads its archive also when Plugin reload is off. */
  private async reloadArchive(file: string, source: ArchiveSource): Promise<void> {
    if (this.quitting || (source === "watch" && !this.archiveWatcher.running)) return;
    if (this.setupBusy()) {
      if (this.deferredArchives.get(file) !== "rebuild") this.deferredArchives.set(file, source);
      logger.info(`plugin reload: ${path.basename(file)} waits until plugin setup ends`);
      return;
    }
    const spec = await scanArchive(file, (name, reason) =>
      this.notifyLoadError(`archive-${name}`, `${name} couldn't be loaded`, reason),
    );
    if (!spec) return;
    const prev = this.discovered.get(spec.pluginId);
    if (!prev) {
      logger.info(`plugin reload: ${spec.pluginId} is a new plugin, so all plugins reload`);
      await this.fullReload();
      return;
    }
    if (prev.checksum === spec.checksum) return;

    const changed = changedFiles(prev.packageRoot, spec.packageRoot);
    if (sameRuntime(prev, spec) && changed.every(isStageCode)) this.reloadStageFiles(prev, spec, changed);
    else await this.reloadPluginTree(prev, spec);
    this.pruneArchiveCache(spec.pluginId);
  }

  /** Only overlay code changed: the stage loads the new files, and the plugin process keeps running. */
  private reloadStageFiles(prev: DiscoveredPlugin, spec: DiscoveredPlugin, changed: string[]): void {
    const id = spec.pluginId;
    // The process reports these when it starts. The process that reported them still runs.
    spec.requiresCalibration = prev.requiresCalibration;
    spec.calibrationStages = prev.calibrationStages;
    this.discovered.set(id, spec);
    const state = this.pluginStates.get(id);
    if (state !== PluginState.DISABLED && state !== PluginState.SKIPPED) {
      this.overlayHub.registerPackage(id, `${spec.packageRoot}/assets`, spec.packageRoot);
    }
    // OverrideHub reads the preset files from the package root.
    if (spec.manifest.override) void this.overrides.sync([...this.discovered.values()]);
    if (!changed.length) return;
    // Overlay live reload sent the source files already when it covers the plugin. The npm modules come only
    // from the archive: a view that imports a new module failed to compile before this archive arrived.
    if (!this.devSources.dirFor(id) || changed.some(isVendorFile)) {
      this.server.broadcastOverlay({ type: "overlay:reload", rev: Date.now() });
    }
    logger.info(`plugin reload: ${id} v${spec.version}, ${changed.length} overlay file(s) changed, process kept`);
    this.notifyReloaded(spec, "Overlays updated.");
  }

  /** The manifest or the process code changed: the plugin and each plugin that depends on it start again. */
  private async reloadPluginTree(prev: DiscoveredPlugin, spec: DiscoveredPlugin): Promise<void> {
    const id = spec.pluginId;
    const prevState = this.pluginStates.get(id);
    const tree = withDependents(id, this.discovered.values());
    // Consumers stop before the providers they call, as in stopAll.
    const running = [...this.procs.values()].filter((p) => tree.has(p.pluginId)).reverse();
    const restart = new Set(running.map((p) => p.pluginId));
    for (const proc of running) {
      this.procs.delete(proc.pluginId);
      this.pluginStates.set(proc.pluginId, PluginState.PENDING);
      this.notifyPluginStatusChanged(proc.pluginId, PluginState.PENDING);
      await proc.teardown("restart");
      this.releasePlugin(proc.pluginId);
      this.appHub.onPluginStopped(proc.pluginId, false);
    }

    this.discovered.set(id, spec);
    this.permissions.register(spec);
    if (prev.manifest.override || spec.manifest.override) void this.overrides.sync([...this.discovered.values()]);
    if (!this.pluginNode.netFlag && spec.manifest.permissions?.network) this.notifyNetworkUnenforced();
    // A rebuild is a new try: the crash budget starts again.
    this.crashes.delete(id);
    if (prevState !== PluginState.DISABLED) {
      const incompatible = compatIssue(spec.manifest, spec.name);
      this.pluginStates.set(id, incompatible ? PluginState.SKIPPED : PluginState.PENDING);
      if (incompatible) this.notifyLoadError(id, `${spec.name} skipped`, incompatible);
    }

    // The new version can need other plugins, or other versions of them.
    const candidates = [...this.discovered.values()].filter((s) => {
      const state = this.pluginStates.get(s.pluginId);
      return state !== PluginState.DISABLED && state !== PluginState.SKIPPED;
    });
    const ordered = resolveLoadOrder(candidates, (s, reason) => {
      if (tree.has(s.pluginId)) this.notifyLoadError(s.pluginId, `${s.name} skipped`, reason);
    });
    const orderedIds = new Set(ordered.map((s) => s.pluginId));
    for (const s of candidates) {
      if (!tree.has(s.pluginId) || orderedIds.has(s.pluginId)) continue;
      this.pluginStates.set(s.pluginId, PluginState.SKIPPED);
      this.notifyPluginStatusChanged(s.pluginId, PluginState.SKIPPED);
    }

    if (orderedIds.has(id)) this.overlayHub.registerPackage(id, `${spec.packageRoot}/assets`, spec.packageRoot);
    this.publishFrames();
    this.appHub.sync();
    for (const s of ordered) {
      if (s.pluginId === id) await this.startReloaded(s);
      else if (restart.has(s.pluginId)) await this.restartPlugin(s.pluginId);
    }
    if (!orderedIds.has(id)) this.notifyPluginRegistered(spec, this.pluginStates.get(id) ?? PluginState.SKIPPED);
    this.devWatcher.sync(this.livePluginIds());
    // The stage keeps compiled overlay code by URL and revision, and the URLs stay the same.
    this.server.broadcastOverlay({ type: "overlay:reload", rev: Date.now() });
    logger.info(`plugin reload: ${id} v${spec.version} started again (${[...tree].join(", ")})`);
    if (orderedIds.has(id)) this.notifyReloaded(spec, tree.size > 1 ? `Started again with ${tree.size - 1} dependent plugin(s).` : "Started again.");
  }

  /** The start that dequeueNextPlugin gives each kind of plugin, but in the current host state. */
  private async startReloaded(spec: DiscoveredPlugin): Promise<void> {
    if (spec.lifecycle === "app") {
      // Its open windows start the process again.
      this.idleAppPlugin(spec);
      return;
    }
    if (!spec.hasRuntime) {
      await this.permissions.ensureConsent(spec.pluginId);
      this.activateOverrideOnly(spec);
      return;
    }
    await this.restartPlugin(spec.pluginId);
  }

  /** Keep the new package, and the folder of a process that still runs from an older one. */
  private pruneArchiveCache(pluginId: string): void {
    const keep = [this.discovered.get(pluginId)?.packageRoot, this.procs.get(pluginId)?.spec.packageRoot];
    pruneCacheFor(pluginId, keep.filter((root): root is string => Boolean(root)));
  }

  private notifyReloaded(spec: DiscoveredPlugin, message: string): void {
    this.notificationHub.notify("host", {
      id: `plugin-reload-${spec.pluginId}`,
      type: "success",
      title: `${spec.name} v${spec.version} reloaded`,
      message,
      duration: 3000,
    });
  }

  // ======================================================================
  // Calibrate / locked state machine
  // ======================================================================

  private maxCalibrationStages(): number {
    return Math.max(1, ...[...this.procs.values()].map((p) => p.calibrationStages));
  }

  toggleLock(): void {
    const now = performance.now() / 1000;
    if (now - this.lastLockToggle < 0.25) return;
    this.lastLockToggle = now;

    if (this.setupActive) {
      this.toggleLockSetupMode();
      return;
    }

    // Normal mode: toggle all active plugins.
    if (this._state === "calibrate") {
      const maxStages = this.maxCalibrationStages();
      if (this.calibStage < maxStages) {
        this.calibStage += 1;
        logger.info(`FUSE calibration stage -> ${this.calibStage}/${maxStages}`);
        for (const proc of this.procs.values()) proc.enterCalibrate(this.calibStage);
        this.events.emit("host_state_changed", { state: this._state, calib_stage: this.calibStage });
        return;
      }
      this._state = "locked";
      this.calibStage = 1;
    } else {
      this._state = "calibrate";
      this.calibStage = 1;
    }

    logger.info(`FUSE host state -> ${this._state}`);
    this.syncStates();
    for (const proc of this.procs.values()) {
      if (this._state === "locked") proc.enterLocked();
      else proc.enterCalibrate(1);
    }
    this.events.emit("host_state_changed", { state: this._state, calib_stage: this.calibStage });
  }

  /**
   * Interactive is a separate toggle from the calibrate/locked cycle: it pins
   * overlays in place but lets pointer input reach them (Vue buttons/inputs).
   * Ignored while a plugin is still in setup calibration. Toggling out returns
   * to locked.
   */
  toggleInteractive(): void {
    const now = performance.now() / 1000;
    if (now - this.lastInteractiveToggle < 0.25) return;
    this.lastInteractiveToggle = now;

    // Don't disturb the sequential plugin-setup calibration flow.
    if (this.setupActive) return;

    const entering = this._state !== "interactive";
    this._state = entering ? "interactive" : "locked";
    this.calibStage = 1;
    logger.info(`FUSE host state -> ${this._state}`);
    this.syncStates();
    for (const proc of this.procs.values()) {
      if (entering) proc.enterInteractive();
      else proc.enterLocked();
    }
    this.events.emit("host_state_changed", { state: this._state, calib_stage: this.calibStage });
  }

  private toggleLockSetupMode(): void {
    const spec = this.setupActive!;
    const proc = this.procs.get(spec.pluginId);
    if (!proc || this.pluginStates.get(spec.pluginId) !== PluginState.ACTIVE) return;

    if (this._state === "calibrate") {
      const stages = proc.calibrationStages;
      if (this.setupCalibStage < stages) {
        this.setupCalibStage += 1;
        logger.info(`FUSE setup calibration stage -> ${this.setupCalibStage}/${stages}`);
        proc.enterCalibrate(this.setupCalibStage);
        this.events.emit("host_state_changed", { state: this._state, calib_stage: this.setupCalibStage });
        return;
      }
      this._state = "locked";
      this.setupCalibStage = 1;
      proc.setState("locked");
      logger.info("FUSE host state -> locked");
      proc.enterLocked();
      this.setupActive = null;
      setImmediate(() => void this.dequeueNextPlugin());
    } else {
      this._state = "calibrate";
      this.setupCalibStage = 1;
      proc.setState("calibrate");
      logger.info("FUSE host state -> calibrate");
      proc.enterCalibrate(1);
    }
    this.events.emit("host_state_changed", { state: this._state, calib_stage: this.setupCalibStage });
  }

  private syncStates(): void {
    for (const proc of this.procs.values()) proc.setState(this._state);
  }

  // ======================================================================
  // Input + tick
  // ======================================================================

  private registerGlobalHotkeys(): void {
    this.hotkeys.register("ctrl+l", () => this.toggleLock(), LOCK_HOTKEY_LABEL, "host");
    this.hotkeys.register("ctrl+i", () => this.toggleInteractive(), INTERACTIVE_HOTKEY_LABEL, "host");
    this.hotkeys.register("ctrl+p", () => void this.quit(), "Quit FUSE", "host");
    this.hotkeys.register("ctrl+r", () => void this.reloadPlugins(), "Hot-Reload Plugins", "host");
    this.hotkeys.register("ctrl+space", () => this.appHub.toggleConsole(), CONSOLE_HOTKEY_LABEL, "host");
  }

  /** The stage records a combo: no hotkey fires until it stops, or until the timeout. */
  private setHotkeyCapture(on: boolean): void {
    if (this.captureTimer) {
      clearTimeout(this.captureTimer);
      this.captureTimer = null;
    }
    this.capturingRebind = on;
    if (on) this.captureTimer = setTimeout(() => this.setHotkeyCapture(false), CAPTURE_TIMEOUT_MS);
  }

  subscribeMouse(cb: MouseCallback): void {
    this.mouseSubscribers.push(cb);
  }

  private onKeyEvent(mods: Set<string>, key: string, pressed: boolean): void {
    if (!pressed) {
      this.hotkeys.release(key);
      return;
    }
    if (this.capturingRebind) return;
    if (this.stageFocused && !HotkeyRegistry.firesWhileTyping([...mods])) return;
    this.hotkeys.dispatch([...mods], key);
  }

  private onMouseEvent(x: number, y: number, button: number, pressed: boolean): void {
    for (const cb of [...this.mouseSubscribers]) {
      try {
        cb(x, y, button, pressed);
      } catch (e) {
        logger.exception("mouse subscriber error", e);
      }
    }
  }

  private tick(): void {
    if (this.quitting) return;
    const now = performance.now() / 1000;
    const dt = now - this.lastTick;
    this.lastTick = now;
    for (const proc of this.procs.values()) proc.tick(dt);
    this.services.publishHost("keyboard");
  }

  start(): void {
    this.input.start();
    this.gameProbe.start();
    this.lastTick = performance.now() / 1000;
    this.tickTimer = setInterval(() => this.tick(), 50);
    this.metricsTimer = setInterval(() => this.broadcastMetrics(), METRICS_EVERY_MS);
  }

  async quit(): Promise<void> {
    if (this.quitting) return;
    this.quitting = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.metricsTimer) clearInterval(this.metricsTimer);
    this.input.stop();
    this.hotkeys.releaseAll();
    this.gameProbe.stop();
    this.devWatcher.stop();
    this.archiveWatcher.stop();
    await this.stopAll("shutdown");
    this.storage.closeAll();
    this.stageMeter.close();
    process.exit(0);
  }

  // ======================================================================
  // RuntimeBridge (server-facing)
  // ======================================================================

  onFirstClient(): void {
    this.beginPluginInit();
  }

  listPlugins(): Array<Record<string, unknown>> {
    const result: Array<Record<string, unknown>> = [];
    for (const [pluginId, spec] of this.discovered) {
      result.push({
        plugin_id: pluginId,
        name: spec.name,
        version: spec.version,
        description: spec.description,
        author: spec.author,
        homepage: spec.homepage,
        tags: [...spec.tags],
        is_core: spec.isCore,
        status: (this.pluginStates.get(pluginId) ?? PluginState.PENDING).valueOf(),
        has_runtime: spec.hasRuntime,
        overrides: this.overrides.has(pluginId) ? this.overrides.snapshot(pluginId) : null,
        permissions: this.permissions.summary(pluginId),
        game_versions: spec.manifest.game_versions ?? [],
        min_host_version: spec.manifest.min_host_version ?? null,
      });
    }
    return result;
  }

  pluginHydration(pluginId: string): PluginHydration {
    const [configSchema, configValues] = this.schemaAndValues(pluginId);
    return { configSchema, configValues, hotkeys: this.hotkeysFor(pluginId) };
  }

  hostState(): { state: string; calib_stage: number } {
    return { state: this._state, calib_stage: this.currentStage() };
  }

  /** Stage the calibrate cycle is on - the setup queue's while a plugin owns it. */
  private currentStage(): number {
    return this.setupActive ? this.setupCalibStage : this.calibStage;
  }

  overlayHydration(): Array<Record<string, unknown>> {
    return this.overlayHub.overlayHydration();
  }
  vendorHydration(): Record<string, unknown> {
    return this.overlayHub.vendorHydration();
  }
  inspectorHydration(): Array<Record<string, unknown>> {
    return this.overlayHub.inspectorHydration();
  }
  notificationHydration(): unknown[] {
    return this.notificationHub.hydration();
  }
  onStageNotificationDismissed(id: string): void {
    this.notificationHub.onStageDismissed(id);
  }
  audioHydration(): { master: { volume: number; muted: boolean }; preload: string[] } {
    return this.audioHub.hydration();
  }
  rpcAudioSetMaster(params: Record<string, unknown>): Record<string, unknown> {
    this.audioHub.setMaster(params.volume, params.muted);
    return { ok: true };
  }
  onOverlayTransform(overlayId: string, rect: Record<string, number>): void {
    this.overlayHub.onOverlayTransform(overlayId, rect);
  }
  // Stage input is what lets a plugin re-ask for a denied permission. A `report:` action is overlay data, not input.
  onOverlayAction(overlayId: string, action: string, payload?: unknown): void {
    if (!action.startsWith("report:")) this.permissions.noteUserAction(overlayId.split(":")[0] ?? "");
    this.overlayHub.dispatchAction(overlayId, action, payload);
  }
  onInspectorSet(overlayId: string, controlId: string, value: unknown, phase: "live" | "commit"): void {
    if (phase === "commit") this.permissions.noteUserAction(overlayId.split(":")[0] ?? "");
    this.overlayHub.onInspectorSet(overlayId, controlId, value, phase);
  }
  onInspectorAction(overlayId: string, controlId: string, payload?: unknown): void {
    this.permissions.noteUserAction(overlayId.split(":")[0] ?? "");
    this.overlayHub.onInspectorAction(overlayId, controlId, payload);
  }
  onHostRequest(state: string): void {
    this.requestState(state);
  }
  onPermissionReview(pluginId: string, scope: string): void {
    void this.permissions.review(pluginId, scope);
  }

  /** The App asks for the consent card. The answer comes from the card only, and arrives as `plugin:permissions`. */
  rpcPermissionReview(params: Record<string, unknown>): Record<string, unknown> {
    const pluginId = typeof params.plugin_id === "string" ? params.plugin_id : "";
    const scope = typeof params.scope === "string" ? params.scope : "";
    if (!this.permissions.summary(pluginId).some((s) => s.id === scope && s.editable)) return { ok: false };
    void this.permissions.review(pluginId, scope);
    return { ok: true };
  }
  rpcStageSetPerfWidget(params: Record<string, unknown>): Record<string, unknown> {
    const enabled = params.enabled !== false;
    if (enabled !== this.stagePerfWidget) {
      this.stagePerfWidget = enabled;
      // Off means nothing samples: Electron stops looking up the process ids, and the meters let go of their handles.
      if (!enabled) this.stageMeter.close();
      this.sendToElectron?.({ type: "stage:perf", enabled });
    }
    this.server.broadcastStage({ type: "stage:settings", ...this.stageSettings() });
    return { ok: true, enabled: this.stagePerfWidget };
  }
  stageSettings(): { perfWidget: boolean; tour: boolean } {
    return { perfWidget: this.stagePerfWidget, tour: this.stageTour };
  }
  rpcStageSetTour(params: Record<string, unknown>): Record<string, unknown> {
    this.stageTour = params.show === true;
    this.server.broadcastStage({ type: "stage:settings", ...this.stageSettings() });
    this.syncSetupHold();
    return { ok: true, show: this.stageTour };
  }
  /** The stage finished or skipped its tour. The App marks it seen. */
  onStageTourDone(): void {
    this.stageTour = false;
    this.server.broadcastStage({ type: "stage:settings", ...this.stageSettings() });
    this.server.broadcastControl({ type: "stage:tour_done" });
    this.syncSetupHold();
  }
  onStageTourRunning(running: boolean): void {
    if (running === this.stageTourRunning) return;
    this.stageTourRunning = running;
    this.syncSetupHold();
  }
  rpcAppSetLanguage(params: Record<string, unknown>): Record<string, unknown> {
    if (!this.setAppLanguage(params.language)) {
      throw new Error(`'${String(params.language ?? "").slice(0, 16)}' isn't a language code`);
    }
    return { ok: true, language: this.appLanguage };
  }

  rpcAppSetGameConfig(params: Record<string, unknown>): Record<string, unknown> {
    this.setGameConfig(params);
    return { ok: true, ...this.gameConfig };
  }

  /**
   * The App's view of coldwar.project. Served as the `game_config` service;
   * plugins hear changes as `host_game_config_changed`.
   */
  setGameConfig(raw: Record<string, unknown>): void {
    const port = Number(raw.port);
    const next: GameConfigState = {
      port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : this.gameConfig.port,
      enabled: raw.enabled === true,
      valid: raw.valid === true,
      reachable: this.gameConfig.reachable,
      checkedAt: this.gameConfig.checkedAt,
      // A message without `dirs` keeps the folders already known.
      installs: parseInstalls(raw.dirs) ?? this.gameConfig.installs,
      replaysDir: this.gameConfig.replaysDir,
    };
    if (typeof raw.gameRunning === "boolean") this.gameProbe.setGameRunning(raw.gameRunning);
    if (next.port !== this.gameConfig.port) this.gameProbe.setPort(next.port);
    const foldersMoved = JSON.stringify(next.installs) !== JSON.stringify(this.gameConfig.installs);
    if (
      !foldersMoved &&
      next.port === this.gameConfig.port &&
      next.enabled === this.gameConfig.enabled &&
      next.valid === this.gameConfig.valid
    ) {
      return;
    }
    this.gameConfig = next;
    // A plugin process started later reads this as its first-tick fallback.
    process.env.FUSE_CDP_PORT = String(next.port);
    this.publishGameConfig();
    if (foldersMoved) {
      this.restartForGameFolders();
      void this.overrides.recompute();
    }
  }

  /** Probe again after a page loss, so a stale reachable flag does not linger. */
  recheckGamePort(): void {
    this.gameProbe.recheck();
  }

  private onProbe(probe: { port: number; reachable: boolean; checkedAt: number }, notice: boolean): void {
    if (probe.port !== this.gameConfig.port) return;
    const changed = probe.reachable !== this.gameConfig.reachable;
    this.gameConfig = { ...this.gameConfig, reachable: probe.reachable, checkedAt: probe.checkedAt };
    if (changed) this.publishGameConfig();
    this.notifyGamePort(notice, changed && probe.reachable);
  }

  private publishGameConfig(): void {
    this.services.publishHost("game_config");
    this.events.emit("host_game_config_changed", { ...this.gameConfig });
  }

  private notifyGamePort(notice: boolean, handshake: boolean): void {
    const notifier = this.notificationHub.scoped("host");
    if (handshake) {
      notifier.notify({
        id: GAME_PORT_NOTICE_ID,
        title: "The game is connected",
        message: `FUSE connected to HEAT at ${this.gameConfig.port}.`,
        type: "success",
        icon: "console",
      });
      return;
    }
    if (!notice) {
      notifier.dismiss(GAME_PORT_NOTICE_ID);
      return;
    }
    notifier.notify({
      id: GAME_PORT_NOTICE_ID,
      title: "The game does not answer",
      message: `Port ${this.gameConfig.port} is closed. Check the game configuration in the FUSE launcher or restart WoT:HEAT`,
      type: "warning",
      icon: "console",
      duration: 0,
    });
  }

  /** Served as the `language` service; plugins hear changes as `host_language_changed`. False if `raw` isn't a language code. */
  setAppLanguage(raw: unknown): boolean {
    const language = typeof raw === "string" ? raw.trim() : "";
    if (!LANGUAGE_RE.test(language)) return false;
    if (language === this.appLanguage) return true;
    this.appLanguage = language;
    this.services.publishHost("language");
    this.events.emit("host_language_changed", { language });
    return true;
  }

  /**
   * State entry for the stage toolbar. "toggle" is the Ctrl+L cycle - advance a
   * calibration stage, then lock - so the toolbar and the hotkey agree; the
   * explicit states are there for callers that want one specific state.
   */
  requestState(state: string): void {
    if (state === "toggle") {
      this.toggleLock();
      return;
    }
    if (this.setupActive) return;
    if (state !== "locked" && state !== "calibrate") return;
    if (state === this._state) return;
    this._state = state;
    this.calibStage = 1;
    this.syncStates();
    for (const proc of this.procs.values()) {
      if (state === "locked") proc.enterLocked();
      else proc.enterCalibrate(1);
    }
    logger.info(`FUSE host state -> ${this._state} (stage request)`);
    this.events.emit("host_state_changed", { state: this._state, calib_stage: this.calibStage });
  }

  /** Plugin roster for the stage's plugin list - read-only metadata. */
  pluginListForStage(): Array<Record<string, unknown>> {
    const stage = this.currentStage();
    return [...this.discovered].map(([pluginId, spec]) => {
      const status = this.pluginStates.get(pluginId) ?? PluginState.PENDING;
      const active = status === PluginState.ACTIVE;
      const calibrating = active && this._state === "calibrate";
      return {
        plugin_id: pluginId,
        name: spec.name,
        version: spec.version,
        status: status.valueOf(),
        is_core: spec.isCore,
        requires_calibration: spec.requiresCalibration,
        calibration_stages: spec.calibrationStages,
        current_stage: calibrating ? stage : 0,
        state: active ? this._state : status.valueOf(),
        // A plugin that a tour paused stays "in setup", so the stage tour can say that its setup comes next.
        in_setup: this.setupActive?.pluginId === pluginId || this.setupResume?.pluginId === pluginId,
        overlay_ids: this.overlayHub.overlayIdsFor(pluginId),
        permissions: this.permissions.summary(pluginId),
      };
    });
  }

  private broadcastPluginList(): void {
    this.server.broadcastOverlay({ type: "plugin:list", plugins: this.pluginListForStage() });
  }

  /** Host shortcut combos as bound right now, overrides included - the source for on-screen hints. */
  hostHotkeys(): { lock: string; interactive: string; console: string } {
    const bindings = this.hotkeys.listBindings("host");
    const combo = (label: string, fallback: string): string =>
      bindings.find((b) => b.label === label)?.combo ?? fallback;
    return {
      lock: combo(LOCK_HOTKEY_LABEL, "ctrl+l"),
      interactive: combo(INTERACTIVE_HOTKEY_LABEL, "ctrl+i"),
      console: combo(CONSOLE_HOTKEY_LABEL, "ctrl+space"),
    };
  }

  onAppsMessage(msg: Record<string, unknown>): void {
    this.appHub.onStageMessage(msg);
  }
  appsHydration(stage: boolean): Array<Record<string, unknown>> {
    return this.appHub.hydration(stage);
  }
  rpcApps(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.appHub.rpc(method, params);
  }

  private broadcastHostHotkeys(): void {
    const payload = { type: "host:hotkeys", ...this.hostHotkeys() };
    this.server.broadcastControl(payload);
    this.server.broadcastOverlay(payload);
  }
  resolveAsset(pluginId: string, relPath: string): string | null {
    return this.overlayHub.resolveAsset(pluginId, relPath);
  }
  resolvePluginFile(pluginId: string, relPath: string): string | null {
    if (!this.permissions.has(pluginId, "files")) return null;
    return resolveInside(path.join(PLUGIN_FILES_DIR, pluginId, OVERLAY_FILES_DIR), relPath);
  }

  rpcConfigUpdate(params: Record<string, unknown>): Record<string, unknown> {
    const pluginId = params.plugin_id as string | undefined;
    const key = params.key as string | undefined;
    const value = params.value;
    if (pluginId && key != null) {
      const proc = this.procs.get(pluginId);
      if (proc) {
        const accepted = proc.config.accept(key, value);
        if (!accepted.ok) return { updated: {} };
        proc.config.set(key, accepted.value);
        return { updated: { [key]: accepted.value } };
      }
    }
    return { updated: {} };
  }

  rpcConfigAction(params: Record<string, unknown>): Record<string, unknown> {
    const pluginId = String(params.plugin_id ?? "");
    this.permissions.noteUserAction(pluginId);
    const proc = this.procs.get(pluginId);
    const controlId = String(params.control_id ?? "");
    if (!proc || !controlId) return { ok: false };
    return { ok: proc.config.dispatchAction(controlId, params.payload) };
  }

  /**
   * A pick in the App is a user action, so a denied `game_overrides` gets the consent card again on each pick.
   */
  private async overridesAllowed(pluginId: string, picking: boolean): Promise<boolean> {
    this.permissions.noteUserAction(pluginId);
    // Read before ensureConsent: a Deny on its card is this pick's answer, so no second card follows it.
    const deniedBefore = this.permissions.state(pluginId, "game_overrides") === "denied";
    await this.permissions.ensureConsent(pluginId);
    if (!picking) return true;
    if (deniedBefore) await this.permissions.review(pluginId, "game_overrides", "ask");
    return this.permissions.check(pluginId, "game_overrides");
  }

  /** A preset picked in the App, also for a plugin that has no process. */
  async rpcOverrideSelect(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const pluginId = String(params.plugin_id ?? "");
    const preset = params.preset === null || params.preset === undefined ? null : String(params.preset);
    if (!(await this.overridesAllowed(pluginId, preset !== null))) {
      return { ok: false, error: "the 'Game file changes' permission is off" };
    }
    try {
      return { ok: true, status: await this.overrides.select(pluginId, preset) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** A preset added to or taken out of a plugin's picks in the App. */
  async rpcOverridePick(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const pluginId = String(params.plugin_id ?? "");
    const preset = String(params.preset ?? "");
    const on = params.on === true;
    if (!(await this.overridesAllowed(pluginId, on))) {
      return { ok: false, error: "the 'Game file changes' permission is off" };
    }
    try {
      return { ok: true, overrides: await this.overrides.pick(pluginId, preset, on) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** "Remove all game changes": every pick goes to none, so main removes every FUSE change. */
  async rpcOverridesRemoveAll(): Promise<Record<string, unknown>> {
    await this.overrides.removeAll();
    return { ok: true };
  }

  async rpcSetEnabled(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const pluginId = params.plugin_id as string;
    const enabled = Boolean(params.enabled);
    if (enabled) await this.enablePlugin(pluginId);
    else await this.disablePlugin(pluginId);
    return { ok: true, plugin_id: pluginId, enabled };
  }

  /**
   * Rebind a hotkey and save the combo. `action` is the binding label (the live list), or the manifest
   * action name (the list of a plugin that does not run). A plugin that does not run gets the combo at
   * its next start.
   */
  rpcHotkeyRebind(params: Record<string, unknown>): Record<string, unknown> {
    const pluginId = String(params.plugin_id ?? "");
    const action = String(params.action ?? "");
    const newCombo = String(params.combo ?? "");
    if (!pluginId || !action || !newCombo) return { ok: false, error: "missing params" };
    try {
      HotkeyRegistry.parse(newCombo);
    } catch (e) {
      return { ok: false, error: String((e as Error)?.message ?? e) };
    }

    const proc = this.procs.get(pluginId);
    const live = this.hotkeys.listBindings(pluginId);
    const current = live.find((b) => b.label === action) ?? (proc ? live.find((b) => proc.hotkeyAction(b.label) === action) : undefined);
    if (current) {
      if (!this.hotkeys.reregister(current.mods, current.key, newCombo)) {
        return { ok: false, error: `'${newCombo}' is bound by another action` };
      }
    } else if (pluginId === "host" || proc) {
      return { ok: false, error: `action '${action}' not found for '${pluginId}'` };
    } else if (!this.discovered.has(pluginId)) {
      return { ok: false, error: `no plugin '${pluginId}'` };
    }

    const mine = ((this.hostCfgState.hotkey_overrides ??= {})[pluginId] ??= {});
    // one saved combo per binding: drop the entry under its other name
    if (current) {
      for (const other of [current.label, proc?.hotkeyAction(current.label)]) if (other && other !== action) delete mine[other];
    }
    mine[action] = newCombo;
    this.hostConfig.save(this.hostCfgState as unknown as Record<string, unknown>);

    this.server.broadcastControl({ type: "hotkey:rebound", plugin_id: pluginId, action, combo: newCombo });
    if (pluginId === "host") {
      this.broadcastHostHotkeys();
      this.appHub.broadcastLauncher();
    }
    return { ok: true };
  }

  async rpcOverlaySetVisible(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const visible = params.visible === undefined ? true : Boolean(params.visible);
    this.setOverlaysVisible(visible);
    return { ok: true, visible };
  }

  // --- notification helpers ----------------------------------------------

  /** Error toast for a plugin or archive that failed to load; the latest failure per key wins. */
  private notifyLoadError(key: string, title: string, err: unknown): void {
    this.notificationHub.notify("host", {
      id: `load-error-${key}`,
      type: "error",
      title,
      message: err instanceof Error ? err.message : String(err),
      duration: 10_000,
    });
  }

  /** Plugins are running on a Node without --allow-net, so a denied network permission can't be enforced. */
  private notifyNetworkUnenforced(): void {
    if (this.networkNoticeShown) return;
    this.networkNoticeShown = true;
    logger.warning(`Plugins run on Node ${this.pluginNode.version}: network permission can't be enforced`);
    this.notificationHub.notify("host", {
      id: "network-unenforced",
      type: "warning",
      icon: "cloud",
      title: "Network access can't be blocked",
      message: `Plugins run on Node ${this.pluginNode.version}, which has no network permission. Plugins you deny can still connect.`,
      duration: 10_000,
    });
  }

  /** One replaceable toast per state change; calibration stage advances don't count. */
  private notifyStateChange(): void {
    // Locks between setup-queue plugins aren't a resting state: the next plugin calibrates straight away.
    if (this._state === "locked" && this.setupPending.length > 0) return;
    const setup = this._state === "calibrate" ? this.setupActive : null;
    const key = `${this._state}:${setup?.pluginId ?? ""}`;
    if (key === this.lastStateNotice) return;
    this.lastStateNotice = key;

    const hk = this.hostHotkeys();
    const lock = formatCombo(hk.lock);
    const interactive = formatCombo(hk.interactive);

    if (this._state === "calibrate") {
      const setupProc = setup ? this.procs.get(setup.pluginId) : undefined;
      const stages = setupProc ? setupProc.calibrationStages : this.maxCalibrationStages();
      const steps = stages > 1 ? `${stages} stages, ${lock} advances.` : `${lock} to lock.`;
      this.notificationHub.notify("host", {
        id: "host-state",
        type: "warning",
        icon: "unlock",
        title: setup ? `Calibrating ${setup.name}` : "Calibrating",
        message: setup ? `First-time setup. ${steps}` : `Arrange overlays. ${steps}`,
        duration: 4000,
      });
      return;
    }

    if (this._state === "interactive") {
      this.notificationHub.notify("host", {
        id: "host-state",
        type: "success",
        icon: "interactive",
        title: "Interactive",
        message: `Overlays take clicks. ${interactive} to lock.`,
        duration: 4000,
      });
      return;
    }

    this.notificationHub.notify("host", {
      id: "host-state",
      type: "info",
      icon: "lock",
      title: "Locked",
      message: `${lock} to calibrate, ${interactive} for interactive.`,
      duration: 4000,
    });
  }

  private notifyPluginRegistered(spec: DiscoveredPlugin, status: PluginState): void {
    const [configSchema, configValues] = this.schemaAndValues(spec.pluginId);
    this.server.broadcastControl({
      type: "plugin:registered",
      plugin_id: spec.pluginId,
      name: spec.name,
      version: spec.version,
      description: spec.description,
      author: spec.author,
      status: status.valueOf(),
      configSchema,
      configValues,
      hotkeys: this.hotkeysFor(spec.pluginId),
      has_runtime: spec.hasRuntime,
      overrides: this.overrides.has(spec.pluginId) ? this.overrides.snapshot(spec.pluginId) : null,
      permissions: this.permissions.summary(spec.pluginId),
      game_versions: spec.manifest.game_versions ?? [],
      min_host_version: spec.manifest.min_host_version ?? null,
    });
    this.installConfigWatchers(spec.pluginId);
    this.broadcastPluginList();
  }

  private installConfigWatchers(pluginId: string): void {
    const config = this.procs.get(pluginId)?.config;
    if (!config) return;
    for (const key of Object.keys(config.snapshot())) {
      config.watch(key, (v) =>
        this.server.broadcastControl({ type: "config:value_changed", plugin_id: pluginId, key, value: v }),
      );
    }
  }

  private notifyPluginStatusChanged(pluginId: string, status: PluginState): void {
    this.server.broadcastControl({ type: "plugin:status_changed", plugin_id: pluginId, status: status.valueOf() });
    this.broadcastPluginList();
  }

  private hotkeysFor(pluginId: string): Array<{ action: string; combo: string; label: string; hold?: boolean }> {
    const live = this.hotkeys.listBindings(pluginId);
    if (live.length) return live.map((b) => ({ action: b.label, combo: b.combo, label: b.label, hold: b.hold }));
    const spec = this.discovered.get(pluginId);
    if (!spec) return [];
    // not running: the manifest names, with the combos saved under them
    const saved = this.hostCfgState.hotkey_overrides?.[pluginId] ?? {};
    return Object.entries(spec.manifest.hotkeys ?? {}).map(([action, combo]) => ({
      action,
      combo: saved[action] ?? combo,
      label: action,
    }));
  }

  private schemaAndValues(pluginId: string): [Array<Record<string, unknown>>, Record<string, unknown>] {
    const config = this.procs.get(pluginId)?.config;
    if (!config) return [[], {}];
    return [serializeSchema(config.schemaCategories), config.snapshot()];
  }
}
