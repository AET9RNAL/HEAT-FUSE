/**
 * Rive overlay controller - wraps the Rive WebGL2 runtime (the Rive Renderer)
 * and applies the FUSE overlay view-model data-binding protocol (the
 * `overlay:data` inputs streamed from the runtime). Shared by the Vue
 * `RiveOverlay` component and the Rive gate spike.
 */
import { Rive, type ViewModelInstance } from "@rive-app/webgl2";
import { useI18n } from "../composables/useI18n";

const { t } = useI18n();

export type OverlayInputType = "number" | "bool" | "string" | "color" | "enum" | "trigger" | "json";
export interface OverlayInput {
  t: OverlayInputType;
  v: unknown;
}

export interface RiveOverlayOptions {
  buffer: ArrayBuffer;
  artboard?: string | null;
  stateMachine?: string | null;
  viewModel?: string | null;
  onReady?: () => void;
  onError?: (msg: string) => void;
  /** Once, when the overlay stops for good: a failed load, a wasm fault or a lost WebGL context. */
  onFail?: (msg: string) => void;
}

/** Rive reports a wasm fault as a bare object, which `String()` turns into "[object Object]". */
function errText(e: unknown): string {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === "string") return e;
  try {
    const s = JSON.stringify(e);
    if (s && s !== "{}") return s;
  } catch {
    /* cyclic */
  }
  const msg = (e as { message?: unknown })?.message;
  return typeof msg === "string" && msg ? msg : Object.prototype.toString.call(e);
}

export class RiveOverlayController {
  private rive: Rive;
  private canvas: HTMLCanvasElement;
  private inst: ViewModelInstance | null = null;
  private ready = false;
  private pending: Record<string, OverlayInput> = {};
  /** Set by destroy() or by a failed load: every wasm call after this would fault. */
  private dead = false;
  private rendering = true;
  private readonly onError?: (msg: string) => void;
  private readonly onFail?: (msg: string) => void;

  // Chromium drops the oldest WebGL context of a page past its limit, and a GPU reset drops all of them.
  // Rive does not handle a context restore, so the overlay stops and says why, in place of a blank box.
  private readonly onContextLost = (): void => {
    this.fail("WebGL context lost", t("stageui.overlay.webglLost"));
  };

  constructor(canvas: HTMLCanvasElement, opts: RiveOverlayOptions) {
    this.canvas = canvas;
    this.onError = opts.onError;
    this.onFail = opts.onFail;
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    const useAutoBind = !opts.viewModel;
    this.rive = new Rive({
      canvas,
      buffer: opts.buffer,
      autoplay: true,
      autoBind: useAutoBind,
      artboard: opts.artboard ?? undefined,
      stateMachines: opts.stateMachine ? [opts.stateMachine] : undefined,
      onLoad: () => {
        if (this.dead) return;
        try {
          if (opts.viewModel) {
            const vm = this.rive.viewModelByName(opts.viewModel);
            const inst = vm?.defaultInstance() ?? vm?.instanceByIndex(0) ?? null;
            if (inst) {
              this.rive.bindViewModelInstance(inst);
              this.inst = inst;
            } else {
              opts.onError?.(`view model '${opts.viewModel}' not found in .riv`);
            }
          } else {
            this.inst = this.rive.viewModelInstance;
          }
          // Not while the overlay is display:none - see resize().
          this.resize();
          this.ready = true;
          const p = this.pending;
          this.pending = {};
          this.apply(p);
          // Rive starts its loop after this callback returns, also for an overlay that is hidden at the time.
          // A microtask runs after that start, so the stop holds.
          queueMicrotask(() => {
            if (!this.dead && !this.rendering) this.rive.stopRendering();
          });
          opts.onReady?.();
        } catch (e) {
          this.fail(errText(e));
        }
      },
      // A failed load leaves a WebGL2 context on the canvas. Release it
      onLoadError: (e) => this.fail(errText(e)),
    });
  }

  /** `msg` goes to the log, which stays in English. `shown` goes to the screen. */
  private fail(msg: string, shown = msg): void {
    if (this.dead) return;
    this.dead = true;
    this.ready = false;
    this.inst = null;
    this.pending = {};
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.onError?.(msg);
    this.onFail?.(shown);
    try {
      this.rive.cleanup();
    } catch {
      /* the context is already gone */
    }
  }

  /** Apply a batch of view-model inputs (from `overlay:data` / hydration). */
  apply(inputs: Record<string, OverlayInput>): void {
    if (this.dead) return;
    for (const [path, input] of Object.entries(inputs)) {
      if (!this.ready || !this.inst) {
        this.pending[path] = input;
        continue;
      }
      this.set(path, input);
    }
  }

  // Each lookup splits the path, walks the view model in wasm and makes a new wrapper object.
  // The instance does not change after the load, so a handle stays valid for the life of the overlay.
  // Only found handles go in, so paths that the .riv does not have cannot grow the map.
  private handles = new Map<string, object>();
  private handle<T extends object>(type: string, path: string, look: () => T | null): T | null {
    const key = `${type}\u0000${path}`;
    const hit = this.handles.get(key) as T | undefined;
    if (hit) return hit;
    const h = look();
    if (h) this.handles.set(key, h);
    return h;
  }

  private set(path: string, input: OverlayInput): void {
    const inst = this.inst;
    if (!inst || this.dead) return;
    switch (input.t) {
      case "number": {
        // NaN or Infinity reaches the wasm heap as a raw double and can fault it.
        const v = Number(input.v);
        if (!Number.isFinite(v)) break;
        const h = this.handle("number", path, () => inst.number(path));
        if (h) h.value = v;
        break;
      }
      case "bool": {
        const h = this.handle("bool", path, () => inst.boolean(path));
        if (h) h.value = Boolean(input.v);
        break;
      }
      case "string": {
        const h = this.handle("string", path, () => inst.string(path));
        if (h) h.value = String(input.v);
        break;
      }
      case "enum": {
        const h = this.handle("enum", path, () => inst.enum(path));
        if (h) h.value = String(input.v);
        break;
      }
      case "color": {
        const argb = Number(input.v) >>> 0;
        const h = this.handle("color", path, () => inst.color(path));
        if (h) h.argb((argb >>> 24) & 0xff, (argb >>> 16) & 0xff, (argb >>> 8) & 0xff, argb & 0xff);
        break;
      }
      case "trigger": {
        this.handle("trigger", path, () => inst.trigger(path))?.trigger();
        break;
      }
    }
  }

  /**
   * Rive pauses its loop by itself only when the page goes hidden, and the stage page never does. So a hidden
   * overlay (display:none) still advances and draws each frame. When the loop starts again, Rive advances by
   * the time that passed, and animations continue from where they would be if they had never stopped.
   */
  setRendering(on: boolean): void {
    if (this.rendering === on) return;
    this.rendering = on;
    if (!this.ready || this.dead) return;
    if (on) this.rive.startRendering();
    else this.rive.stopRendering();
  }

  /** True once the canvas has a CSS box. A hidden overlay (display:none) has none. */
  hasBox(): boolean {
    const r = this.canvas.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /**
   * Rive sizes its drawing surface from the canvas's CSS box. A hidden overlay
   * measures 0x0, and the WebGL2 renderer faults on a 0x0 surface
   */
  resize(): void {
    if (this.dead || !this.hasBox()) return;
    try {
      this.rive.resizeDrawingSurfaceToCanvas();
    } catch {
      /* not yet loaded */
    }
  }

  destroy(): void {
    if (this.dead) return;
    this.dead = true;
    this.ready = false;
    this.inst = null;
    this.pending = {};
    // Before cleanup, which can release the context and fire the event.
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    try {
      this.rive.cleanup();
    } catch {
      /* ignore */
    }
  }
}
