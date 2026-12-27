import { describe, expect, it } from "vitest";
import { boardLetters, positionAfter, START_FEN, uciToMovesText } from "../src/chess/rules";
import { GameSession } from "../src/game/session";
import type { MoveOutput } from "../src/io/moveOutput";
import type { Opponent, OpponentEvents } from "../src/opponents/types";
import type { BoardRead } from "../src/vision/boardRead";

class FakeOpponent implements Opponent {
  name = "Fake";
  allowsAssist = true;
  events!: OpponentEvents;
  received: string[] = [];
  requests = 0;
  resigned = false;
  connect(e: OpponentEvents) {
    this.events = e;
  }
  userMoved(uci: string) {
    this.received.push(uci);
  }
  requestMove() {
    this.requests++;
  }
  takebacks: string[][] = [];
  takeback(moves: string[]) {
    this.takebacks.push(moves);
  }
  resign() {
    this.resigned = true;
  }
  dispose() {}
}

const setup = (userColor: "white" | "black" = "white", extra: Partial<ConstructorParameters<typeof GameSession>[0]> = {}) => {
  const opponent = new FakeOpponent();
  const recorderCalls: { moves: string; fromOpponent?: boolean }[] = [];
  const events: string[] = [];
  const output: MoveOutput = {
    opponentMoved: (m) => events.push(`opp:${m.uci}`),
    executed: () => events.push("executed"),
    mismatch: (s) => events.push(`mismatch:${s.mismatch.map((d) => d.square).join(",")}`),
    gameOver: (r) => events.push(`over:${r.reason}`),
    doubt: (s) => events.push(`doubt:${s.doubt?.move.uci}`)
  };
  let now = 0;
  const session = new GameSession(
    { mode: "computer", userColor, startFen: START_FEN, ...extra },
    { opponent, recorder: { setGame: (c) => recorderCalls.push(c) }, output, now: () => now }
  );
  return { session, opponent, recorderCalls, events, tick: (ms: number) => (now += ms) };
};

/** What a perfect camera would read after these moves. */
const readAfter = (moves: string[]): BoardRead => boardLetters(positionAfter(START_FEN, moves));

describe("GameSession", () => {
  it("plays a full cycle: user move -> opponent move -> executed on the board", () => {
    const { session, opponent, recorderCalls, events } = setup();
    session.start();
    expect(session.phase).toBe("waitingUser");

    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    expect(opponent.received).toEqual(["e2e4"]);
    expect(session.phase).toBe("opponentThinking");

    opponent.events.move("e7e5");
    expect(session.phase).toBe("opponentToExecute");
    expect(session.snapshot().pending?.uci).toBe("e7e5");
    expect(recorderCalls.at(-1)).toEqual({ moves: uciToMovesText(START_FEN, ["e2e4", "e7e5"]), fromOpponent: true });
    expect(events).toContain("opp:e7e5");

    // Board still shows the old position: nothing happens
    session.onBoardRead(readAfter(["e2e4"]));
    expect(session.phase).toBe("opponentToExecute");
    // Two reads with the move done -> executed
    session.onBoardRead(readAfter(["e2e4", "e7e5"]));
    session.onBoardRead(readAfter(["e2e4", "e7e5"]));
    expect(session.phase).toBe("waitingUser");
    expect(session.snapshot().pending).toBeNull();
    expect(events).toContain("executed");
  });

  it("asks the computer to move first when the user plays Black", () => {
    const { session, opponent } = setup("black");
    session.start();
    expect(session.phase).toBe("opponentThinking");
    expect(opponent.requests).toBe(1);
    opponent.events.move("d2d4");
    expect(session.snapshot().pending?.san).toBe("d4");
  });

  it("ignores opponent moves from the board and re-syncs the recorder", () => {
    const { session, opponent, recorderCalls } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    const before = recorderCalls.length;
    // The recorder thinks Black already played (the user moved the piece before the engine answered)
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4", "e7e5"]));
    expect(session.moves).toEqual(["e2e4"]);
    expect(recorderCalls.length).toBe(before + 1);
    expect(opponent.received).toEqual(["e2e4"]);
  });

  it("treats the user's next move as proof the opponent's move was executed", () => {
    const { session, opponent } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    opponent.events.move("e7e5");
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4", "e7e5", "g1f3"]));
    expect(session.snapshot().pending).toBeNull();
    expect(opponent.received).toEqual(["e2e4", "g1f3"]);
  });

  it("points out squares that stay wrong, after a delay", () => {
    const { session, opponent, events, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    opponent.events.move("e7e5");
    session.onBoardRead(readAfter(["e2e4", "e7e5"]));
    session.onBoardRead(readAfter(["e2e4", "e7e5"]));
    // A white knight knocked from g1 to h3 by mistake
    const wrong = readAfter(["e2e4", "e7e5"]);
    wrong[6] = null; // g1
    wrong[23] = "N"; // h3
    session.onBoardRead(wrong);
    expect(session.snapshot().mismatch).toEqual([]);
    tick(9000);
    session.onBoardRead(wrong);
    expect(session.snapshot().mismatch.map((d) => d.square)).toEqual(["g1", "h3"]);
    expect(events).toContain("mismatch:g1,h3");
    // Fixed
    session.onBoardRead(readAfter(["e2e4", "e7e5"]));
    expect(session.snapshot().mismatch).toEqual([]);
  });

  it("points out a square that stays wrong even while another one flickers", () => {
    const { session, tick } = setup();
    session.start();
    // The player moved e2-e4 but the camera never reported it: e2 empty and e4 taken, every read
    const moved = readAfter(["e2e4"]);
    for (let i = 0; i < 40; i++) {
      const read = [...moved];
      read[46] = i % 2 === 0 ? "p" : null; // g6 flickers between a false pawn and empty
      session.onBoardRead(read);
      tick(300);
    }
    expect(session.snapshot().mismatch.map((d) => d.square)).toEqual(["e2", "e4"]);
  });

  it("does not count unsure squares (a hand over the board) as wrong", () => {
    const { session, tick } = setup();
    session.start();
    const hand: BoardRead = readAfter([]).map((s, i) => (i >= 8 && i < 24 ? undefined : s));
    session.onBoardRead(hand);
    tick(20000);
    session.onBoardRead(hand);
    expect(session.snapshot().mismatch).toEqual([]);
  });

  it("handles castling by the opponent: needs king and rook in place", () => {
    const moves = ["e2e4", "e7e5", "d2d4", "g8f6", "d4e5", "f8c5", "e5f6", "e8g8"];
    const startMoves = moves.slice(0, 6);
    const { session, opponent } = setup("white", { initialMoves: startMoves });
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, moves.slice(0, 7)));
    opponent.events.move("e8g8");
    const p = session.snapshot().pending!;
    expect(p.castle).toEqual({ side: "king", rookFrom: "h8", rookTo: "f8" });
    // King moved but rook not yet
    const half = readAfter(moves);
    half[63] = "r"; // h8 still has the rook
    half[61] = null; // f8 empty
    session.onBoardRead(half);
    session.onBoardRead(half);
    expect(session.phase).toBe("opponentToExecute");
    session.onBoardRead(readAfter(moves));
    session.onBoardRead(readAfter(moves));
    expect(session.phase).toBe("waitingUser");
  });

  it("detects checkmate and ends the game", () => {
    const { session, opponent, events } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f3"]));
    opponent.events.move("e7e5");
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f3", "e7e5", "g2g4"]));
    opponent.events.move("d8h4");
    const s = session.snapshot();
    expect(s.phase).toBe("over");
    expect(s.result).toEqual({ winner: "black", reason: "Scacco matto" });
    expect(s.pending?.uci).toBe("d8h4"); // still shown so the player can copy it
    expect(s.checkSquare).toBe("e1");
    expect(events).toContain("over:Scacco matto");
  });

  it("accepts a manual move and tells the recorder", () => {
    const { session, opponent, recorderCalls } = setup();
    session.start();
    expect(session.manualUserMove("e2e5")).toBe(false);
    expect(session.manualUserMove("e2e4")).toBe(true);
    expect(opponent.received).toEqual(["e2e4"]);
    expect(recorderCalls.at(-1)).toEqual({ moves: uciToMovesText(START_FEN, ["e2e4"]), fromOpponent: false });
  });

  it("records both sides in record mode, including the recorder's corrections", () => {
    const { session } = setup("white", { mode: "record", userColor: null });
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4", "e7e5"]));
    expect(session.moves).toEqual(["e2e4", "e7e5"]);
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4", "c7c5"]));
    expect(session.moves).toEqual(["e2e4", "c7c5"]);
  });

  it("resigns against the computer", () => {
    const { session, opponent } = setup();
    session.start();
    session.resign();
    expect(opponent.resigned).toBe(true);
    expect(session.snapshot().result).toEqual({ winner: "black", reason: "Abbandono" });
  });
});

describe("GameSession record mode", () => {
  it("stays on 'waitingUser' after a manual move", () => {
    const { session } = setup("white", { mode: "record", userColor: null });
    session.start();
    expect(session.manualUserMove("e2e4")).toBe(true);
    expect(session.manualUserMove("e7e5")).toBe(true);
    expect(session.phase).toBe("waitingUser");
    expect(session.moves).toEqual(["e2e4", "e7e5"]);
  });
  });

describe("GameSession: checking the moves the camera reports", () => {
  /** Feeds `n` reads of the board, 300 ms apart (as the camera does, about 3-4 a second). */
  const feed = (session: GameSession, tick: (ms: number) => void, read: BoardRead, n: number) => {
    for (let i = 0; i < n; i++) {
      tick(300);
      session.onBoardRead(read);
    }
  };

  it("doubts a misread move: the camera said f4, the board shows e4 (a real case)", () => {
    const { session, opponent, events, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f4"]));
    opponent.events.move("g8f6");
    // The board really shows 1.e4 (and the player copies Nf6)
    feed(session, tick, readAfter(["e2e4", "g8f6"]), 8);
    const doubt = session.snapshot().doubt;
    expect(doubt?.move.uci).toBe("f2f4");
    expect(doubt?.canCorrect).toBe(true);
    expect(doubt?.reason).toMatch(/f2|f4/);
    expect(events).toContain("doubt:f2f4");
  });

  it("corrects the move and keeps the computer's reply when it is still legal", () => {
    const { session, opponent, recorderCalls, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f4"]));
    opponent.events.move("g8f6");
    feed(session, tick, readAfter(["e2e4", "g8f6"]), 8);

    expect(session.beginCorrection()).toBe(true);
    expect(session.snapshot().correcting).toEqual({ fen: START_FEN, replacing: "f4" });
    // While correcting, the recorder's own idea of the move is ignored
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f4", "g8f6", "d2d4"]));
    expect(session.moves).toEqual(["f2f4", "g8f6"]);

    expect(session.applyCorrection("e2e4")).toBe(true);
    expect(session.moves).toEqual(["e2e4", "g8f6"]);
    expect(session.snapshot().correcting).toBeNull();
    expect(session.snapshot().doubt).toBeNull();
    // The board already showed Nf6 done, so it's the player's turn
    expect(session.phase).toBe("waitingUser");
    expect(session.snapshot().pending).toBeNull();
    expect(recorderCalls.at(-1)).toEqual({ moves: uciToMovesText(START_FEN, ["e2e4", "g8f6"]), fromOpponent: false });
    expect(opponent.takebacks.at(-1)).toEqual(["e2e4", "g8f6"]);
  });

  it("keeps the computer's reply to be copied when the player hasn't made it yet", () => {
    const { session, opponent, recorderCalls, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f4"]));
    opponent.events.move("g8f6");
    feed(session, tick, readAfter(["e2e4"]), 8); // Nf6 not copied yet
    expect(session.snapshot().doubt?.move.uci).toBe("f2f4");
    session.beginCorrection();
    expect(session.applyCorrection("e2e4")).toBe(true);
    expect(session.phase).toBe("opponentToExecute");
    expect(session.snapshot().pending?.uci).toBe("g8f6");
    expect(recorderCalls.at(-1)).toEqual({ moves: uciToMovesText(START_FEN, ["e2e4", "g8f6"]), fromOpponent: true });
  });

  it("drops a reply that captured the misread piece and asks for a new one", () => {
    const { session, opponent } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    opponent.events.move("d7d5");
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4", "d7d5", "e4d5"]));
    opponent.events.move("d8d5"); // recaptures on d5
    const before = opponent.requests;
    expect(session.beginCorrection()).toBe(true);
    // The player really played Nc3: Qxd5 no longer makes sense (d5 holds Black's own pawn)
    expect(session.applyCorrection("b1c3")).toBe(true);
    expect(session.moves).toEqual(["e2e4", "d7d5", "b1c3"]);
    expect(session.phase).toBe("opponentThinking");
    expect(opponent.requests).toBe(before + 1);
    expect(session.snapshot().pending).toBeNull();
    expect(session.snapshot().message).toMatch(/ne calcolo un'altra/);
  });

  it("does not doubt a move the board confirms", () => {
    const { session, opponent, events, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    opponent.events.move("e7e5");
    feed(session, tick, readAfter(["e2e4", "e7e5"]), 10);
    expect(session.snapshot().doubt).toBeNull();
    expect(events.some((e) => e.startsWith("doubt"))).toBe(false);
  });

  it("ignores reads where the squares are hidden (a hand over the board)", () => {
    const { session, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["e2e4"]));
    const hidden: BoardRead = readAfter(["e2e4"]).map((x, i) => (i === 12 || i === 28 ? undefined : x));
    feed(session, tick, hidden, 20);
    expect(session.snapshot().doubt).toBeNull();
  });

  it("stops checking after the time window, and never checks moves entered by hand", () => {
    const { session, tick } = setup();
    session.start();
    session.manualUserMove("e2e4");
    feed(session, tick, readAfter([]), 10); // board still shows the start: hand-entered moves aren't checked
    expect(session.snapshot().doubt).toBeNull();
  });

  it("on Lichess the doubt is shown but the move cannot be corrected (it was sent)", () => {
    const { session, opponent, tick } = setup("white", { mode: "lichess" });
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f4"]));
    opponent.events.move("g8f6");
    feed(session, tick, readAfter(["e2e4", "g8f6"]), 8);
    expect(session.snapshot().doubt?.canCorrect).toBe(false);
    expect(session.canCorrect()).toBe(false);
    expect(session.beginCorrection()).toBe(false);
  });

  it("the player can confirm a doubted move", () => {
    const { session, opponent, tick } = setup();
    session.start();
    session.onRecorderGame(uciToMovesText(START_FEN, ["f2f4"]));
    opponent.events.move("g8f6");
    feed(session, tick, readAfter(["e2e4", "g8f6"]), 8);
    session.dismissDoubt();
    expect(session.snapshot().doubt).toBeNull();
    expect(session.moves).toEqual(["f2f4", "g8f6"]);
  });
});

describe("GameSession: squares the camera gets wrong", () => {
  const sq = (name: string) => "abcdefgh".indexOf(name[0]) + (Number(name[1]) - 1) * 8;
  const withSquares = (moves: string[], changes: Record<string, string | null>): BoardRead => {
    const read = readAfter(moves);
    for (const [name, letter] of Object.entries(changes)) {
      read[sq(name)] = letter;
    }
    return read;
  };
  const show = (session: GameSession, tick: (ms: number) => void, read: BoardRead) => {
    for (let i = 0; i < 40; i++) {
      tick(300);
      session.onBoardRead(read);
    }
    return session.snapshot().mismatch.map((d) => d.square);
  };
  // White castled, so h1 is empty: the camera keeps seeing the rook there (a real case)
  const castled = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "e1g1", "f8c5"];
  const play = (moves: string[]) => {
    const t = setup("white", { initialMoves: moves });
    t.session.start();
    return t;
  };

  it("doesn't point out a piece that appeared from nothing", () => {
    const { session, tick } = play(castled);
    expect(show(session, tick, withSquares(castled, { h1: "R", b5: "n" }))).toEqual([]);
  });

  it("still points out the player's own piece where it could have moved (a move the camera missed)", () => {
    const { session, tick } = play(castled);
    // c2-c3, but the camera still sees the pawn on c2 too
    expect(show(session, tick, withSquares(castled, { c3: "P" }))).toEqual(["c3"]);
  });

  it("still points out a piece knocked onto another square", () => {
    const { session, tick } = play(castled);
    expect(show(session, tick, withSquares(castled, { a1: null, h1: "R" }))).toEqual(["a1", "h1"]);
  });

  it("still points out the opponent's piece copied onto the wrong square", () => {
    const { session, opponent, tick } = play([]);
    session.manualUserMove("e2e4");
    opponent.events.move("g8f6");
    expect(show(session, tick, withSquares(["e2e4", "g8f6"], { f6: null, h6: "n" }))).toEqual(["h6"]);
  });

  it("leaves alone the squares the player said are right, until a move touches them", () => {
    const { session, opponent, tick } = play(castled);
    const wrong = { a2: null };
    expect(show(session, tick, withSquares(castled, wrong))).toEqual(["a2"]);
    expect(session.ignoreErrors()).toEqual(["a2"]);
    expect(session.snapshot().mismatch).toEqual([]);
    expect(show(session, tick, withSquares(castled, wrong))).toEqual([]);

    // Another move elsewhere: a2 stays ignored
    session.manualUserMove("d2d3");
    opponent.events.move("d7d6");
    const later = [...castled, "d2d3", "d7d6"];
    session.confirmExecuted();
    expect(show(session, tick, withSquares(later, wrong))).toEqual([]);

    // The pawn itself moves to a3: its squares are checked again
    session.manualUserMove("a2a3");
    opponent.events.move("a7a6");
    session.confirmExecuted();
    expect(show(session, tick, withSquares([...later, "a2a3", "a7a6"], { a3: null }))).toEqual(["a3"]);
    expect(show(session, tick, withSquares([...later, "a2a3", "a7a6"], { a2: "P", a3: null }))).toEqual(["a2", "a3"]);
  });

  it("clears errors before they are pointed out, and does nothing harmful when there are none", () => {
    const { session, tick } = play(castled);
    expect(session.ignoreErrors()).toEqual([]);
    tick(300);
    session.onBoardRead(withSquares(castled, { a2: null })); // seen wrong once: no warning yet
    expect(session.snapshot().mismatch).toEqual([]);
    expect(session.ignoreErrors()).toEqual(["a2"]);
    expect(show(session, tick, withSquares(castled, { a2: null }))).toEqual([]);
  });

  it("keeps ignoring the squares accepted while setting up", () => {
    const t = setup("white", { initialMoves: castled, ignoredSquares: ["a2"] });
    t.session.start();
    expect(show(t.session, t.tick, withSquares(castled, { a2: null, b2: null }))).toEqual(["b2"]);
  });
});

describe("GameSession: moves made while the glasses' camera looked away", () => {
  const steady = (s: ReturnType<typeof setup>, read: BoardRead, times = 8) => {
    for (let i = 0; i < times; i++) {
      s.session.onBoardRead(read);
      s.tick(250);
    }
  };

  it("takes the move that the board steadily shows", () => {
    const s = setup("white", { inferMoves: true });
    s.session.start();
    steady(s, readAfter(["g1f3"]), 5);
    expect(s.opponent.received).toEqual([]); // not at the first glance
    steady(s, readAfter(["g1f3"]));
    expect(s.opponent.received).toEqual(["g1f3"]);
    expect(s.recorderCalls.at(-1)).toEqual({ moves: uciToMovesText(START_FEN, ["g1f3"]), fromOpponent: false });
  });

  it("finds it also when the opponent's move was done meanwhile, and with castling and captures", () => {
    const moves = ["e2e4", "d7d5"];
    const s = setup("white", { inferMoves: true, initialMoves: ["e2e4"] });
    s.session.start();
    s.opponent.events.move("d7d5");
    steady(s, readAfter([...moves, "e4d5"]));
    expect(s.opponent.received).toEqual(["e4d5"]);

    const before = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"];
    const c = setup("white", { inferMoves: true, initialMoves: before });
    c.session.start();
    steady(c, readAfter([...before, "e1g1"]));
    expect(c.opponent.received).toEqual(["e1g1"]);
  });

  it("bears a blurred read, but not a hand over the squares, another wrong square, or a piece still in the air", () => {
    const s = setup("white", { inferMoves: true });
    s.session.start();
    const done = readAfter(["e2e4"]);
    const covered = done.map((p, i) => (i === 28 ? undefined : p)); // e4
    const alsoWrong = done.map((p, i) => (i === 40 ? "p" : p)); // a6
    const lifted = readAfter([]).map((p, i) => (i === 12 ? null : p)); // e2 empty, nothing on e4
    for (const read of [covered, alsoWrong, lifted]) steady(s, read);
    expect(s.opponent.received).toEqual([]);
    for (let i = 0; i < 4; i++) steady(s, i % 2 ? alsoWrong : done, i % 2 ? 1 : 3);
    expect(s.opponent.received).toEqual(["e2e4"]);
  });

  it("does nothing with a camera that stands still", () => {
    const s = setup();
    s.session.start();
    steady(s, readAfter(["g1f3"]), 20);
    expect(s.opponent.received).toEqual([]);
  });
});
