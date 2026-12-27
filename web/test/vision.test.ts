import { describe, expect, it } from "vitest";
import type { Point } from "../src/ar/homography";
import { diffBoard, readBoard } from "../src/vision/boardRead";

// vision.ts imports the recogniser (browser-only worker code), so test the corner tracker through a local import
const { CornerTracker } = await import("../src/vision/vision");

const fit = (a8: Point, h8: Point, h1: Point, a1: Point): [Point, Point, Point, Point] => [a8, h8, h1, a1];

describe("CornerTracker", () => {
  it("smooths small jitter and follows real jumps", () => {
    const t = new CornerTracker();
    t.update(fit([100, 100], [900, 100], [900, 900], [100, 900]));
    const c = t.update(fit([104, 100], [904, 100], [904, 900], [104, 900]));
    expect(c.a8[0]).toBeGreaterThan(100);
    expect(c.a8[0]).toBeLessThan(104);
    const moved = t.update(fit([300, 100], [1100, 100], [1100, 900], [300, 900]));
    expect(moved.a8).toEqual([300, 100]);
  });

  it("keeps the first orientation if a fit names the corners rotated", () => {
    const t = new CornerTracker();
    t.update(fit([100, 100], [900, 100], [900, 900], [100, 900]));
    // Same geometry, labels shifted by one corner
    const c = t.update(fit([900, 100], [900, 900], [100, 900], [100, 100]));
    expect(c.a8).toEqual([100, 100]);
    expect(c.h1).toEqual([900, 900]);
  });
});

describe("board reading", () => {
  const probs = (label: number, p = 0.9) => Array.from({ length: 13 }, (_, i) => (i === label ? p : (1 - p) / 12));
  it("reads letters, empty squares and unsure squares", () => {
    const update = Array.from({ length: 64 }, () => probs(12));
    update[0] = probs(11); // R on a1
    update[1] = probs(8, 0.4); // unsure
    const read = readBoard(update);
    expect(read[0]).toBe("R");
    expect(read[1]).toBeUndefined();
    expect(read[2]).toBeNull();
  });
  it("ignores piece-type confusion unless strict", () => {
    const expected = Array<string | null>(64).fill(null);
    expected[0] = "R";
    const seen = [...expected];
    seen[0] = "N";
    expect(diffBoard(expected, seen)).toEqual([]);
    expect(diffBoard(expected, seen, true)).toHaveLength(1);
  });
});
