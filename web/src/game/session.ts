// The game loop: the board (through the recogniser) gives the player's moves, the opponent gives its moves, and the
// player copies those onto the board by hand. Pure logic: no DOM, no camera, so it can be tested with fakes.
import {
  boardLetters,
  type Color,
  describeMove,
  legalMoves,
  type MoveInfo,
  movesTextToUci,
  otherColor,
  positionAfter,
  squareName,
  uciToMovesText,
  uciToSans
} from "../chess/rules";
import type { MoveOutput } from "../io/moveOutput";
import { ROLE_IT } from "./notation";
import type { Opponent } from "../opponents/types";
import { type BoardRead, diffBoard, type SquareDiff, squaresMatch } from "../vision/boardRead";
import type { Clocks, GameResult, GameSnapshot, Mode, MoveDoubt, Phase } from "./types";

/** The part of the recorder the session drives. */
export interface RecorderLink {
  setGame: (change: { moves: string; fromOpponent?: boolean }) => void;
}

export interface SessionConfig {
  mode: Mode;
  userColor: Color | null;
  startFen: string;
  initialMoves?: string[];
  /** How long a wrong square must stay wrong before it is pointed out. */
  mismatchDelayMs?: number;
  /** Consecutive board reads that must show the opponent's move done. */
  executedReads?: number;
  /** Board reads used to check each move the recogniser reports, and how long the check may take. */
  verifyReads?: number;
  verifyWindowMs?: number;
  /** Reads right after the move are skipped: the hand may still be over the board. */
  verifyGraceMs?: number;
  /** Squares the player already said are right while setting up, though the camera sees them wrong. */
  ignoredSquares?: string[];
  /**
   * The camera moves (it is on the player's head) and may miss a move being made: when the board steadily shows the
   * position after one of the player's legal moves, that move is taken as played.
   */
  inferMoves?: boolean;
  /** Reads in a row, and time, for which that position must be seen. */
  inferReads?: number;
  inferMs?: number;
}

/** A move reported by the recogniser, being checked against the board reads that follow it. */
interface MoveCheck {
  info: MoveInfo;
  /** Its index in the game's moves. */
  index: number;
  since: number;
  good: number;
  bad: number;
  /** How often each square contradicted the move. */
  badSquares: Map<string, number>;
}

/** The squares a move changes. */
const moveSquares = (m: MoveInfo): string[] => {
  const squares = [m.from, m.to];
  if (m.captured) {
    squares.push(m.captured.square);
  }
  if (m.castle) {
    squares.push(m.castle.rookFrom, m.castle.rookTo);
  }
  return [...new Set(squares)];
};

const describeRole = (letter: string) =>
  ({ p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" })[letter.toLowerCase()] as keyof typeof ROLE_IT;

const squareIndexOf = (sq: string) => "abcdefgh".indexOf(sq[0]) + (Number(sq[1]) - 1) * 8;

export interface SessionDeps {
  opponent: Opponent | null;
  recorder: RecorderLink | null;
  output: MoveOutput;
  now?: () => number;
}

export class GameSession {
  readonly #config: Required<SessionConfig>;
  readonly #deps: SessionDeps;
  readonly #now: () => number;
  #moves: string[];
  #phase: Phase = "waitingUser";
  #pending: MoveInfo | null = null;
  #lastMove: MoveInfo | null = null;
  #mismatch: SquareDiff[] = [];
  /** Per square: since when it has looked wrong (unsure reads, e.g. a hand, don't reset it), and how. */
  #wrongSince = new Map<string, number>();
  #lastDiff = new Map<string, SquareDiff>();
  /** Squares the player said are right as they are: not checked again until a move touches them. */
  #ignored = new Set<string>();
  #executedCount = 0;
  /** The move the board seems to show, made while the camera was looking elsewhere. */
  #inferred: { uci: string; reads: number; since: number; missed: number } | null = null;
  #clocks: Clocks | null = null;
  #result: GameResult | null = null;
  #evalCp: number | null = null;
  #message: string | null = null;
  #check: MoveCheck | null = null;
  #doubt: MoveDoubt | null = null;
  /** Index of the doubted move in the game. */
  #doubtAt = -1;
  /** Index of the move being corrected, while the player enters the right one. */
  #correcting: number | null = null;
  #listeners = new Set<(s: GameSnapshot) => void>();

  constructor(config: SessionConfig, deps: SessionDeps) {
    this.#config = {
      initialMoves: [],
      mismatchDelayMs: 8000,
      executedReads: 2,
      verifyReads: 6,
      verifyWindowMs: 15_000,
      verifyGraceMs: 800,
      ignoredSquares: [],
      inferMoves: false,
      inferReads: 4,
      inferMs: 1500,
      ...config
    };
    this.#deps = deps;
    this.#now = deps.now ?? (() => performance.now());
    this.#moves = [...this.#config.initialMoves];
    this.#ignored = new Set(this.#config.ignoredSquares);
    positionAfter(this.#config.startFen, this.#moves); // throws early on a bad game
    if (this.#moves.length > 0) {
      const before = positionAfter(this.#config.startFen, this.#moves.slice(0, -1));
      this.#lastMove = describeMove(before, this.#moves[this.#moves.length - 1]);
    }
  }

  subscribe(listener: (s: GameSnapshot) => void): () => void {
    this.#listeners.add(listener);
    listener(this.snapshot());
    return () => this.#listeners.delete(listener);
  }

  get phase(): Phase {
    return this.#phase;
  }

  get moves(): readonly string[] {
    return this.#moves;
  }

  /** Begins the game: connects the opponent and, if it is to move, asks it for a move. */
  start(): void {
    const opp = this.#deps.opponent;
    opp?.connect({
      move: (uci) => this.onOpponentMove(uci),
      clock: (c) => {
        this.#clocks = c;
        this.#emit();
      },
      end: (r) => this.#finish(r),
      message: (t) => this.#say(t),
      evaluation: (cp) => {
        if (opp.allowsAssist) {
          this.#evalCp = cp;
          this.#emit();
        }
      }
    });
    this.#syncRecorder(false);
    if (this.#isOpponentTurn()) {
      this.#phase = "opponentThinking";
      opp?.requestMove([...this.#moves]);
    } else {
      this.#phase = "waitingUser";
    }
    this.#checkOutcome();
    this.#emit();
  }

  /** The recorder's game changed (its move text, as `game.moves`). */
  onRecorderGame(movesText: string): void {
    if (this.#phase === "over" && this.#config.mode !== "record") {
      return;
    }
    let seen: string[];
    try {
      seen = movesTextToUci(this.#config.startFen, movesText);
    } catch {
      return;
    }
    const known = this.#moves;
    if (seen.length === known.length && seen.every((m, i) => m === known[i])) {
      return;
    }
    if (this.#correcting !== null) {
      // The player is entering the right move by hand: the board is what it is, wait for them
      this.#syncRecorder(this.#pending !== null);
      return;
    }
    const isPrefix = known.every((m, i) => seen[i] === m);
    if (this.#config.mode === "record") {
      // Only recording: the recorder is right, including its own corrections of earlier moves
      this.#moves = seen;
      this.#pending = null;
      this.#updateLastMove();
      this.#checkOutcome();
      this.#emit();
      return;
    }
    if (isPrefix && seen.length === known.length + 1 && !this.#isOpponentTurn()) {
      this.#acceptUserMove(seen[seen.length - 1], false);
      return;
    }
    // Anything else (a misread, the opponent's piece moved before its move arrived): keep our game and tell the
    // recorder again what the game is.
    this.#syncRecorder(this.#pending !== null);
  }

  /** The player entered a move by hand (tapping the squares), when recognition fails. */
  manualUserMove(uci: string): boolean {
    if (this.#phase === "over" || this.#isOpponentTurn() || this.#correcting !== null) {
      return false;
    }
    return this.#acceptUserMove(uci, true);
  }

  /** The opponent played. */
  onOpponentMove(uci: string): void {
    if (this.#phase === "over" || !this.#isOpponentTurn()) {
      return;
    }
    const pos = positionAfter(this.#config.startFen, this.#moves);
    const info = describeMove(pos, uci);
    if (!info) {
      this.#say(`Mossa dell'avversario non valida: ${uci}`);
      return;
    }
    this.#moves = [...this.#moves, info.uci];
    this.#recheck(info);
    this.#pending = info;
    this.#lastMove = info;
    this.#executedCount = 0;
    this.#phase = "opponentToExecute";
    this.#resetMismatch();
    this.#syncRecorder(true);
    const snap = this.snapshot();
    this.#deps.output.opponentMoved?.(info, snap);
    this.#checkOutcome();
    this.#emit();
  }

  /** A fresh read of the board from the camera. */
  onBoardRead(read: BoardRead): void {
    if (this.#inferMove(read)) {
      return;
    }
    this.#checkMove(read);
    const expected = boardLetters(positionAfter(this.#config.startFen, this.#moves));
    if (this.#pending) {
      const p = this.#pending;
      const squares = [p.from, p.to];
      if (p.captured) {
        squares.push(p.captured.square);
      }
      if (p.castle) {
        squares.push(p.castle.rookFrom, p.castle.rookTo);
      }
      if (squaresMatch(expected, read, [...new Set(squares)])) {
        this.#executedCount++;
        if (this.#executedCount >= this.#config.executedReads) {
          this.confirmExecuted();
          return;
        }
      } else {
        this.#executedCount = 0;
      }
    }
    if (this.#config.mode === "record") {
      return;
    }
    // Squares that stay wrong for a while, other than the pending move's own squares (being moved right now). Each
    // square counts on its own, so one flickering square doesn't hold back the others.
    const moving = this.#pending ? [this.#pending.from, this.#pending.to] : [];
    const diffs = diffBoard(expected, read).filter(
      (d) => !moving.includes(d.square) && !this.#ignored.has(d.square)
    );
    const phantoms = this.#phantoms(diffs, expected);
    const now = this.#now();
    const wrongNow = new Set(diffs.map((d) => d.square));
    for (const d of diffs) {
      if (!this.#wrongSince.has(d.square)) {
        this.#wrongSince.set(d.square, now);
      }
      this.#lastDiff.set(d.square, d);
    }
    for (const sq of [...this.#wrongSince.keys()]) {
      if (!wrongNow.has(sq) && (read[squareIndexOf(sq)] !== undefined || moving.includes(sq))) {
        this.#wrongSince.delete(sq); // looks right again
        this.#lastDiff.delete(sq);
      }
    }
    const show = [...this.#wrongSince.entries()]
      .filter(([sq, since]) => now - since >= this.#config.mismatchDelayMs && !phantoms.has(sq))
      .map(([sq]) => this.#lastDiff.get(sq))
      .filter((d): d is SquareDiff => d !== undefined)
      .sort((a, b) => squareIndexOf(a.square) - squareIndexOf(b.square));
    if (show.length !== this.#mismatch.length || show.some((d, i) => d.square !== this.#mismatch[i]?.square)) {
      this.#mismatch = show;
      if (show.length > 0) {
        this.#deps.output.mismatch?.(this.snapshot());
      }
      this.#emit();
    }
  }

  /**
   * The player says the real board is right: every square the camera sees wrong now (even if not pointed out yet) is
   * left alone, and a doubt about their move is dropped. Returns those squares.
   */
  ignoreErrors(): string[] {
    const squares = [...new Set([...this.#mismatch.map((d) => d.square), ...this.#wrongSince.keys()])];
    for (const sq of squares) {
      this.#ignored.add(sq);
    }
    this.#doubt = null;
    this.#resetMismatch();
    this.#emit();
    return squares;
  }

  /** The player says the opponent's move is on the board (or the camera saw it). */
  confirmExecuted(): void {
    if (!this.#pending) {
      return;
    }
    this.#pending = null;
    this.#executedCount = 0;
    if (this.#phase !== "over") {
      this.#phase = "waitingUser";
    }
    this.#deps.output.executed?.(this.snapshot());
    this.#emit();
  }

  /** Whether the player's last move can be corrected (against the computer; Lichess already has it). */
  canCorrect(): boolean {
    return this.#config.mode === "computer" && this.#phase !== "over" && this.#lastUserMoveIndex() >= 0;
  }

  /** The player says the doubted move was right. */
  dismissDoubt(): void {
    if (this.#doubt) {
      this.#doubt = null;
      this.#emit();
    }
  }

  /** Starts correcting the doubted move, or else the player's last move: they then enter the move they really made. */
  beginCorrection(): boolean {
    if (!this.canCorrect()) {
      return false;
    }
    this.#correcting = this.#doubt && this.#doubtAt >= 0 ? this.#doubtAt : this.#lastUserMoveIndex();
    this.#doubt = null;
    this.#check = null;
    this.#emit();
    return true;
  }

  cancelCorrection(): void {
    if (this.#correcting !== null) {
      this.#correcting = null;
      this.#emit();
    }
  }

  /**
   * Replaces the move being corrected with `uci` (the move the player really made). The moves after it are kept while
   * they are still legal, e.g. the computer's reply, which the player may already have made on the board.
   */
  applyCorrection(uci: string): boolean {
    const index = this.#correcting;
    if (index === null) {
      return false;
    }
    const { startFen } = this.#config;
    const info = describeMove(positionAfter(startFen, this.#moves.slice(0, index)), uci);
    if (!info) {
      return false;
    }
    const kept = [...this.#moves.slice(0, index), info.uci];
    let complete = true;
    for (const m of this.#moves.slice(index + 1)) {
      const next = describeMove(positionAfter(startFen, kept), m);
      if (!next) {
        complete = false;
        break;
      }
      kept.push(next.uci);
    }
    const pendingKept = this.#pending !== null && complete;
    this.#moves = kept;
    this.#correcting = null;
    this.#updateLastMove();
    this.#pending = pendingKept ? this.#lastMove : null;
    this.#executedCount = 0;
    this.#resetMismatch();
    this.#ignored.clear();
    this.#deps.opponent?.takeback?.([...kept]);
    if (this.#isOpponentTurn()) {
      this.#phase = "opponentThinking";
      this.#deps.opponent?.requestMove([...kept]);
    } else {
      this.#phase = this.#pending ? "opponentToExecute" : "waitingUser";
    }
    this.#syncRecorder(this.#pending !== null);
    this.#message = complete ? null : "La risposta del computer non vale più: ne calcolo un'altra.";
    this.#checkOutcome();
    this.#emit();
    return true;
  }

  resign(): void {
    if (this.#phase === "over") {
      return;
    }
    this.#deps.opponent?.resign();
    if (this.#config.mode !== "lichess") {
      // Lichess confirms the end itself, through the game stream
      this.#finish({ winner: this.#config.userColor ? otherColor(this.#config.userColor) : null, reason: "Abbandono" });
    }
  }

  offerDraw(): void {
    this.#deps.opponent?.offerDraw?.();
  }

  /** Ends a game that is only being recorded. */
  stopRecording(): void {
    this.#finish({ winner: null, reason: "Registrazione terminata" });
  }

  snapshot(): GameSnapshot {
    const pos = positionAfter(this.#config.startFen, this.#moves);
    let checkSquare: string | null = null;
    if (pos.isCheck()) {
      for (let sq = 0; sq < 64; sq++) {
        const p = pos.board.get(sq);
        if (p?.role === "king" && p.color === pos.turn) {
          checkSquare = squareName(sq);
        }
      }
    }
    return {
      mode: this.#config.mode,
      phase: this.#phase,
      userColor: this.#config.userColor,
      opponentName: this.#deps.opponent?.name ?? "",
      startFen: this.#config.startFen,
      moves: [...this.#moves],
      sans: uciToSans(this.#config.startFen, this.#moves),
      fen: pos.fen(),
      turn: pos.turn,
      lastMove: this.#lastMove,
      pending: this.#pending,
      mismatch: this.#mismatch,
      checkSquare,
      clocks: this.#clocks,
      result: this.#result,
      evalCp: this.#evalCp,
      message: this.#message,
      doubt: this.#doubt,
      correcting:
        this.#correcting === null
          ? null
          : {
              fen: positionAfter(this.#config.startFen, this.#moves.slice(0, this.#correcting)).fen(),
              replacing: uciToSans(this.#config.startFen, this.#moves)[this.#correcting] ?? ""
            }
    };
  }

  #acceptUserMove(uci: string, manual: boolean): boolean {
    const pos = positionAfter(this.#config.startFen, this.#moves);
    const info = describeMove(pos, uci);
    if (!info) {
      return false;
    }
    if (this.#pending) {
      // The player went on, so the opponent's move must be on the board by now
      this.#pending = null;
    }
    this.#moves = [...this.#moves, info.uci];
    this.#recheck(info);
    this.#lastMove = info;
    this.#resetMismatch();
    this.#doubt = null;
    // A move the camera reported is checked against the next reads; one entered by hand is the player's word
    this.#check =
      manual || this.#config.mode === "record"
        ? null
        : { info, index: this.#moves.length - 1, since: this.#now(), good: 0, bad: 0, badSquares: new Map() };
    if (manual) {
      this.#syncRecorder(false);
    }
    this.#phase = this.#config.mode === "record" ? "waitingUser" : "opponentThinking";
    this.#deps.opponent?.userMoved(info.uci, [...this.#moves]);
    this.#checkOutcome();
    this.#emit();
    return true;
  }

  /**
   * Checks the move the recogniser last reported against the board: its squares should show the position after it.
   * If most reads contradict it, the move was probably misread (e.g. the camera saw e4 as f4): the player is asked.
   */
  #checkMove(read: BoardRead): void {
    const c = this.#check;
    if (!c) {
      return;
    }
    const now = this.#now();
    if (now - c.since > this.#config.verifyWindowMs || this.#moves[c.index] !== c.info.uci || this.#phase === "over") {
      this.#check = null;
      return;
    }
    if (now - c.since < this.#config.verifyGraceMs) {
      return;
    }
    const { startFen } = this.#config;
    // Squares the later moves (the opponent's reply) changed may rightly look different
    const touched = new Set<string>();
    for (let i = c.index + 1; i < this.#moves.length; i++) {
      const m = describeMove(positionAfter(startFen, this.#moves.slice(0, i)), this.#moves[i]);
      if (m) {
        moveSquares(m).forEach((sq) => touched.add(sq));
      }
    }
    const squares = moveSquares(c.info).filter((sq) => !touched.has(sq));
    if (squares.length === 0) {
      this.#check = null;
      return;
    }
    const after = boardLetters(positionAfter(startFen, this.#moves.slice(0, c.index + 1)));
    const wrong = diffBoard(after, read).filter((d) => squares.includes(d.square));
    if (wrong.length > 0) {
      c.bad++;
      wrong.forEach((d) => c.badSquares.set(d.square, (c.badSquares.get(d.square) ?? 0) + 1));
    } else if (squares.every((sq) => read[squareIndexOf(sq)] !== undefined)) {
      c.good++;
    } else {
      return; // not sure (e.g. a hand over the squares)
    }
    const total = c.good + c.bad;
    if (total < this.#config.verifyReads) {
      return;
    }
    if (c.bad >= total * 0.7) {
      const [square] = [...c.badSquares.entries()].sort((a, b) => b[1] - a[1])[0];
      const piece = after[squareIndexOf(square)];
      const reason =
        piece === null
          ? `in ${square} vedo ancora un pezzo`
          : `in ${square} non vedo ${ROLE_IT[describeRole(piece)].toLowerCase()}`;
      this.#check = null;
      this.#doubt = { move: c.info, reason, canCorrect: this.#config.mode === "computer" };
      this.#doubtAt = c.index;
      this.#deps.output.doubt?.(this.snapshot());
      this.#emit();
    } else if (c.good >= total * 0.7) {
      this.#check = null; // confirmed by the board
    }
  }

  /** Takes as played the move that the position on the board shows, if the recogniser missed it. */
  #inferMove(read: BoardRead): boolean {
    const { startFen, inferMoves, inferReads, inferMs } = this.#config;
    if (!inferMoves || this.#phase === "over" || this.#correcting !== null || this.#isOpponentTurn()) {
      this.#inferred = null;
      return false;
    }
    const pos = positionAfter(startFen, this.#moves);
    const matches = (letters: (string | null)[]) => diffBoard(letters, read).every((d) => this.#ignored.has(d.square));
    const seen = matches(boardLetters(pos))
      ? undefined // nothing has moved
      : legalMoves(pos).find((uci) => {
          const info = describeMove(pos, uci);
          return (
            info !== null &&
            moveSquares(info).every((sq) => read[squareIndexOf(sq)] !== undefined) &&
            matches(boardLetters(positionAfter(startFen, [...this.#moves, uci])))
          );
        });
    if (seen === undefined) {
      // A blurred read now and then doesn't start the wait again
      if (this.#inferred && ++this.#inferred.missed > 1) this.#inferred = null;
      return false;
    }
    const now = this.#now();
    if (this.#inferred?.uci !== seen) {
      this.#inferred = { uci: seen, reads: 0, since: now, missed: 0 };
    }
    this.#inferred.missed = 0;
    this.#inferred.reads++;
    if (this.#inferred.reads < inferReads || now - this.#inferred.since < inferMs) {
      return false;
    }
    this.#inferred = null;
    return this.#acceptUserMove(seen, true);
  }

  /** Index of the player's most recent move, or -1. */
  #lastUserMoveIndex(): number {
    const { userColor, startFen } = this.#config;
    for (let i = this.#moves.length - 1; i >= this.#config.initialMoves.length; i--) {
      if (positionAfter(startFen, this.#moves.slice(0, i)).turn === userColor) {
        return i;
      }
    }
    return -1;
  }

  #isOpponentTurn(): boolean {
    const { userColor, mode } = this.#config;
    if (mode === "record" || userColor === null) {
      return false;
    }
    return positionAfter(this.#config.startFen, this.#moves).turn !== userColor;
  }

  #updateLastMove(): void {
    if (this.#moves.length === 0) {
      this.#lastMove = null;
      return;
    }
    const before = positionAfter(this.#config.startFen, this.#moves.slice(0, -1));
    this.#lastMove = describeMove(before, this.#moves[this.#moves.length - 1]);
  }

  #checkOutcome(): void {
    if (this.#phase === "over" || this.#config.mode === "lichess") {
      return; // Lichess ends games itself
    }
    const pos = positionAfter(this.#config.startFen, this.#moves);
    if (pos.isCheckmate()) {
      this.#finish({ winner: otherColor(pos.turn), reason: "Scacco matto" });
    } else if (pos.isStalemate()) {
      this.#finish({ winner: null, reason: "Stallo" });
    } else if (pos.isInsufficientMaterial()) {
      this.#finish({ winner: null, reason: "Materiale insufficiente" });
    }
  }

  #finish(result: GameResult): void {
    if (this.#phase === "over") {
      return;
    }
    this.#phase = "over";
    this.#result = result;
    this.#deps.output.gameOver?.(result, this.snapshot());
    this.#emit();
  }

  #syncRecorder(fromOpponent: boolean): void {
    this.#deps.recorder?.setGame({ moves: uciToMovesText(this.#config.startFen, this.#moves), fromOpponent });
  }

  /** A move changes its squares, so they are worth checking again. */
  #recheck(move: MoveInfo): void {
    for (const sq of moveSquares(move)) {
      this.#ignored.delete(sq);
    }
  }

  /**
   * Squares where the camera sees a piece that can't be there: pieces don't appear from nothing, so if no piece of
   * that colour is missing elsewhere, the camera is imagining it (it often puts a rook back on its home corner).
   * Not a phantom when it could be a move: the player's own piece landing there, or the opponent's, being copied.
   */
  #phantoms(diffs: SquareDiff[], expected: (string | null)[]): Set<string> {
    const isWhite = (letter: string) => letter === letter.toUpperCase();
    const missing = { white: 0, black: 0 };
    for (const d of diffs) {
      if (d.expected !== null) {
        missing[isWhite(d.expected) ? "white" : "black"]++;
      }
    }
    const pos = positionAfter(this.#config.startFen, this.#moves);
    const found = new Set<string>();
    for (const { square, expected: e, seen } of diffs) {
      if (e !== null || seen === null) {
        continue;
      }
      const color = isWhite(seen) ? "white" : "black";
      if (missing[color] > 0) {
        continue;
      }
      if (this.#pending) {
        // The opponent's piece put on the wrong square, or a pawn taken en passant and left there
        if (color === this.#pending.piece.color || square === this.#pending.captured?.square) {
          continue;
        }
      } else if (color === pos.turn) {
        const couldMove = expected.some((letter, i) => letter === seen && describeMove(pos, `${squareName(i)}${square}`));
        if (couldMove) {
          continue;
        }
      }
      found.add(square);
    }
    return found;
  }

  #resetMismatch(): void {
    this.#mismatch = [];
    this.#wrongSince.clear();
    this.#lastDiff.clear();
  }

  #say(text: string): void {
    this.#message = text;
    this.#deps.output.message?.(text);
    this.#emit();
  }

  #emit(): void {
    const snap = this.snapshot();
    this.#deps.output.state?.(snap);
    for (const l of this.#listeners) {
      l(snap);
    }
  }
}
