import type { Clocks, GameResult } from "../game/types";

export interface OpponentEvents {
  /** The opponent played this move (UCI). */
  move: (uci: string) => void;
  clock: (clocks: Clocks) => void;
  end: (result: GameResult) => void;
  message: (text: string) => void;
  /** Engine evaluation (centipawns, White's view). Only the computer opponent sends it. */
  evaluation?: (cp: number | null) => void;
}

export interface Opponent {
  readonly name: string;
  /** Whether engine help (evaluation) may be shown: never against a human. */
  readonly allowsAssist: boolean;
  connect: (events: OpponentEvents) => void;
  /** The player made `uci`; `moves` is the whole game so far, including it. */
  userMoved: (uci: string, moves: string[]) => void;
  /** It's the opponent's turn after `moves` (used at the start, e.g. when the computer plays White). */
  requestMove: (moves: string[]) => void;
  /** The game was changed to `moves` (a misread move corrected): forget any move being prepared. */
  takeback?: (moves: string[]) => void;
  resign: () => void;
  offerDraw?: () => void;
  dispose: () => void;
}
