import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { hideTip, isVideo, releaseTip, scheduleTip, tip } from "../src/directives/vTip.ts";

// The directive uses only these parts of the browser.
Object.assign(globalThis, { window: globalThis, Image: class { src = ""; } });

const element = (): HTMLElement =>
  ({ getBoundingClientRect: () => ({ left: 100, top: 40, bottom: 60, width: 50 }) }) as unknown as HTMLElement;

mock.timers.enable({ apis: ["setTimeout"] });
beforeEach(() => hideTip());

test("a plain string shows after the default delay", () => {
  scheduleTip(element(), "Close");
  mock.timers.tick(719);
  assert.equal(tip.visible, false);
  mock.timers.tick(1);
  assert.equal(tip.visible, true);
  assert.equal(tip.text, "Close");
  assert.equal(tip.media, null);
  assert.deepEqual({ ...tip.anchor }, { x: 125, top: 40, bottom: 60 });
});

test("a tooltip can set its own delay, including zero", () => {
  scheduleTip(element(), { text: "Slow", delay: 2000 });
  mock.timers.tick(1999);
  assert.equal(tip.visible, false);
  mock.timers.tick(1);
  assert.equal(tip.visible, true);

  hideTip();
  scheduleTip(element(), { text: "Now", delay: 0 });
  mock.timers.tick(1);
  assert.equal(tip.visible, true);
});

test("media shows with no text, and a later text tooltip does not keep it", () => {
  scheduleTip(element(), { media: { src: "a.gif", width: 360, height: 200 } });
  mock.timers.tick(720);
  assert.equal(tip.visible, true);
  assert.deepEqual({ ...tip.media }, { src: "a.gif", width: 360, height: 200 });

  hideTip();
  scheduleTip(element(), "Text");
  mock.timers.tick(720);
  assert.equal(tip.media, null);
});

test("only video files count as video", () => {
  for (const src of ["/src/assets/ftue/WG.webm", "./assets/STEAM-a1b2.webm", "a.MP4?t=1", "data:video/webm;base64,AA"]) {
    assert.equal(isVideo({ src }), true, src);
  }
  for (const src of ["a.gif", "a.webp", "webm.png", "data:image/png;base64,AA"]) assert.equal(isVideo({ src }), false, src);
});

test("a value with no text and no media shows nothing", () => {
  for (const value of [undefined, "", {}, { delay: 0 }]) scheduleTip(element(), value);
  mock.timers.tick(5000);
  assert.equal(tip.visible, false);
});

test("only the element that owns the tooltip can release it", () => {
  const owner = element();
  scheduleTip(owner, "Mine");
  mock.timers.tick(720);
  releaseTip(element());
  assert.equal(tip.visible, true);
  releaseTip(owner);
  assert.equal(tip.visible, false);
});
