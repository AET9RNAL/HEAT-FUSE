import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readNotificationInit,
  readOverlayDeclaration,
  readPlayOptions,
  readRectUpdate,
  readSize,
} from "../src/host/decode.js";

// Each value goes through JSON first, as it does on the IPC link.
const wire = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

test("a full declaration reads back unchanged", () => {
  const decl = {
    id: "bar",
    kind: "rive",
    asset: "rive/bar.riv",
    size: { w: 300, h: 200 },
    artboard: "Main",
    stateMachine: "sm",
    viewModel: "vm",
    defaultRect: { x: 10, y: 20, w: 300, h: 200, rot: 90, opacity: 0.5 },
    positionConfigKey: "pos",
    interactive: true,
  };
  assert.deepEqual(readOverlayDeclaration(wire(decl)), { decl });
});

test("a minimal declaration gets no optional fields", () => {
  const { decl } = readOverlayDeclaration(wire({ id: "v", kind: "vue", asset: "V.vue", size: { w: 1, h: 2 } }));
  assert.deepEqual(decl, { id: "v", kind: "vue", asset: "V.vue", size: { w: 1, h: 2 } });
});

test("numeric strings keep working, because the stage did arithmetic on them", () => {
  const { decl } = readOverlayDeclaration(
    wire({ id: "v", kind: "vue", asset: "V.vue", size: { w: "300", h: "50" }, defaultRect: { x: "5", y: "6" } }),
  );
  assert.deepEqual(decl?.size, { w: 300, h: 50 });
  assert.equal(decl?.defaultRect?.x, 5);
  assert.equal(decl?.defaultRect?.y, 6);
});

test("a declaration with no id gets a reason", () => {
  assert.match(readOverlayDeclaration(wire({ kind: "vue" })).error ?? "", /no string id/);
  assert.match(readOverlayDeclaration(null).error ?? "", /no string id/);
});

// The stage shows "unsupported overlay kind" in the box, which the developer sees.
test("an unknown kind reaches the stage unchanged", () => {
  assert.equal(readOverlayDeclaration(wire({ id: "x", kind: "html" })).decl?.kind, "html");
});

test("names that are not strings are dropped, and the config key becomes text", () => {
  const { decl } = readOverlayDeclaration(
    wire({ id: "x", kind: "rive", asset: "a.riv", size: { w: 1, h: 1 }, artboard: 0, positionConfigKey: 7 }),
  );
  assert.equal(decl?.artboard, undefined);
  assert.equal(decl?.positionConfigKey, "7");
});

test("a notification keeps the fields the hub reads", () => {
  assert.deepEqual(
    readNotificationInit(wire({ title: "T", message: "M", type: "warning", icon: "lock", duration: 0, id: "n" })),
    { title: "T", message: "M", type: "warning", icon: "lock", duration: 0, id: "n" },
  );
});

test("a notification with odd values gets text, or the hub default", () => {
  assert.deepEqual(readNotificationInit(wire({ id: 5, type: "loud", duration: "250" })), {
    title: "",
    id: "5",
    duration: 250,
  });
  assert.deepEqual(readNotificationInit(undefined), { title: "" });
});

test("play options keep null as a value, as the hub saw it before", () => {
  assert.deepEqual(readPlayOptions(wire({ volume: 0.5, loop: 1, rate: "2" })), { volume: 0.5, loop: true, rate: 2 });
  assert.deepEqual(readPlayOptions(wire({ volume: null })), { volume: 0 });
  assert.deepEqual(readPlayOptions(undefined), {});
});

test("a rect update marks each field that is not a number as NaN", () => {
  const r = readRectUpdate(wire({ x: 1, y: "2", w: 3, rot: 45 }));
  assert.equal(r.x, 1);
  assert.ok(Number.isNaN(r.y));
  assert.equal(r.w, 3);
  assert.ok(Number.isNaN(r.h));
  assert.equal(r.rot, 45);
  assert.equal("opacity" in r, false);
});

test("a size takes numbers and numeric strings", () => {
  assert.deepEqual(readSize(wire({ w: "10", h: 20 })), { w: 10, h: 20 });
  const bad = readSize(undefined);
  assert.ok(Number.isNaN(bad.w) && Number.isNaN(bad.h));
});
