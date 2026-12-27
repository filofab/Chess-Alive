// Thin helpers over the chess rules exported by @chesscam/recorder (squares are 0..63, a1 = 0, h8 = 63).
import type { MoveInfo } from "@shared/game";
import {
  type Color,
  makeBoard,
  makeSan,
  makeUci,
  type Move,
  parseUci,
  type Piece,
  Position,
  type Role,
  START_FEN
} from "@chesscam/recorder";

export type { Color, Piece, Role };
export { START_FEN };

export const FILES = "abcdefgh";

export const squareName = (sq: number): string => `${FILES[sq % 8]}${Math.floor(sq / 8) + 1}`;

export const squareIndex = (name: string): number => {
  const file = FILES.indexOf(name[0]);
  const rank = Number(name[1]) - 1;
  if (file < 0 || rank < 0 || rank > 7 || Number.isNaN(rank)) {
    throw new Error(`bad square ${name}`);
  }
  return rank * 8 + file;
};

export const fileOf = (sq: number) => sq % 8;
export const rankOf = (sq: number) => Math.floor(sq / 8);

export type { MoveInfo } from "@shared/game";

/**
 * Lichess may send castling as king-takes-own-rook (e1h1) in some contexts; the recorder uses the king's two-square
 * move (e1g1). Normalise to the latter.
 */
export const normaliseUci = (pos: Position, uci: string): string => {
  const move = parseUci(uci);
  if (!move) {
    return uci;
  }
  const piece = pos.board.get(move.from);
  const target = pos.board.get(move.to);
  if (piece?.role === "king" && target?.role === "rook" && target.color === piece.color) {
    const kingside = fileOf(move.to) > fileOf(move.from);
    const to = rankOf(move.from) * 8 + (kingside ? 6 : 2);
    return makeUci({ from: move.from, to });
  }
  return uci;
};

/** Describes a move in a position (before it is played). Returns null if illegal. */
export const describeMove = (pos: Position, uciIn: string): MoveInfo | null => {
  const uci = normaliseUci(pos, uciIn);
  const move = parseUci(uci);
  if (!move || !pos.isLegal(move)) {
    return null;
  }
  const piece = pos.board.get(move.from);
  if (!piece) {
    return null;
  }
  const san = makeSan(pos, move);
  const info: MoveInfo = {
    uci,
    san,
    from: squareName(move.from),
    to: squareName(move.to),
    piece,
    enPassant: false,
    check: false,
    mate: false,
    color: piece.color
  };
  const target = pos.board.get(move.to);
  if (target) {
    info.captured = { square: squareName(move.to), piece: target };
  } else if (piece.role === "pawn" && fileOf(move.from) !== fileOf(move.to)) {
    const capSq = rankOf(move.from) * 8 + fileOf(move.to);
    const capPiece = pos.board.get(capSq);
    if (capPiece) {
      info.captured = { square: squareName(capSq), piece: capPiece };
      info.enPassant = true;
    }
  }
  if (piece.role === "king" && Math.abs(fileOf(move.to) - fileOf(move.from)) === 2) {
    const rank = rankOf(move.from);
    const kingside = fileOf(move.to) > fileOf(move.from);
    info.castle = {
      side: kingside ? "king" : "queen",
      rookFrom: squareName(rank * 8 + (kingside ? 7 : 0)),
      rookTo: squareName(rank * 8 + (kingside ? 5 : 3))
    };
  }
  if (move.promotion) {
    info.promotion = move.promotion;
  }
  const after = pos.clone();
  after.play(move);
  info.check = after.isCheck();
  info.mate = after.isCheckmate();
  return info;
};

/** Every legal move, as UCI (a promotion as all its four choices). */
export const legalMoves = (pos: Position): string[] => {
  const moves: string[] = [];
  for (let from = 0; from < 64; from++) {
    const piece = pos.board.get(from);
    if (piece?.color !== pos.turn) continue;
    for (let to = 0; to < 64; to++) {
      const last = piece.role === "pawn" && (rankOf(to) === 0 || rankOf(to) === 7);
      for (const promotion of last ? (["queen", "knight", "rook", "bishop"] as const) : [undefined]) {
        const move = { from, to, promotion };
        if (pos.isLegal(move)) moves.push(makeUci(move));
      }
    }
  }
  return moves;
};

/** Plays a list of UCI moves from a FEN and returns the resulting position (throws on an illegal move). */
export const positionAfter = (startFen: string, ucis: readonly string[]): Position => {
  const pos = Position.fromFen(startFen);
  for (const uci of ucis) {
    const move = parseUci(normaliseUci(pos, uci));
    if (!move || !pos.isLegal(move)) {
      throw new Error(`illegal move ${uci} in ${pos.fen()}`);
    }
    pos.play(move);
  }
  return pos;
};

/** The recorder's move text ("1. e4 e5 2. Nf3") as UCI moves, using the library's own parser. */
export const movesTextToUci = (startFen: string, movesText: string): string[] => {
  if (!movesText.trim()) {
    return [];
  }
  const board = makeBoard({ moves: movesText, start: startFen });
  return board.history.map((entry) => makeUci(entry.move as Move));
};

/** The game in a PGN written by this app (`makePgn`): its starting position and moves, or null if it can't be read. */
export const parsePgn = (pgn: string): { startFen: string; moves: string[] } | null => {
  const startFen = /^\[FEN "([^"]+)"\]/m.exec(pgn)?.[1] ?? START_FEN;
  const text = pgn
    .replace(/^\[.*\]\s*$/gm, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  try {
    const moves = movesTextToUci(startFen, text);
    // The parser stops at a move it doesn't understand: don't show half a game as if it were whole
    const written = text.split(" ").filter((t) => t && !/^\d+\.+$/.test(t)).length;
    return moves.length === written ? { startFen, moves } : null;
  } catch {
    return null;
  }
};

/** UCI moves as the recorder's move text, for `recorder.setGame`. */
export const uciToMovesText = (startFen: string, ucis: readonly string[]): string => {
  const board = makeBoard({ moves: "", start: startFen });
  for (const uci of ucis) {
    if (!board.playUci(uci)) {
      throw new Error(`illegal move ${uci}`);
    }
  }
  return board.moves;
};

/** SAN list for display. */
export const uciToSans = (startFen: string, ucis: readonly string[]): string[] => {
  const pos = Position.fromFen(startFen);
  const sans: string[] = [];
  for (const uci of ucis) {
    const move = parseUci(normaliseUci(pos, uci));
    if (!move) {
      break;
    }
    sans.push(makeSan(pos, move));
    pos.play(move);
  }
  return sans;
};

/** Piece on each square (a1..h8) of a position, as FEN letters or null. */
export const boardLetters = (pos: Position): (string | null)[] =>
  Array.from({ length: 64 }, (_, sq) => {
    const p = pos.board.get(sq);
    return p ? pieceLetter(p) : null;
  });

const ROLE_LETTER: Record<Role, string> = {
  pawn: "p",
  knight: "n",
  bishop: "b",
  rook: "r",
  queen: "q",
  king: "k"
};

export const pieceLetter = (p: Piece): string => {
  const l = ROLE_LETTER[p.role];
  return p.color === "white" ? l.toUpperCase() : l;
};

export const otherColor = (c: Color): Color => (c === "white" ? "black" : "white");
