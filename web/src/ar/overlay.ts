// Draws the AR layer over the camera image: everything is built on the board plane and projected with the
// homography, so arrows and highlights lie flat on the real board in perspective.
import type { MoveInfo } from "../chess/rules";
import type { GameSnapshot } from "../game/types";
import { ROLE_IT } from "../game/notation";
import type { SquareDiff } from "../vision/boardRead";
import { apply, type BoardCorners, boardToImage, type Mat3, type Point, squareCenter, squarePolygon } from "./homography";

export interface OverlayOptions {
  showGrid: boolean;
  /** Squares to mark red before the game starts (setup check). */
  setupDiffs?: SquareDiff[];
  /** A square the player tapped while entering a move by hand. */
  selected?: string | null;
  time: number; // ms, for pulsing
}

const COLORS = {
  from: "rgba(46, 229, 157, 0.35)",
  to: "rgba(46, 229, 157, 0.55)",
  arrow: "rgba(46, 229, 157, 0.92)",
  rook: "rgba(80, 180, 255, 0.92)",
  capture: "rgba(255, 70, 70, 0.95)",
  last: "rgba(255, 214, 10, 0.28)",
  check: "rgba(255, 40, 40, 0.5)",
  wrong: "rgba(255, 50, 50, 0.55)",
  grid: "rgba(255, 255, 255, 0.55)",
  selected: "rgba(80, 180, 255, 0.5)"
};

const path = (ctx: CanvasRenderingContext2D, h: Mat3, pts: Point[]) => {
  ctx.beginPath();
  pts.forEach((p, i) => {
    const [x, y] = apply(h, p);
    if (i === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.closePath();
};

const fillSquare = (ctx: CanvasRenderingContext2D, h: Mat3, sq: string, color: string, inset = 0.04) => {
  path(ctx, h, squarePolygon(sq, inset));
  ctx.fillStyle = color;
  ctx.fill();
};

const outlineSquare = (ctx: CanvasRenderingContext2D, h: Mat3, sq: string, color: string, width: number) => {
  path(ctx, h, squarePolygon(sq, 0.06));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
};

/** Size in pixels of one square near a point, to scale lines and text. */
const pixelsPerSquare = (h: Mat3, p: Point): number => {
  const a = apply(h, p);
  const b = apply(h, [p[0] + 1, p[1]]);
  const c = apply(h, [p[0], p[1] + 1]);
  return (Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - a[0], c[1] - a[1])) / 2;
};

/** An arrow lying on the board, along a polyline of board points, ending in a head. */
const drawArrow = (ctx: CanvasRenderingContext2D, h: Mat3, pts: Point[], color: string) => {
  const shaft = 0.13;
  const headLen = 0.42;
  const headW = 0.34;
  const end = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const len = Math.hypot(end[0] - prev[0], end[1] - prev[1]);
  const ux = (end[0] - prev[0]) / len;
  const uy = (end[1] - prev[1]) / len;
  const base: Point = [end[0] - ux * headLen, end[1] - uy * headLen];
  const line = [...pts.slice(0, -1), base];
  // Shaft: one quad per segment, offset either side on the board plane
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.lineWidth = 2;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ox = (-(b[1] - a[1]) / l) * shaft;
    const oy = ((b[0] - a[0]) / l) * shaft;
    path(ctx, h, [
      [a[0] + ox, a[1] + oy],
      [b[0] + ox, b[1] + oy],
      [b[0] - ox, b[1] - oy],
      [a[0] - ox, a[1] - oy]
    ]);
    ctx.fill();
  }
  // Round joint at corners (knight moves)
  for (let i = 1; i < line.length - 1; i++) {
    const r = pixelsPerSquare(h, line[i]) * shaft;
    const [x, y] = apply(h, line[i]);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const nx = -uy;
  const ny = ux;
  path(ctx, h, [end, [base[0] + nx * headW, base[1] + ny * headW], [base[0] - nx * headW, base[1] - ny * headW]]);
  ctx.fill();
  ctx.stroke();
};

/** Route of a move on the board: straight, or an L for knights. */
const moveRoute = (m: { from: string; to: string }, knight: boolean): Point[] => {
  const a = squareCenter(m.from);
  const b = squareCenter(m.to);
  if (!knight) {
    return [a, b];
  }
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const corner: Point = Math.abs(dx) > Math.abs(dy) ? [b[0], a[1]] : [a[0], b[1]];
  return [a, corner, b];
};

const drawCross = (ctx: CanvasRenderingContext2D, h: Mat3, sq: string, color: string) => {
  const [cx, cy] = squareCenter(sq);
  const r = 0.3;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(3, pixelsPerSquare(h, [cx, cy]) * 0.1);
  ctx.lineCap = "round";
  for (const [p, q] of [
    [
      [cx - r, cy - r],
      [cx + r, cy + r]
    ],
    [
      [cx - r, cy + r],
      [cx + r, cy - r]
    ]
  ] as [Point, Point][]) {
    const [x1, y1] = apply(h, p);
    const [x2, y2] = apply(h, q);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
};

const label = (ctx: CanvasRenderingContext2D, h: Mat3, at: Point, text: string, color: string) => {
  const [x, y] = apply(h, at);
  const size = Math.max(14, pixelsPerSquare(h, at) * 0.38);
  ctx.font = `700 ${size}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = size * 0.18;
  ctx.strokeStyle = "rgba(0,0,0,0.8)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
};

const drawPending = (ctx: CanvasRenderingContext2D, h: Mat3, m: MoveInfo, pulse: number) => {
  fillSquare(ctx, h, m.from, COLORS.from);
  fillSquare(ctx, h, m.to, COLORS.to.replace("0.55", (0.35 + 0.3 * pulse).toFixed(2)));
  if (m.castle) {
    fillSquare(ctx, h, m.castle.rookFrom, "rgba(80,180,255,0.3)");
    fillSquare(ctx, h, m.castle.rookTo, "rgba(80,180,255,0.45)");
    drawArrow(ctx, h, moveRoute({ from: m.castle.rookFrom, to: m.castle.rookTo }, false), COLORS.rook);
  }
  if (m.captured) {
    // The piece to remove first
    outlineSquare(ctx, h, m.captured.square, COLORS.capture, Math.max(3, pixelsPerSquare(h, squareCenter(m.captured.square)) * 0.08));
    drawCross(ctx, h, m.captured.square, COLORS.capture);
  }
  drawArrow(ctx, h, moveRoute(m, m.piece.role === "knight"), COLORS.arrow);
  if (m.promotion) {
    const [cx, cy] = squareCenter(m.to);
    label(ctx, h, [cx, cy + 0.75], `= ${ROLE_IT[m.promotion]}`, "#2ee59d");
  }
};

/** Draws the whole AR layer. `ctx` is sized to the video's pixels. */
export const drawOverlay = (
  ctx: CanvasRenderingContext2D,
  corners: BoardCorners | null,
  snap: GameSnapshot | null,
  opts: OverlayOptions
) => {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (!corners) {
    return;
  }
  const h = boardToImage(corners);
  if (!h) {
    return;
  }
  const pulse = 0.5 + 0.5 * Math.sin(opts.time / 250);

  if (opts.showGrid || !snap) {
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= 8; i++) {
      for (const [p, q] of [
        [
          [i, 0],
          [i, 8]
        ],
        [
          [0, i],
          [8, i]
        ]
      ] as [Point, Point][]) {
        const [x1, y1] = apply(h, p);
        const [x2, y2] = apply(h, q);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
    // Corner names, to check the board is the right way round
    for (const [name, p] of [
      ["a1", [0.5, 0.5]],
      ["h1", [7.5, 0.5]],
      ["h8", [7.5, 7.5]],
      ["a8", [0.5, 7.5]]
    ] as [string, Point][]) {
      label(ctx, h, p, name, "#fff");
    }
  }

  for (const d of opts.setupDiffs ?? []) {
    fillSquare(ctx, h, d.square, COLORS.wrong);
  }

  if (snap) {
    if (snap.lastMove && !snap.pending) {
      fillSquare(ctx, h, snap.lastMove.from, COLORS.last);
      fillSquare(ctx, h, snap.lastMove.to, COLORS.last);
    }
    if (snap.checkSquare) {
      fillSquare(ctx, h, snap.checkSquare, COLORS.check.replace("0.5", (0.3 + 0.4 * pulse).toFixed(2)), 0);
    }
    if (snap.pending) {
      drawPending(ctx, h, snap.pending, pulse);
    }
    for (const d of snap.mismatch) {
      fillSquare(ctx, h, d.square, COLORS.wrong.replace("0.55", (0.35 + 0.35 * pulse).toFixed(2)));
      label(ctx, h, squareCenter(d.square), "!", "#fff");
    }
  }

  if (opts.selected) {
    fillSquare(ctx, h, opts.selected, COLORS.selected);
  }
};
