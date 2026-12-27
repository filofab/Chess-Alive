import { beforeEach, describe, expect, it } from "vitest";
import { type GestureEvent, Gestures, type Hand, nearBoard } from "../src/game/gestures";

const ASPECT = 16 / 9;
/** A hand with its palm 0.1 high; `pinch`: distance between thumb and forefinger, compared with the palm. */
const hand = (x: number, y: number, pinch: number, thumbUp = false): Hand => {
  const points = Array.from({ length: 21 }, () => ({ x, y: y + 0.1 }));
  points[0] = { x, y: y + 0.2 };
  points[5] = { x, y: y + 0.1 };
  points[17] = { x: x + 0.03, y: y + 0.1 };
  points[4] = { x: x - (pinch * 0.1) / 2 / ASPECT, y };
  points[8] = { x: x + (pinch * 0.1) / 2 / ASPECT, y };
  return { points, thumbUp };
};
const BOARD = [{ x: 0.3, y: 0.9 }, { x: 0.7, y: 0.9 }, { x: 0.65, y: 0.5 }, { x: 0.35, y: 0.5 }];

let events: GestureEvent[];
let g: Gestures;
let now: number;
const see = (hands: Hand[], ms = 50, board: typeof BOARD | null = BOARD) => {
  now += ms;
  g.update(hands, board, ASPECT, now);
};
const hold = (hands: () => Hand[], ms: number, board: typeof BOARD | null = BOARD) => {
  for (let t = 0; t < ms; t += 50) see(hands(), 50, board);
};
const types = () => events.map((e) => e.type);
beforeEach(() => {
  events = [];
  g = new Gestures((e) => events.push(e));
  now = 1000;
});

describe("moving the panel", () => {
  it("takes it with a pinch held away from the board, and follows the hand until it opens", () => {
    hold(() => [hand(0.1, 0.2, 0.1)], 600);
    expect(events[0]).toEqual({ type: "held", held: true });
    hold(() => [hand(0.3, 0.3, 0.1)], 1000);
    const moved = events.filter((e) => e.type === "move").reduce((s, e) => ({ x: s.x + e.dx, y: s.y + e.dy }), { x: 0, y: 0 });
    expect(moved.x).toBeCloseTo(0.2, 2);
    expect(moved.y).toBeCloseTo(0.1, 2);
    see([hand(0.3, 0.3, 1)]);
    expect(events.at(-1)).toEqual({ type: "held", held: false });
  });

  it("ignores a hand taking a piece on the board, or only passing by", () => {
    hold(() => [hand(0.5, 0.6, 0.1)], 3000);
    let x = 0;
    hold(() => [hand((x += 0.04), 0.1, 0.1)], 1000);
    expect(events).toEqual([]);
  });

  it("doesn't let go if the hand vanishes for a moment, but does if it goes away", () => {
    hold(() => [hand(0.1, 0.2, 0.1)], 600);
    see([], 200);
    see([hand(0.1, 0.2, 0.1)]);
    expect(events.filter((e) => e.type === "held")).toHaveLength(1);
    see([], 200);
    see([], 300);
    expect(events.at(-1)).toEqual({ type: "held", held: false });
  });

  it("makes it larger with both hands, without a jump when the second one arrives", () => {
    hold(() => [hand(0.2, 0.2, 0.1)], 600);
    events = [];
    see([hand(0.2, 0.2, 0.1), hand(0.4, 0.2, 0.1)]);
    expect(events).toEqual([]);
    hold(() => [hand(0.1, 0.2, 0.1), hand(0.5, 0.2, 0.1)], 1000);
    const zoom = events.filter((e) => e.type === "zoom").reduce((p, e) => p * e.by, 1);
    expect(zoom).toBeCloseTo(2, 1);
  });
});

describe("thumb up", () => {
  it("says yes once, after being held", () => {
    hold(() => [hand(0.1, 0.2, 1, true)], 1000);
    expect(types()).not.toContain("yes");
    hold(() => [hand(0.1, 0.2, 1, true)], 3000);
    expect(types().filter((t) => t === "yes")).toHaveLength(1);
    see([], 500);
    hold(() => [hand(0.1, 0.2, 1, true)], 1500);
    expect(types().filter((t) => t === "yes")).toHaveLength(2);
  });

  it("doesn't count over the board, nor if it is brief", () => {
    hold(() => [hand(0.5, 0.6, 1, true)], 3000);
    expect(events).toEqual([]);
    hold(() => [hand(0.1, 0.2, 1, true)], 500);
    see([], 500);
    expect(types()).not.toContain("yes");
    expect(events.at(-1)).toEqual({ type: "sign", progress: 0 });
  });
});

it("knows what is near the board, however its corners are listed", () => {
  expect(nearBoard({ x: 0.5, y: 0.7 }, BOARD)).toBe(true);
  expect(nearBoard({ x: 0.5, y: 0.7 }, [...BOARD].reverse())).toBe(true);
  expect(nearBoard({ x: 0.1, y: 0.7 }, BOARD)).toBe(false);
  expect(nearBoard({ x: 0.5, y: 0.7 }, null)).toBe(false);
});
