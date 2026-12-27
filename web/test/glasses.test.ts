import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeMove, positionAfter, START_FEN } from "../src/chess/rules";
import type { GameSnapshot } from "../src/game/types";
import { clocksNow, Glasses } from "../src/io/glasses";
import { backInside, lastMoves, panelView } from "../src/panel/view";

const game = (over: Partial<GameSnapshot> = {}): GameSnapshot => ({
  mode: "computer",
  phase: "waitingUser",
  userColor: "white",
  opponentName: "Stockfish livello 2",
  startFen: START_FEN,
  moves: [],
  sans: [],
  fen: START_FEN,
  turn: "white",
  lastMove: null,
  pending: null,
  mismatch: [],
  checkSquare: null,
  clocks: null,
  result: null,
  evalCp: null,
  message: null,
  doubt: null,
  correcting: null,
  ...over
});

describe("sending the game to the glasses", () => {
  type Posted = { type: string; snapshot?: GameSnapshot };
  let posted: Posted[];
  let hub: { up: boolean; hasState: boolean; panels: number };
  beforeEach(() => {
    vi.useFakeTimers();
    posted = [];
    hub = { up: true, hasState: false, panels: 1 };
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (!hub.up) throw new TypeError("network");
      if (url === "/status") return new Response('{"rooms":[],"clients":0}');
      const message = JSON.parse(String(init?.body)) as Posted;
      posted.push(message);
      if (message.type !== "ping") hub.hasState = message.type === "state";
      return new Response(JSON.stringify({ peers: { source: 1, panel: hub.panels, ar: 0 }, hasState: hub.hasState }));
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const types = () => posted.map((p) => p.type);

  it("does nothing when the app doesn't come from the hub", async () => {
    vi.stubGlobal("fetch", async () => new Response("Not found", { status: 404 }));
    const g = new Glasses();
    await g.start();
    g.output.state?.(game());
    await vi.advanceTimersByTimeAsync(20000);
    expect(g.status()).toEqual({ hub: false, connected: false, displays: 0 });
    expect(posted).toEqual([]);
  });

  it("sends every change, only the latest when they come together, and pings in between", async () => {
    const g = new Glasses();
    await g.start();
    expect(g.status()).toEqual({ hub: true, connected: true, displays: 1 });
    g.output.state?.(game({ moves: ["e2e4"] }));
    g.output.state?.(game({ moves: ["e2e4", "e7e5"] }));
    g.output.state?.(game({ moves: ["e2e4", "e7e5", "g1f3"] }));
    await vi.advanceTimersByTimeAsync(10);
    expect(posted.filter((p) => p.type === "state").map((p) => p.snapshot!.moves.length)).toEqual([1, 3]);
    await vi.advanceTimersByTimeAsync(4100);
    expect(types().at(-1)).toBe("ping");
    g.clear();
    await vi.advanceTimersByTimeAsync(10);
    expect(types().at(-1)).toBe("idle");
  });

  it("sends the game again after the hub was away or restarted", async () => {
    const g = new Glasses();
    await g.start();
    g.output.state?.(game({ moves: ["e2e4"] }));
    await vi.advanceTimersByTimeAsync(10);
    hub.up = false;
    g.output.state?.(game({ moves: ["e2e4", "e7e5"] }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(g.status()).toMatchObject({ connected: false, displays: 0 });
    hub = { up: true, hasState: false, panels: 1 };
    await vi.advanceTimersByTimeAsync(3000);
    expect(posted.at(-1)?.snapshot?.moves).toEqual(["e2e4", "e7e5"]);
    hub.hasState = false; // restarted while nothing changed in the game
    await vi.advanceTimersByTimeAsync(5000);
    expect(posted.at(-1)?.type).toBe("state");
  });

  it("brings the clocks up to date when sending", () => {
    const s = game({ clocks: { white: 60000, black: 50000, running: "white", at: 1000 } });
    expect(clocksNow(s, 4000).clocks).toEqual({ white: 57000, black: 50000, running: "white", at: 4000 });
    expect(clocksNow({ ...s, phase: "over" }, 4000).clocks).toMatchObject({ white: 60000 });
  });
});

describe("what the panel says", () => {
  const move = (before: string[], uci: string) => describeMove(positionAfter(START_FEN, before), uci)!;

  it("tells the opponent's move, with steps only when there is more than one thing to do", () => {
    expect(panelView(game({ phase: "opponentToExecute", pending: move(["e2e4"], "e7e5") }))).toMatchObject({
      label: "Mossa dell'avversario",
      title: "Pedone da e7 a e5",
      steps: [],
      tone: "act"
    });
    const capture = panelView(game({ phase: "opponentToExecute", pending: move(["e2e4", "d7d5"], "e4d5") }));
    expect(capture.steps).toEqual(["Togli pedone da d5", "Sposta pedone da e4 a d5"]);
  });

  it("shows whose turn it is, the check and the end", () => {
    expect(panelView(game()).title).toBe("Tocca a te");
    expect(panelView(game({ checkSquare: "e1" })).steps).toEqual(["Il re è sotto scacco"]);
    expect(panelView(game({ mode: "record", userColor: null, turn: "black" })).title).toBe("Muove il Nero");
    expect(panelView(game({ phase: "opponentThinking" })).title).toBe("Stockfish livello 2 sta pensando…");
    expect(panelView(game({ phase: "over", result: { winner: "white", reason: "Scacco matto" } }))).toMatchObject({ title: "Scacco matto", steps: ["Vince il Bianco"] });
  });

  it("warns about wrong squares and misread moves", () => {
    const diffs = ["a1", "b1", "c1", "d1", "e1"].map((square) => ({ square, expected: "q", seen: null }));
    const { warning } = panelView(game({ mismatch: diffs }));
    expect(warning?.lines).toHaveLength(5);
    expect(warning?.lines[0]).toBe("a1: manca donna nera");
    const other = panelView(game({ mismatch: [{ square: "h8", expected: null, seen: "r" }, { square: "f8", expected: "r", seen: "B" }] }));
    expect(other.warning?.lines).toEqual(["h8: vedo torre nera, deve essere vuota", "f8: vedo alfiere bianco, ci va torre nera"]);
    expect(warning?.lines[4]).toBe("…e altre 1");
    const doubt = panelView(game({ doubt: { move: move([], "e2e4"), reason: "in e2 vedo ancora un pezzo", canCorrect: true } }));
    expect(doubt.warning?.lines[0]).toBe("Ho capito: Pedone da e2 a e4");
  });

  it("never shows the engine's evaluation", () => {
    expect(JSON.stringify(panelView(game({ evalCp: 137 })))).not.toMatch(/137|1[.,]37|1[.,]4/);
  });

  it("numbers the last moves, also when Black starts", () => {
    expect(lastMoves(game({ sans: ["e4", "e5", "Nf3"] }), 2)).toEqual(["1. e4  e5", "2. Nf3"]);
    expect(lastMoves(game({ startFen: START_FEN.replace(" w ", " b "), sans: ["e5", "Nf3"] }))).toEqual(["1. …  e5", "2. Nf3"]);
  });
});

it("keeps the panel on the screen", () => {
  expect(backInside(10, 90, 100)).toBe(0);
  expect(backInside(-20, 60, 100)).toBe(20);
  expect(backInside(50, 130, 100)).toBe(-30);
  // larger than the screen: it must cover it
  expect(backInside(-10, 140, 100)).toBe(0);
  expect(backInside(30, 180, 100)).toBe(-30);
  expect(backInside(-70, 80, 100)).toBe(20);
});
