import { describe, expect, it } from "vitest";
import { apply, type BoardCorners, boardToImage, invert } from "../src/ar/homography";
import { boardLetters, positionAfter, START_FEN } from "../src/chess/rules";
import { boardColours, type Pixels } from "../src/vision/boardColours";

const corners: BoardCorners = { a1: [60, 230], h1: [330, 240], h8: [280, 50], a8: [100, 45] };
const empty = boardLetters(positionAfter(START_FEN, [])).map((x) => x === null);

/** A board drawn in perspective: warm light, uneven from left to right. */
const draw = (turned: boolean, light = 170, dark = 110): Pixels => {
  const width = 400;
  const height = 300;
  const data = new Uint8ClampedArray(width * height * 4).fill(60);
  const inv = invert(boardToImage(corners)!)!;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = apply(inv, [x, y]);
      if (u < 0 || v < 0 || u >= 8 || v >= 8) continue;
      const isLight = (Math.floor(u) + Math.floor(v)) % 2 === (turned ? 0 : 1);
      const value = (isLight ? light : dark) * (0.6 + 0.4 * (x / width));
      data.set([value, value * 0.65, value * 0.2, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
};

describe("boardColours", () => {
  it("accepts a board with a light square on White's right", () => {
    expect(boardColours(draw(false), corners, empty)).toBe("ok");
  });
  it("spots a board turned by 90 degrees", () => {
    expect(boardColours(draw(true), corners, empty)).toBe("turned");
  });
  it("doesn't guess when the squares can't be told apart", () => {
    expect(boardColours(draw(true, 120, 119), corners, empty)).toBeNull();
  });
});
