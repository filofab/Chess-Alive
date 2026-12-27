// Is the real board the right way round? White must have a light square in the right-hand corner (h1). The recogniser
// was trained on such boards and uses the squares' colours to find its bearings: on a board turned by 90 degrees it
// reads the pieces one square off. So the setup screen checks the colours of the empty squares.
import { apply, type BoardCorners, boardToImage } from "../ar/homography";

export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Least difference between light and dark squares (log scale, about 5%) to tell them apart. */
const MIN_CONTRAST = 0.05;
const STEPS = [-0.18, -0.06, 0.06, 0.18];

/** Mean brightness (log scale) of the middle of each square a1..h8, or null where it is out of the picture. */
const brightness = (img: Pixels, corners: BoardCorners): (number | null)[] => {
  const h = boardToImage(corners);
  return Array.from({ length: 64 }, (_, i) => {
    if (!h) return null;
    let sum = 0;
    for (const du of STEPS) {
      for (const dv of STEPS) {
        const [x, y] = apply(h, [(i % 8) + 0.5 + du, (i >> 3) + 0.5 + dv]);
        const px = Math.round(x);
        const py = Math.round(y);
        if (px < 0 || py < 0 || px >= img.width || py >= img.height) return null;
        const o = (py * img.width + px) * 4;
        sum += Math.log(8 + 0.35 * img.data[o] + 0.55 * img.data[o + 1] + 0.1 * img.data[o + 2]);
      }
    }
    return sum / 16;
  });
};

/**
 * Compares neighbouring empty squares. `corners` in the image's own pixels; `empty`: which squares hold no piece.
 * Returns "ok", "turned" (dark and light swapped: the board is turned by 90 degrees), or null when it isn't clear.
 */
export const boardColours = (img: Pixels, corners: BoardCorners, empty: boolean[]): "ok" | "turned" | null => {
  const b = brightness(img, corners);
  let right = 0;
  let pairs = 0;
  let contrast = 0; // light minus dark, summed over the pairs
  for (let i = 0; i < 64; i++) {
    for (const j of [i % 8 < 7 ? i + 1 : -1, i + 8]) {
      if (j < 0 || j > 63 || !empty[i] || !empty[j]) continue;
      const p = b[i];
      const q = b[j];
      if (p === null || q === null) continue;
      const iLight = ((i % 8) + (i >> 3)) % 2 === 1; // a1 is dark
      pairs++;
      contrast += iLight ? p - q : q - p;
      if (p > q === iLight) right++;
    }
  }
  if (pairs < 12 || Math.abs(contrast / pairs) < MIN_CONTRAST) return null;
  const share = right / pairs;
  return share >= 0.75 ? "ok" : share <= 0.25 ? "turned" : null;
};
