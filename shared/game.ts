// The game as plain JSON data: what the iPhone (the only authority on the game) publishes, and what the hub relays to
// the glasses. No behaviour here, only types, so the web app, the hub and the Unity app (via protocol.md) agree.

export type Color = "white" | "black";
export type Role = "pawn" | "knight" | "bishop" | "rook" | "queen" | "king";

export interface Piece {
  role: Role;
  color: Color;
}

/** Everything a display needs to show one move. Squares are names like "e4". */
export interface MoveInfo {
  uci: string;
  san: string;
  from: string;
  to: string;
  piece: Piece;
  /** Square of the captured piece (differs from `to` for en passant). */
  captured?: { square: string; piece: Piece };
  /** Rook move for castling. */
  castle?: { side: "king" | "queen"; rookFrom: string; rookTo: string };
  promotion?: Role;
  enPassant: boolean;
  check: boolean;
  mate: boolean;
  /** Side that played it. */
  color: Color;
}

/** A square that stays wrong on the board: FEN letters ("N", "p") or null for empty. */
export interface SquareDiff {
  square: string;
  expected: string | null;
  seen: string | null;
}

export type Mode = "computer" | "lichess" | "record";

export type Phase =
  | "waitingUser" // the player is to move on the board
  | "opponentThinking" // waiting for the computer / remote player
  | "opponentToExecute" // the opponent moved: the player must copy it onto the board
  | "over";

export interface Clocks {
  white: number; // ms left
  black: number;
  /** Side whose clock runs, or null. */
  running: Color | null;
  /** Date.now() (epoch ms) when these values were read, to count down locally on any device. */
  at: number;
}

export interface GameResult {
  winner: Color | null;
  /** Italian text, e.g. "Scacco matto". */
  reason: string;
}

/**
 * The recogniser reported a move of the player's, but the board doesn't look like it afterwards (e.g. the starting
 * square still shows a piece): the move may have been misread.
 */
export interface MoveDoubt {
  move: MoveInfo;
  /** Italian, e.g. "in f2 vedo ancora un pezzo". */
  reason: string;
  /** Whether the move can still be corrected (not on Lichess, where it has been sent). */
  canCorrect: boolean;
}

/** The player is entering the move they really played, in place of a misread one. */
export interface Correction {
  /** The position before the move being corrected. */
  fen: string;
  /** SAN of the move being replaced. */
  replacing: string;
}

/** Everything a display needs: the phone's AR, the glasses panel (via the hub), the archive. */
export interface GameSnapshot {
  mode: Mode;
  phase: Phase;
  userColor: Color | null; // null when only recording
  opponentName: string;
  startFen: string;
  moves: string[]; // UCI
  sans: string[];
  fen: string;
  turn: Color;
  lastMove: MoveInfo | null;
  /** The opponent's move the player still has to copy onto the board. */
  pending: MoveInfo | null;
  /** Squares that stay wrong on the board. */
  mismatch: SquareDiff[];
  /** King in check, as a square name. */
  checkSquare: string | null;
  clocks: Clocks | null;
  result: GameResult | null;
  /** Engine evaluation in centipawns from White's view; only ever set against the computer. */
  evalCp: number | null;
  message: string | null;
  /** A move of the player's that may have been misread, to confirm or correct. */
  doubt: MoveDoubt | null;
  correcting: Correction | null;
}
