// Perspective mapping between the board plane and the camera image.
//
// Board coordinates: u along the files (a = 0 .. h = 8), v along the ranks (rank 1 = 0 .. rank 8 = 8),
// so the outer corner of a1 is (0, 0) and of h8 is (8, 8). The centre of e4 is (4.5, 3.5).

export type Point = [number, number];
export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** Image positions of the four outer board corners. */
export interface BoardCorners {
  a1: Point;
  h1: Point;
  h8: Point;
  a8: Point;
}

/** Solves A x = b (n x n) by Gaussian elimination with partial pivoting. */
const solve = (a: number[][], b: number[]): number[] | null => {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) {
        pivot = r;
      }
    }
    if (Math.abs(m[pivot][col]) < 1e-12) {
      return null;
    }
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r !== col) {
        const f = m[r][col] / m[col][col];
        for (let c = col; c <= n; c++) {
          m[r][c] -= f * m[col][c];
        }
      }
    }
  }
  return m.map((row, i) => row[n] / row[i]);
};

/** Homography H (h33 = 1) such that dst ~ H * src, from four point pairs. */
export const homographyFrom4 = (src: Point[], dst: Point[]): Mat3 | null => {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(a, b);
  return h ? ([...h, 1] as Mat3) : null;
};

export const apply = (h: Mat3, [x, y]: Point): Point => {
  const w = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w];
};

export const invert = (h: Mat3): Mat3 | null => {
  const [a, b, c, d, e, f, g, i, j] = h;
  const A = e * j - f * i;
  const B = -(d * j - f * g);
  const C = d * i - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) {
    return null;
  }
  const inv = [
    A,
    -(b * j - c * i),
    b * f - c * e,
    B,
    a * j - c * g,
    -(a * f - c * d),
    C,
    -(a * i - b * g),
    a * e - b * d
  ].map((x) => x / det);
  return inv as Mat3;
};

const BOARD_CORNERS: Point[] = [
  [0, 0],
  [8, 0],
  [8, 8],
  [0, 8]
];

/** Board plane -> image. */
export const boardToImage = (c: BoardCorners): Mat3 | null => homographyFrom4(BOARD_CORNERS, [c.a1, c.h1, c.h8, c.a8]);

/** Centre of a square ("e4") in board coordinates. */
export const squareCenter = (sq: string): Point => ["abcdefgh".indexOf(sq[0]) + 0.5, Number(sq[1]) - 0.5];

/** The four corners of a square in board coordinates, inset by `inset` squares. */
export const squarePolygon = (sq: string, inset = 0): Point[] => {
  const f = "abcdefgh".indexOf(sq[0]);
  const r = Number(sq[1]) - 1;
  return [
    [f + inset, r + inset],
    [f + 1 - inset, r + inset],
    [f + 1 - inset, r + 1 - inset],
    [f + inset, r + 1 - inset]
  ];
};

/** The square under an image point, or null if outside the board. */
export const imageToSquare = (hInv: Mat3, p: Point): string | null => {
  const [u, v] = apply(hInv, p);
  if (u < 0 || u >= 8 || v < 0 || v >= 8) {
    return null;
  }
  return `${"abcdefgh"[Math.floor(u)]}${Math.floor(v) + 1}`;
};

/**
 * Corners from the recorder's board fit, which lists them as a8, h8, h1, a1.
 */
export const cornersFromFit = (fit: [Point, Point, Point, Point]): BoardCorners => ({
  a8: fit[0],
  h8: fit[1],
  h1: fit[2],
  a1: fit[3]
});

/**
 * Four points tapped by the user, in any order, labelled using a known orientation: `topLeft` is the name of the
 * corner nearest the top-left of the image (e.g. from the recorder's onOrientation, or the user's side).
 */
export const labelTappedCorners = (points: Point[], clockwiseFromTopLeft: [string, string, string, string]): BoardCorners => {
  // Sort clockwise around the centroid, starting from the point nearest the top-left
  const cx = points.reduce((s, p) => s + p[0], 0) / 4;
  const cy = points.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...points].sort(
    (p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx)
  );
  // atan2 in image coordinates (y down) increases clockwise; rotate so the first is the top-left-most
  let start = 0;
  let best = Number.POSITIVE_INFINITY;
  sorted.forEach((p, i) => {
    const d = p[0] + p[1];
    if (d < best) {
      best = d;
      start = i;
    }
  });
  const ordered = [0, 1, 2, 3].map((k) => sorted[(start + k) % 4]);
  const out: Partial<BoardCorners> = {};
  clockwiseFromTopLeft.forEach((name, i) => {
    out[name as keyof BoardCorners] = ordered[i];
  });
  return out as BoardCorners;
};

/** Mean distance in pixels between two corner sets. */
export const cornerDistance = (a: BoardCorners, b: BoardCorners): number =>
  (["a1", "h1", "h8", "a8"] as const).reduce(
    (s, k) => s + Math.hypot(a[k][0] - b[k][0], a[k][1] - b[k][1]),
    0
  ) / 4;

/** Moves `a` a fraction `t` of the way towards `b`. */
export const blendCorners = (a: BoardCorners, b: BoardCorners, t: number): BoardCorners => {
  const mix = (p: Point, q: Point): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  return { a1: mix(a.a1, b.a1), h1: mix(a.h1, b.h1), h8: mix(a.h8, b.h8), a8: mix(a.a8, b.a8) };
};
