/**
 * Readers for the objects that a plugin process sends over IPC. The process can send any JSON, so each reader
 * gives the host a typed object. Each field keeps the coercion that the host and the stage applied to the raw
 * value before, so a declaration that works keeps working. The hubs still apply their own limits and defaults.
 */
import type { PlayOptions } from "../sdk/audio.js";
import type { StageNotificationInit, StageNotificationType } from "../sdk/notifications.js";
import type { OverlayDeclaration, OverlayKind, Rect, Size } from "../sdk/overlay.js";
import { asRecord } from "../utils/values.js";

const OVERLAY_KINDS: readonly OverlayKind[] = ["rive", "vue"];
const NOTIFICATION_TYPES: readonly StageNotificationType[] = ["info", "success", "warning", "error"];

/** JSON has no undefined, so a field the plugin left out arrives as a missing key. Null stays a value. */
function optNumber(v: unknown): number | undefined {
  return v === undefined ? undefined : Number(v);
}

function optBoolean(v: unknown): boolean | undefined {
  return v === undefined ? undefined : Boolean(v);
}

function isRecord(v: unknown): boolean {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** The stage did arithmetic on these fields, so numeric strings worked. Number() keeps them working. */
function readRect(v: unknown): Rect | undefined {
  if (!isRecord(v)) return undefined;
  const r = asRecord(v);
  const rect: Rect = { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
  const rot = optNumber(r.rot);
  if (rot !== undefined) rect.rot = rot;
  const opacity = optNumber(r.opacity);
  if (opacity !== undefined) rect.opacity = opacity;
  return rect;
}

export function readSize(v: unknown): Size {
  const s = asRecord(v);
  return { w: Number(s.w), h: Number(s.h) };
}

export type DeclarationRead = { decl: OverlayDeclaration; error?: undefined } | { decl?: undefined; error: string };

export function readOverlayDeclaration(v: unknown): DeclarationRead {
  const r = asRecord(v);
  if (typeof r.id !== "string" || !r.id) return { error: "the declaration has no string id" };
  const decl: OverlayDeclaration = {
    id: r.id,
    // The stage draws "unsupported overlay kind" in the overlay's box for any other value. The developer
    // sees that on screen, so an unknown kind passes through.
    kind: (OVERLAY_KINDS.find((k) => k === r.kind) ?? String(r.kind ?? "")) as OverlayKind,
    asset: String(r.asset ?? ""),
    size: readSize(r.size),
  };
  if (typeof r.artboard === "string") decl.artboard = r.artboard;
  if (typeof r.stateMachine === "string") decl.stateMachine = r.stateMachine;
  if (typeof r.viewModel === "string") decl.viewModel = r.viewModel;
  const defaultRect = readRect(r.defaultRect);
  if (defaultRect) decl.defaultRect = defaultRect;
  if (r.positionConfigKey != null) decl.positionConfigKey = String(r.positionConfigKey);
  const interactive = optBoolean(r.interactive);
  if (interactive !== undefined) decl.interactive = interactive;
  return { decl };
}

export function readNotificationInit(v: unknown): StageNotificationInit {
  const r = asRecord(v);
  const init: StageNotificationInit = { title: String(r.title ?? "") };
  if (r.message != null) init.message = String(r.message);
  const type = NOTIFICATION_TYPES.find((t) => t === r.type);
  if (type) init.type = type;
  if (typeof r.icon === "string") init.icon = r.icon;
  if (r.duration != null) init.duration = Number(r.duration);
  if (r.id != null) init.id = String(r.id);
  return init;
}

export function readPlayOptions(v: unknown): PlayOptions {
  const r = asRecord(v);
  const opts: PlayOptions = {};
  const volume = optNumber(r.volume);
  if (volume !== undefined) opts.volume = volume;
  const loop = optBoolean(r.loop);
  if (loop !== undefined) opts.loop = loop;
  const rate = optNumber(r.rate);
  if (rate !== undefined) opts.rate = rate;
  return opts;
}

/**
 * For `setRect`. The hub keeps the previous value of each field that is not a finite number, and it never
 * coerced a string. So any value that is not a number becomes NaN, which the hub treats as a field to keep.
 */
export function readRectUpdate(v: unknown): Rect {
  const r = asRecord(v);
  const n = (x: unknown): number => (typeof x === "number" ? x : NaN);
  const rect: Rect = { x: n(r.x), y: n(r.y), w: n(r.w), h: n(r.h) };
  if (typeof r.rot === "number") rect.rot = r.rot;
  if (typeof r.opacity === "number") rect.opacity = r.opacity;
  return rect;
}
