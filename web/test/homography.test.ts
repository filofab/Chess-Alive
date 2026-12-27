import { describe, expect, it } from "vitest";
import {
  apply,
  boardToImage,
  type BoardCorners,
  cornersFromFit,
  imageToSquare,
  invert,
  labelTappedCorners,
  type Point,
  squareCenter
} from "../src/ar/homography";

// A board seen in perspective from White's side: rank 1 near the bottom of the image, wider than rank 8
const corners: BoardCorners = { a1: [100, 900], h1: [900, 900], h8: [750, 300], a8: [250, 300] };

const close = (p: Point, q: Point) => {
  expect(p[0]).toBeCloseTo(q[0], 6);
  expect(p[1]).toBeCloseTo(q[1], 6);
};

describe("homography", () => {
  it("maps the board corners exactly", () => {
    const h = boardToImage(corners)!;
    close(apply(h, [0, 0]), corners.a1);
    close(apply(h, [8, 0]), corners.h1);
    close(apply(h, [8, 8]), corners.h8);
    close(apply(h, [0, 8]), corners.a8);
  });

  it("keeps straight lines straight and compresses far ranks", () => {
    const h = boardToImage(corners)!;
    // the d/e file boundary (u = 4) is the axis of symmetry: vertical in the image
    const near = apply(h, [4, 0.5]);
    const far = apply(h, [4, 7.5]);
    expect(near[0]).toBeCloseTo(far[0], 6);
    expect(apply(h, squareCenter("e1"))[0]).toBeGreaterThan(near[0]);
    // rank 1 squares look taller than rank 8 squares
    const r1 = apply(h, [4, 1])[1] - apply(h, [4, 0])[1];
    const r8 = apply(h, [4, 8])[1] - apply(h, [4, 7])[1];
    expect(Math.abs(r1)).toBeGreaterThan(Math.abs(r8));
  });

  it("finds the square under an image point", () => {
    const h = boardToImage(corners)!;
    const hInv = invert(h)!;
    for (const sq of ["a1", "e4", "h8", "d7", "g2"]) {
      expect(imageToSquare(hInv, apply(h, squareCenter(sq)))).toBe(sq);
    }
    expect(imageToSquare(hInv, [10, 10])).toBeNull();
  });

  it("reads the recorder's fit order a8, h8, h1, a1", () => {
    const c = cornersFromFit([corners.a8, corners.h8, corners.h1, corners.a1]);
    expect(c).toEqual(corners);
  });

  it("labels tapped corners from an orientation", () => {
    const taps: Point[] = [corners.h1, corners.a8, corners.a1, corners.h8];
    // White's view: top-left is a8, then h8, h1, a1 clockwise
    expect(labelTappedCorners(taps, ["a8", "h8", "h1", "a1"])).toEqual(corners);
  });
});
