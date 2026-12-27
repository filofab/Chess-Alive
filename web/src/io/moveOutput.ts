import type { MoveInfo } from "../chess/rules";
import type { GameResult, GameSnapshot } from "../game/types";

/**
 * Where the game tells the player what happened. Today: the phone (voice; the AR reads the snapshot).
 * Later: the hub for the XREAL glasses, and a robotic board that moves the opponent's pieces itself.
 */
export interface MoveOutput {
  opponentMoved?: (move: MoveInfo, snapshot: GameSnapshot) => void;
  executed?: (snapshot: GameSnapshot) => void;
  mismatch?: (snapshot: GameSnapshot) => void;
  /** A move of the player's may have been misread (snapshot.doubt). */
  doubt?: (snapshot: GameSnapshot) => void;
  gameOver?: (result: GameResult, snapshot: GameSnapshot) => void;
  message?: (text: string) => void;
  /** Called on every change. */
  state?: (snapshot: GameSnapshot) => void;
}

/** Sends every event to several outputs. */
export const fanOut = (outputs: MoveOutput[]): MoveOutput => ({
  opponentMoved: (m, s) => outputs.forEach((o) => o.opponentMoved?.(m, s)),
  executed: (s) => outputs.forEach((o) => o.executed?.(s)),
  mismatch: (s) => outputs.forEach((o) => o.mismatch?.(s)),
  doubt: (s) => outputs.forEach((o) => o.doubt?.(s)),
  gameOver: (r, s) => outputs.forEach((o) => o.gameOver?.(r, s)),
  message: (t) => outputs.forEach((o) => o.message?.(t)),
  state: (s) => outputs.forEach((o) => o.state?.(s))
});
