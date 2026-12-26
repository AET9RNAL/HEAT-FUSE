/**
 * Overlay-stage WebSocket client + reactive store.
 *
 * Connects to the runtime's `/ws` with `role:"overlay"`, receives the overlay
 * descriptor set and `overlay:data` streams, and exposes them reactively to the
 * stage components. Live per-overlay input frames are delivered via a mitt bus
 * (keyed `data:<overlayId>`) so a single overlay updates without re-rendering
 * the whole stage. Drag results are sent back as `overlay:transform`.
 *
 * Connection params (port/token) come from `stageAPI.connection()` in the
 * Electron stage, or from the URL query string in a plain browser tab.
 */
import { computed, reactive, ref, toRaw } from "vue";
import mitt from "mitt";
import { playAudio, preloadAudio, setAudioMaster, stopAllAudio, stopAudio } from "./audio";

/** This page is an OBS browser source rather than the Electron stage window. Known at load, before any component mounts. */
let obsMode =
  typeof (window as unknown as { __FUSE_OVERLAY_PARAMS_URL__?: string }).__FUSE_OVERLAY_PARAMS_URL__ === "string" ||
  new URLSearchParams(location.search).has("paramsUrl");
import type { OverlayInput } from "./rive";
import type { InputPhase, InspectorSchema } from "./inspector/types";
import { clearNotifications, pushNotification, removeNotification, type StageNotification } from "./notifications";
import { displays, stageOffset, viewport, type DisplayArea } from "./screens";
export { primaryDisplay, viewport } from "./screens";
import type { HostState, OverlayDescriptor, OverlayRect, PluginMetrics, StageMetrics, StagePlugin } from "./types";
import { applyAppsMessage, clearApps, onFocusRequest } from "./apps/appsState";
import type { WindowCommand } from "./apps/types";
import type { Rect } from "./apps/windowGeometry";
import type { VendorMap } from "./vendorModules";

type DataEvents = Record<string, Record<string, OverlayInput>>;
export const overlayBus = mitt<DataEvents>();

export const overlays = reactive(new Map<string, OverlayDescriptor>());
export const hostState = ref<HostState>("locked");

/** Calibration shows every overlay, whatever its plugin says about the game state. */
export function overlayShown(d: Pick<OverlayDescriptor, "visible">): boolean {
  return d.visible || hostState.value === "calibrate";
}
/** Calibration stage the host is on, 1-based. */
export const calibStage = ref(1);
export const connected = ref(false);
/** Per-overlay inspector schema declared by the owning plugin. */
export const inspectorSchemas = reactive(new Map<string, InspectorSchema>());
/** Per-overlay control values, authoritative copy from the runtime. */
export const inspectorValues = reactive(new Map<string, Record<string, unknown>>());
/** Plugin roster for the stage's plugin list. */
export const stagePlugins = ref<StagePlugin[]>([]);
/** Stage-only rows, e.g. the tour's demo plugin. A `plugin:list` message does not replace them. */
export const localPlugins = ref<StagePlugin[]>([]);
/** The roster the stage UI shows: the runtime's plugins, then the local rows. */
export const stageRoster = computed(() =>
  localPlugins.value.length ? [...stagePlugins.value, ...localPlugins.value] : stagePlugins.value,
);
/** Overlays that live only on this stage. Their transforms stay here and never reach the runtime. */
export const localOverlayIds = new Set<string>();
/** Each running plugin's process resources, once a second. */
export const pluginMetrics = ref<Record<string, PluginMetrics>>({});
/** Settings the App sends for the stage. Off until the runtime says, so OBS views never show stage-only UI. */
export const stageSettings = reactive({ perfWidget: false, tour: false });
/** The stage renderer's and GPU process's resources, once a second while the widget is on. */
export const stageMetrics = ref<StageMetrics | null>(null);
/** Host shortcuts as currently bound (user-rebindable), for on-stage hints. */
export const hostHotkeys = reactive({ lock: "ctrl+l", interactive: "ctrl+i", console: "ctrl+space" });

/** "ctrl+shift+f5" -> "Ctrl+Shift+F5" */
export function formatCombo(combo: string): string {
  return combo
    .split("+")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join("+");
}
/** True while an overlay is being dragged (suppresses hover click-through toggling). */
export const dragging = ref(false);
export const gameCursorHeld = ref(false);

/**
 * Dev source revision, bumped when the runtime's watcher reports an edit under
 * `plugins-src`. Overlays fold it into fetched URLs so the change recompiles
 * rather than reusing the cached module. Global rather than per-plugin because
 * overlays import components across plugins - editing a shared UI library has
 * to invalidate its importers too. Stays 0 outside dev mode.
 */
export const sourceRev = ref(0);

/**
 * The npm modules of each plugin's overlay code, from the archive's `vendor/index.json`. The SFC loader reads it
 * while it resolves imports, and no render depends on it, so it is a plain map.
 */
export const stageVendors = new Map<string, VendorMap>();

type StageApi = {
  stageAPI?: {
    setIgnore(ignore: boolean): void;
    setFocusable(focusable: boolean): void;
    /** Takes the keyboard from the game with no click. Electron main only can do it. */
    takeFocus?(): void;
    /** Gives the keyboard back to the window that had it before `takeFocus`. */
    releaseFocus?(keepFocusable: boolean): void;
    connection(): Promise<FuseOverlayParams | null>;
    layout(): Promise<StageLayout | null>;
    onLayout(cb: (layout: StageLayout) => void): void;
    selectDisplays(ids: string[]): Promise<boolean>;
    onCursorHeld?(cb: (held: boolean) => void): void;
  };
};

/** Picks the displays the stage covers. Main saves the pick in the App and resizes the window. */
export function selectStageDisplays(ids: string[]): void {
  void (window as unknown as StageApi).stageAPI?.selectDisplays([...ids]).catch(() => false);
}

type StageLayout = { displays: DisplayArea[]; offset: { x: number; y: number } };

let layoutWatched = false;

function applyLayout(layout: StageLayout | null): void {
  if (!layout?.displays?.length) return;
  displays.value = layout.displays;
  stageOffset.value = layout.offset;
}

function watchLayout(): void {
  const api = (window as unknown as StageApi).stageAPI;
  if (!api || layoutWatched) return;
  layoutWatched = true;
  api.onLayout(applyLayout);
  void api.layout().then(applyLayout).catch(() => {});
  api.onCursorHeld?.((held) => {
    gameCursorHeld.value = held;
  });
}

/** Ask Electron main to make the stage window click-through (true) or interactive (false). */
export function setWindowIgnore(ignore: boolean): void {
  (window as unknown as StageApi).stageAPI?.setIgnore(ignore);
}

export function setWindowFocusable(focusable: boolean): void {
  (window as unknown as StageApi).stageAPI?.setFocusable(focusable);
}

/** A click in an app window: the click is user input, so Windows lets the stage take the keyboard. */
export function focusStageForClick(): void {
  setWindowFocusable(true);
}

/** The keyboard for a window the user opened with a key (console, launch hotkey). */
export function takeStageFocus(): void {
  const api = (window as unknown as StageApi).stageAPI;
  if (api?.takeFocus) api.takeFocus();
}

/** Esc in the console: the game gets the keyboard back. */
export function releaseStageFocus(): void {
  const api = (window as unknown as StageApi).stageAPI;
  // Interactive and calibrate states keep the stage focusable for overlay inputs.
  const keep = hostState.value !== "locked";
  if (api?.releaseFocus) api.releaseFocus(keep);
  else if (!keep) setWindowFocusable(false);
}

onFocusRequest(() => takeStageFocus());

let ws: WebSocket | null = null;
let base = "";

interface FuseOverlayParams {
  port: number;
  token: string;
}

/** Taken once from Electron main and kept in this module, out of plugin code's reach, for reconnects. */
let stageParams: FuseOverlayParams | null = null;

async function resolveParams(): Promise<FuseOverlayParams | null> {
  const api = (window as unknown as StageApi).stageAPI;
  if (api) {
    stageParams ??= await api.connection().catch(() => null);
    return stageParams;
  }
  const q = new URLSearchParams(location.search);
  const port = Number(q.get("port"));
  const token = q.get("token");
  if (port && token) return { port, token };
  return null;
}

/** Absolute base (e.g. "http://127.0.0.1:PORT") for fetching overlay assets. */
export function assetBase(): string {
  return base ? `http://${base}` : "";
}

const RECONNECT_MS = 1000;

/**
 * Fetch live params from the OBS server. The port/token change on every runtime
 * restart, so a page served under a stable URL (and cached by OBS indefinitely)
 * must re-read them per attempt rather than trust anything baked in at load.
 */
async function fetchParams(url: string): Promise<FuseOverlayParams | null> {
  try {
    // Forward this page's ?display= so the server resolves the matching viewport.
    // Built via URL so it works whether `url` is relative (prod, injected) or
    // absolute with its own query (dev, passed as ?paramsUrl=).
    const sel = new URLSearchParams(location.search).get("display");
    const target = new URL(url, location.href);
    if (sel) target.searchParams.set("display", sel);
    const res = await fetch(target.toString(), { cache: "no-store" });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      running?: boolean;
      port?: number;
      token?: string;
      viewport?: { x: number; y: number; w: number; h: number };
    };
    // Applied even while the runtime is down so the stage is already framed on
    // the right monitor when overlays arrive.
    if (j.viewport) viewport.value = j.viewport;
    if (!j.running || !j.port || !j.token) return null;
    return { port: Number(j.port), token: String(j.token) };
  } catch {
    return null;
  }
}

export function connectOverlay(): void {
  // OBS browser-source mode: params come from the server, fresh on every attempt.
  // Injected when this server serves the page (prod); passed as a query param
  // when Vite serves it (dev).
  const paramsUrl =
    (window as unknown as { __FUSE_OVERLAY_PARAMS_URL__?: string }).__FUSE_OVERLAY_PARAMS_URL__ ??
    new URLSearchParams(location.search).get("paramsUrl");
  if (typeof paramsUrl === "string") {
    obsMode = true;
    void fetchParams(paramsUrl).then((p) => {
      // FUSE not running yet (or still booting) - keep polling until it is.
      if (!p) setTimeout(connectOverlay, RECONNECT_MS);
      else openSocket(p);
    });
    return;
  }

  watchLayout();
  void resolveParams().then((params) => {
    if (!params) {
      console.error("[overlay] no connection params (stageAPI.connection() or ?port&token)");
      return;
    }
    openSocket(params);
  });
}

function openSocket(params: FuseOverlayParams): void {
  base = `127.0.0.1:${params.port}`;
  ws = new WebSocket(`ws://${base}/ws`);
  ws.onopen = () => ws!.send(JSON.stringify({ type: "auth", token: params.token, role: "overlay" }));
  ws.onclose = () => {
    connected.value = false;
    // Drop descriptors from the dead session; the next auth re-hydrates them.
    // Without this a reconnect to a restarted runtime leaves ghost overlays.
    overlays.clear();
    stageVendors.clear();
    inspectorSchemas.clear();
    inspectorValues.clear();
    stagePlugins.value = [];
    pluginMetrics.value = {};
    stageMetrics.value = null;
    stageSettings.perfWidget = false;
    stageSettings.tour = false;
    clearApps();
    clearNotifications();
    stopAllAudio();
    setTimeout(connectOverlay, RECONNECT_MS); // simple auto-reconnect
  };
  ws.onmessage = (ev) => handle(JSON.parse(ev.data));
}

function handle(m: Record<string, unknown>): void {
  if (applyAppsMessage(m)) return;
  switch (m.type) {
    case "auth:ok":
      connected.value = true;
      break;
    case "overlay:vendors": {
      const vendors = (m.vendors ?? {}) as Record<string, { bundle: string; modules: string[] } | null>;
      for (const [pluginId, v] of Object.entries(vendors)) {
        if (v) stageVendors.set(pluginId, { bundle: v.bundle, modules: new Set(v.modules) });
        else stageVendors.delete(pluginId);
      }
      break;
    }
    case "overlay:declared": {
      const d = m as unknown as OverlayDescriptor;
      overlays.set(d.overlayId, { ...d, inputs: d.inputs ?? {} });
      break;
    }
    case "overlay:data": {
      const id = String(m.overlayId);
      const inputs = (m.inputs as Record<string, OverlayInput>) ?? {};
      // Keep the retained snapshot current for late mounts; raw write, so per-frame data doesn't trigger renders.
      const d = overlays.get(id);
      if (d) {
        const retained = toRaw(d).inputs;
        for (const [path, input] of Object.entries(inputs)) {
          if (input.t !== "trigger") retained[path] = input;
        }
      }
      overlayBus.emit(id, inputs);
      break;
    }
    case "overlay:visibility": {
      const d = overlays.get(String(m.overlayId));
      if (d) d.visible = Boolean(m.visible);
      break;
    }
    case "overlay:transform": {
      const d = overlays.get(String(m.overlayId));
      if (d) d.rect = m.rect as OverlayRect;
      break;
    }
    case "overlay:size": {
      const d = overlays.get(String(m.overlayId));
      if (d) d.size = m.size as OverlayDescriptor["size"];
      break;
    }
    // Audio plays on the stage window only; OBS browser sources stay silent.
    case "audio:master":
      setAudioMaster(Number(m.volume), Boolean(m.muted));
      break;
    case "audio:preload":
      if (!obsMode && Array.isArray(m.urls)) preloadAudio(m.urls.map((u) => assetBase() + String(u)));
      break;
    case "audio:play":
      if (!obsMode) {
        void playAudio({
          id: String(m.id),
          source: String(m.source),
          url: assetBase() + String(m.url),
          volume: Number(m.volume),
          loop: Boolean(m.loop),
          rate: Number(m.rate) || 1,
        });
      }
      break;
    case "audio:stop":
      stopAudio(String(m.id));
      break;
    case "audio:stop_all":
      stopAllAudio(String(m.source));
      break;
    case "overlay:inspector": {
      const overlayId = String(m.overlayId);
      inspectorSchemas.set(overlayId, {
        overlayId,
        rev: Number(m.rev) || 0,
        sections: (m.sections as InspectorSchema["sections"]) ?? [],
      });
      inspectorValues.set(overlayId, { ...((m.values as Record<string, unknown>) ?? {}) });
      break;
    }
    case "inspector:values": {
      const overlayId = String(m.overlayId);
      const prev = inspectorValues.get(overlayId) ?? {};
      inspectorValues.set(overlayId, { ...prev, ...((m.values as Record<string, unknown>) ?? {}) });
      break;
    }
    case "plugin:list":
      stagePlugins.value = (m.plugins as StagePlugin[]) ?? [];
      break;
    case "plugin:metrics":
      pluginMetrics.value = (m.metrics as Record<string, PluginMetrics>) ?? {};
      break;
    case "stage:settings":
      stageSettings.perfWidget = m.perfWidget === true;
      stageSettings.tour = m.tour === true;
      if (!stageSettings.perfWidget) stageMetrics.value = null;
      break;
    case "stage:metrics":
      stageMetrics.value = {
        renderer: (m.renderer as StageMetrics["renderer"]) ?? null,
        gpuProcess: (m.gpuProcess as StageMetrics["gpuProcess"]) ?? null,
      };
      break;
    case "host:hotkeys":
      if (typeof m.lock === "string") hostHotkeys.lock = m.lock;
      if (typeof m.interactive === "string") hostHotkeys.interactive = m.interactive;
      if (typeof m.console === "string") hostHotkeys.console = m.console;
      break;
    case "stage:notify": {
      const n = m.notification as Omit<StageNotification, "rev"> | undefined;
      if (n?.id) pushNotification(n);
      break;
    }
    case "stage:dismiss":
      removeNotification(String(m.id));
      break;
    case "overlay:removed":
      overlays.delete(String(m.overlayId));
      inspectorSchemas.delete(String(m.overlayId));
      inspectorValues.delete(String(m.overlayId));
      break;
    case "overlay:reload":
      sourceRev.value = Number(m.rev) || Date.now();
      break;
    case "host:state_changed": {
      hostState.value =
        m.state === "calibrate" ? "calibrate" : m.state === "interactive" ? "interactive" : "locked";
      calibStage.value = Number(m.calib_stage) || 1;
      // StageApp owns click-through. Interactive needs focus for overlay text input, calibrate for the inspector fields.
      setWindowFocusable(hostState.value === "interactive" || hostState.value === "calibrate");
      break;
    }
  }
}

/** Persist a dragged/resized overlay rect back to the runtime. */
export function sendTransform(overlayId: string, rect: OverlayRect): void {
  if (localOverlayIds.has(overlayId)) {
    const d = overlays.get(overlayId);
    if (d) d.rect = { ...rect };
    return;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "overlay:transform", overlayId, rect }));
  }
}

/** Emit an interactive-overlay action (button/input) back to the owning plugin. */
export function sendAction(overlayId: string, action: string, payload?: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "overlay:action", overlayId, action, payload }));
  }
}

/**
 * Push an inspector control value. `live` keeps the runtime write in memory for
 * a drag in flight; `commit` (pointer-up, blur, Enter) persists it to config.
 */
export function sendInspectorSet(
  overlayId: string,
  controlId: string,
  value: unknown,
  phase: InputPhase,
): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "inspector:set", overlayId, controlId, value, phase }));
  }
}

/** Fire an inspector button back to the owning plugin. */
export function sendInspectorAction(overlayId: string, controlId: string, payload?: unknown): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "inspector:action", overlayId, controlId, payload }));
  }
}

/**
 * Ask the host to change state. "toggle" runs the same cycle as Ctrl+L
 * (advance a calibration stage, then lock), which is what the toolbar uses.
 */
export function sendHostRequest(state: HostState | "toggle"): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "host:request", state }));
  }
}

/**
 * Ask for the consent card for one of a plugin's permissions. Plugin overlays can
 * send this too, but the card is drawn outside this page, so they can't answer it.
 */
export function sendPermissionReview(pluginId: string, scope: string): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "permissions:review", pluginId, scope }));
  }
}

/** The stage tour ended by the user's choice. The App marks it seen. */
export function sendStageTourDone(): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "stage:tour_done" }));
  }
}

/** The runtime holds plugin setup while a tour runs. */
export function sendStageTourRunning(running: boolean): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "stage:tour_running", running }));
  }
}

function sendStage(msg: Record<string, unknown>): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

export function sendWindowCommand(windowId: string, command: WindowCommand): void {
  sendStage({ type: "window:command", windowId, command });
}

/** A window moved or resized: sent at the end of the gesture. */
export function sendWindowRect(windowId: string, rect: Rect): void {
  sendStage({ type: "window:rect", windowId, rect });
}

/** An app view's `emitAction`, to the plugin that owns the window. */
export function sendWindowAction(windowId: string, action: string, payload?: unknown): void {
  sendStage({ type: "window:action", windowId, action, payload });
}

export function sendAppLaunch(appKey: string, opts: { view?: string; newWindow?: boolean } = {}): void {
  sendStage({ type: "app:launch", appKey, ...opts });
}

/** Apps messages with no special fields: app:favorite, app:pin, app:configure, app:quit, app:open_settings, console:closed, hotkeys:capture. */
export function sendAppsMessage(type: string, fields: Record<string, unknown> = {}): void {
  sendStage({ ...fields, type });
}

/** True when this page is an OBS browser source, not the Electron stage. */
export function isObsMode(): boolean {
  return obsMode;
}

/** The user closed a notification here; the runtime stops replaying it and closes it elsewhere. */
export function sendNotificationDismissed(id: string): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "stage:dismiss", id }));
  }
}
