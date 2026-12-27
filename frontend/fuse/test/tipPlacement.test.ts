import { test } from "node:test";
import assert from "node:assert/strict";
import { placeTip, tipRoom } from "../src/utils/tipPlacement.ts";

const VIEW = { width: 800, height: 600 };

test("a tooltip that fits goes below the anchor, on its center", () => {
  const at = placeTip({ x: 400, top: 100, bottom: 160 }, { width: 200, height: 50 }, VIEW);
  assert.deepEqual(at, { left: 300, top: 168 });
});

test("a tall tooltip goes above the anchor when only that side has the space", () => {
  const at = placeTip({ x: 400, top: 400, bottom: 460 }, { width: 200, height: 300 }, VIEW);
  assert.deepEqual(at, { left: 300, top: 92 });
});

test("a tooltip stays inside the left and right edges", () => {
  const box = { width: 200, height: 50 };
  assert.equal(placeTip({ x: 20, top: 100, bottom: 160 }, box, VIEW).left, 8);
  assert.equal(placeTip({ x: 790, top: 100, bottom: 160 }, box, VIEW).left, 592);
});

test("a tooltip that fits on neither side stays inside the window", () => {
  const box = { width: 200, height: 400 };
  assert.equal(placeTip({ x: 400, top: 250, bottom: 310 }, box, VIEW).top, 192);
  assert.equal(placeTip({ x: 400, top: 300, bottom: 360 }, box, VIEW).top, 8);
});

test("a tooltip as tall as the room does not cover the anchor", () => {
  for (const anchor of [{ x: 400, top: 316, bottom: 380 }, { x: 400, top: 100, bottom: 160 }]) {
    const height = tipRoom(anchor, VIEW.height);
    const { top } = placeTip(anchor, { width: 200, height }, VIEW);
    assert.ok(top + height <= anchor.top || top >= anchor.bottom);
    assert.ok(top >= 0 && top + height <= VIEW.height);
  }
});

test("a tooltip larger than the window keeps its top left corner visible", () => {
  const at = placeTip({ x: 400, top: 250, bottom: 310 }, { width: 900, height: 700 }, VIEW);
  assert.deepEqual(at, { left: 8, top: 8 });
});
