import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GameSnapshot } from "../src/game/types";
import { pickScreen } from "../src/io/glassesScreen";
import { PcPanel, type ToApp, type ToPanel } from "../src/io/pcPanel";
import { cameraName, isGlassesCamera } from "../src/vision/cameras";

/** Delivers at once, to everyone but the sender, like the browser's. */
class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((e: { data: ToApp | ToPanel }) => void) | null = null;
  constructor() {
    FakeChannel.all.push(this);
  }
  postMessage(data: ToApp | ToPanel) {
    for (const c of FakeChannel.all) if (c !== this) c.onmessage?.({ data });
  }
}

let got: ToPanel[];
let panel: FakeChannel;
let app: PcPanel;
beforeEach(() => {
  vi.useFakeTimers();
  FakeChannel.all = [];
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  got = [];
  panel = new FakeChannel();
  panel.onmessage = (e) => e.data.to === "panel" && got.push(e.data);
  app = new PcPanel();
  app.start();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const say = (type: ToApp["type"]) => panel.postMessage({ to: "app", type });

it("gives a panel that opens late the game as it is now", () => {
  app.output.state?.({ fen: "x" } as GameSnapshot);
  app.boardSeen(false);
  got = [];
  say("hello");
  expect(app.isOpen()).toBe(true);
  expect(got).toEqual([
    { to: "panel", type: "state", snapshot: { fen: "x" } },
    { to: "panel", type: "board", seen: false }
  ]);
  app.clear();
  expect(got.at(-1)).toEqual({ to: "panel", type: "idle" });
});

it("knows when the panel is closed, also without a goodbye", () => {
  say("hello");
  say("bye");
  expect(app.isOpen()).toBe(false);
  say("here");
  expect(app.isOpen()).toBe(true);
  vi.advanceTimersByTime(60_000); // a covered window may keep silent for a minute
  expect(app.isOpen()).toBe(true);
  vi.advanceTimersByTime(20_000);
  expect(app.isOpen()).toBe(false);
});

it("picks the glasses' screen", () => {
  const own = { label: "Surface", isInternal: true };
  const tv = { label: "LG TV", isInternal: false };
  const xreal = { label: "XREAL One Pro", isInternal: false };
  expect(pickScreen([own, tv, xreal], own)).toBe(xreal);
  expect(pickScreen([own, tv], own)).toBe(tv);
  expect(pickScreen([own], own)).toBeNull();
});

it("tells the glasses' camera from the others", () => {
  expect(isGlassesCamera("UVC Camera 1 (3318:0436)")).toBe(true);
  expect(isGlassesCamera("Integrated Camera (04f2:b6dd)")).toBe(false);
  expect(isGlassesCamera("Surface Camera Rear")).toBe(false);
  expect(cameraName("UVC Camera 1 (3318:0436)")).toBe("Occhiali XREAL (Eye)");
});
