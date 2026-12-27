// Hand signs seen by the glasses' camera, turned into commands (pure logic, tested; the hands come from vision/hands.ts).
//
// The same hands move the pieces, so a sign counts only away from the board and after being held still for a moment:
// - thumb and forefinger joined, held: takes the panel, which follows the hand until they open;
// - the same with both hands: makes the panel larger or smaller;
// - thumb up, held: "yes, go on" (start the game, move done, it's right).

/** In fractions of the picture's width and height. */
export type HandPoint = { x: number; y: number };
export interface Hand {
  /** MediaPipe's 21 points. */
  points: HandPoint[];
  thumbUp: boolean;
}

export type GestureEvent =
  | { type: "held"; held: boolean }
  /** Fractions of the picture. */
  | { type: "move"; dx: number; dy: number }
  | { type: "zoom"; by: number }
  | { type: "sign"; progress: number }
  | { type: "yes" };

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const INDEX_BASE = 5;
const LITTLE_BASE = 17;

const PINCH_ON = 0.32; // thumb to forefinger, compared with the palm
const PINCH_OFF = 0.55;
const PINCH_MS = 450;
const YES_MS = 1200;
/** A hand may vanish for a moment without letting go. */
const LOST_MS = 400;
/** Moving more than this while waiting (in palms) starts the wait again: a hand on its way to somewhere. */
const STILL = 0.5;
const SMOOTH = 0.5;

const middle = (a: HandPoint, b: HandPoint): HandPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Whether a point is inside the (convex) board outline, enlarged by `margin`. */
export const nearBoard = (p: HandPoint, board: HandPoint[] | null, margin = 0.15): boolean => {
  if (!board) return false;
  const c = { x: board.reduce((s, q) => s + q.x, 0) / board.length, y: board.reduce((s, q) => s + q.y, 0) / board.length };
  const big = board.map((q) => ({ x: c.x + (q.x - c.x) * (1 + margin), y: c.y + (q.y - c.y) * (1 + margin) }));
  let side = 0;
  for (let i = 0; i < big.length; i++) {
    const a = big[i];
    const b = big[(i + 1) % big.length];
    const s = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    if (s !== 0 && side !== 0 && s !== side) return false;
    if (s !== 0) side = s;
  }
  return true;
};

export class Gestures {
  readonly #emit: (e: GestureEvent) => void;
  /** When the hand (or both) closed, where, and how far apart the two were. */
  #pinch: { since: number; at: HandPoint; hands: number; gap: number } | null = null;
  #holding = false;
  #lastPinchAt = 0;
  #yes: { since: number; at: HandPoint; done: boolean } | null = null;
  #lastYesAt = 0;

  constructor(emit: (e: GestureEvent) => void) {
    this.#emit = emit;
  }

  /** One look at the hands. `aspect`: the picture's width over its height; `board`: its outline, if it is in sight. */
  update(hands: Hand[], board: HandPoint[] | null, aspect: number, now: number): void {
    const dist = (a: HandPoint, b: HandPoint) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
    const palm = (h: Hand) => Math.max(dist(h.points[WRIST], h.points[INDEX_BASE]), dist(h.points[INDEX_BASE], h.points[LITTLE_BASE]), 1e-3);
    const grip = (h: Hand) => middle(h.points[THUMB_TIP], h.points[INDEX_TIP]);

    // --- Holding the panel
    const limit = this.#holding ? PINCH_OFF : PINCH_ON;
    // Once taken, the panel may be carried over the board too
    const closed = hands.filter(
      (h) => !h.thumbUp && dist(h.points[THUMB_TIP], h.points[INDEX_TIP]) < limit * palm(h) && (this.#holding || !nearBoard(grip(h), board))
    );
    if (closed.length > 0) {
      const at = closed.length > 1 ? middle(grip(closed[0]), grip(closed[1])) : grip(closed[0]);
      const gap = closed.length > 1 ? dist(grip(closed[0]), grip(closed[1])) : 0;
      const p = this.#pinch;
      this.#lastPinchAt = now;
      if (!p || p.hands !== closed.length) {
        // Also when the second hand arrives or leaves: the middle jumps, the panel must not
        this.#pinch = { since: now, at, hands: closed.length, gap };
      } else if (!this.#holding) {
        if (dist(p.at, at) > STILL * palm(closed[0])) this.#pinch = { since: now, at, hands: closed.length, gap };
        else if (now - p.since >= PINCH_MS) {
          this.#holding = true;
          this.#pinch = { ...p, at, gap };
          this.#emit({ type: "held", held: true });
        }
      } else {
        const next = { x: p.at.x + (at.x - p.at.x) * SMOOTH, y: p.at.y + (at.y - p.at.y) * SMOOTH };
        this.#emit({ type: "move", dx: next.x - p.at.x, dy: next.y - p.at.y });
        const nextGap = p.gap + (gap - p.gap) * SMOOTH;
        if (closed.length > 1 && p.gap > 0.02 && nextGap > 0.02) this.#emit({ type: "zoom", by: nextGap / p.gap });
        this.#pinch = { ...p, at: next, gap: nextGap };
      }
    } else if (this.#pinch && (hands.length > 0 || now - this.#lastPinchAt > LOST_MS)) {
      this.#pinch = null;
      if (this.#holding) {
        this.#holding = false;
        this.#emit({ type: "held", held: false });
      }
    }

    // --- Thumb up
    const thumb = this.#holding ? undefined : hands.find((h) => h.thumbUp && !nearBoard(h.points[INDEX_BASE], board));
    if (thumb) {
      const at = thumb.points[INDEX_BASE];
      this.#lastYesAt = now;
      if (!this.#yes || (!this.#yes.done && dist(this.#yes.at, at) > STILL * palm(thumb))) this.#yes = { since: now, at, done: false };
      if (!this.#yes.done) {
        const progress = Math.min(1, (now - this.#yes.since) / YES_MS);
        this.#emit({ type: "sign", progress });
        if (progress === 1) {
          this.#yes.done = true; // once: the hand must go away before the next one
          this.#emit({ type: "yes" });
          this.#emit({ type: "sign", progress: 0 });
        }
      }
    } else if (this.#yes && now - this.#lastYesAt > LOST_MS) {
      if (!this.#yes.done) this.#emit({ type: "sign", progress: 0 });
      this.#yes = null;
    }
  }

  /** Lets go of everything (the camera or the panel went away). */
  reset(): void {
    if (this.#holding) this.#emit({ type: "held", held: false });
    if (this.#yes && !this.#yes.done) this.#emit({ type: "sign", progress: 0 });
    this.#pinch = null;
    this.#yes = null;
    this.#holding = false;
  }
}
