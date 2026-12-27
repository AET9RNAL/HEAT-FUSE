import { reactive, type Directive } from "vue";
import type { TipAnchor } from "../utils/tipPlacement";

const DEFAULT_SHOW_DELAY = 720;

/** An image (.png, .jpg, .webp, .gif) or a video (.webm, .mp4) above the tooltip text. A video plays muted, in a loop. */
export interface TipMedia {
  /** An imported asset, a data: URL, or an https: URL. The Content-Security-Policy of the App blocks other sources. */
  src: string;
  /** In CSS pixels. The default is 240. */
  width?: number;
  /** In CSS pixels. The default follows from the width and the aspect ratio of the file. */
  height?: number;
}

export function isVideo(media: TipMedia): boolean {
  return /^data:video\/|\.(?:webm|mp4)(?:[?#]|$)/i.test(media.src);
}

export interface TipOptions {
  /** Takes the markup of utils/richText.ts. A line break starts a new line. */
  text?: string;
  media?: TipMedia;
  /** The hover time before the tooltip shows, in milliseconds. The default is 720. */
  delay?: number;
}

/** A plain string is the same as `{ text }`. */
export type TipValue = string | TipOptions;

export const tip = reactive({
  text: "",
  media: null as TipMedia | null,
  anchor: { x: 0, top: 0, bottom: 0 } as TipAnchor,
  visible: false,
});

const values = new WeakMap<HTMLElement, TipValue | undefined>();

let timer: number | null = null;
/** The element whose tooltip is visible or waits for its delay. */
let owner: HTMLElement | null = null;
/** Keeps an image in the image cache during the delay, so that the box has its final size when it shows. */
let preload: HTMLImageElement | null = null;

function clearTimer(): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
}

export function hideTip(): void {
  clearTimer();
  owner = null;
  preload = null;
  tip.visible = false;
}

/** Hide the tooltip only when it belongs to `el`, so that an unrelated element that re-renders does not close it. */
export function releaseTip(el: HTMLElement): void {
  if (owner === el) hideTip();
}

/** Show the tooltip for `el` after the hover delay. A value with no text and no media is a no-op. */
export function scheduleTip(el: HTMLElement, value: TipValue | undefined): void {
  const options = typeof value === "string" ? { text: value } : value;
  if (!options?.text && !options?.media) return;
  clearTimer();
  owner = el;
  if (options.media && !isVideo(options.media)) {
    preload = new Image();
    preload.src = options.media.src;
  }
  timer = window.setTimeout(() => showFor(el, options), options.delay ?? DEFAULT_SHOW_DELAY);
}

function showFor(el: HTMLElement, options: TipOptions): void {
  const box = el.getBoundingClientRect();
  tip.text = options.text ?? "";
  tip.media = options.media ?? null;
  tip.anchor = { x: box.left + box.width / 2, top: box.top, bottom: box.bottom };
  tip.visible = true;
}

export const vTip: Directive<HTMLElement, TipValue | undefined> = {
  mounted(el, binding) {
    const enter = (): void => scheduleTip(el, values.get(el));
    const leave = (): void => hideTip();
    values.set(el, binding.value);
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointerdown", leave);
    (el as HTMLElement & { _tipCleanup?: () => void })._tipCleanup = () => {
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointerdown", leave);
    };
  },
  updated(el, binding) {
    values.set(el, binding.value);
    if (!binding.value) releaseTip(el);
  },
  unmounted(el) {
    (el as HTMLElement & { _tipCleanup?: () => void })._tipCleanup?.();
    releaseTip(el);
  },
};
