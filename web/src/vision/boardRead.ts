import type { SquareDiff } from "@shared/game";

// Turns the recogniser's per-square probabilities into a board, and compares it with the expected position.

// Label order of the model's 13 outputs (from @chesscam/recorder): black pieces, white pieces, empty
const LABELS = ["b", "k", "n", "p", "q", "r", "B", "K", "N", "P", "Q", "R", "."];

/** Per square (a1..h8): a FEN letter, null for empty, or undefined when the model isn't sure (e.g. a hand). */
export type BoardRead = (string | null | undefined)[];

export const readBoard = (update: number[][], minConfidence = 0.6): BoardRead =>
  update.map((probs) => {
    let best = 0;
    for (let i = 1; i < probs.length; i++) {
      if (probs[i] > probs[best]) {
        best = i;
      }
    }
    if (probs[best] < minConfidence) {
      return undefined;
    }
    return LABELS[best] === "." ? null : LABELS[best];
  });

export type { SquareDiff } from "@shared/game";

const squareName = (i: number) => `${"abcdefgh"[i % 8]}${Math.floor(i / 8) + 1}`;

/**
 * Squares where the board confidently shows something other than expected. By default only occupancy and colour
 * count: the model sometimes confuses similar pieces (e.g. bishop and pawn from far away), which isn't worth
 * bothering the player about.
 */
export const diffBoard = (expected: (string | null)[], seen: BoardRead, strict = false): SquareDiff[] => {
  const diffs: SquareDiff[] = [];
  for (let i = 0; i < 64; i++) {
    const s = seen[i];
    if (s === undefined) {
      continue;
    }
    const e = expected[i];
    const same = strict ? e === s : colourOf(e) === colourOf(s);
    if (!same) {
      diffs.push({ square: squareName(i), expected: e, seen: s });
    }
  }
  return diffs;
};

const colourOf = (letter: string | null): "w" | "b" | null => {
  if (letter === null) {
    return null;
  }
  return letter === letter.toUpperCase() ? "w" : "b";
};

/** Whether all of `squares` confidently show what is expected (colour and occupancy). */
export const squaresMatch = (expected: (string | null)[], seen: BoardRead, squares: string[]): boolean =>
  squares.every((sq) => {
    const i = "abcdefgh".indexOf(sq[0]) + (Number(sq[1]) - 1) * 8;
    const s = seen[i];
    return s !== undefined && colourOf(s) === colourOf(expected[i]);
  });
