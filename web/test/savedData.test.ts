// What version 1.0.0 left on people's phones must stay readable by every later version: an update must not lose games.
// Don't change these texts to make the tests pass; convert the old data in the code instead.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { listGames, saveGame, takeBack } from "../src/storage/games";
import { listTracked } from "../src/storage/lichessGames";
import { listOngoing, saveOngoing } from "../src/storage/ongoing";
import { loadSettings } from "../src/storage/settings";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const pgn = '[Event \\"Chess Alive\\"]\\n[White \\"Tu\\"]\\n[Black \\"Stockfish livello 2\\"]\\n[Result \\"1-0\\"]\\n\\n1. e4 e5 1-0';
const put = `{"id":"c","kind":"record","startFen":"${START}","moves":["d2d4"],"startedAt":"2026-12-27T08:00:00.000Z","updatedAt":"2026-12-27T08:01:00.000Z"}`;
const saved: Record<string, string> = {
  "chess-alive:games": `[{"id":"b","name":"Rivincita","date":"2026-12-27T09:00:00.000Z","white":"Tu","black":"Stockfish livello 2","result":"1-0","reason":"Scacco matto","mode":"computer","pgn":"${pgn}","moves":2},{"id":"c","date":"2026-12-27T08:01:00.000Z","white":"Bianco","black":"Nero","result":"*","reason":"Da finire","mode":"record","pgn":"1. d4 *","moves":1,"resume":${put}}]`,
  "chess-alive:ongoing": `[{"id":"a","kind":"computer","name":"Con calma","level":2,"color":"black","startFen":"${START}","moves":["e2e4","c7c5"],"startedAt":"2026-12-27T10:00:00.000Z","updatedAt":"2026-12-27T10:05:00.000Z"},{"id":"d","kind":"record","startFen":"${START}","moves":[],"startedAt":"2026-12-27T07:00:00.000Z","updatedAt":"2026-12-27T07:00:00.000Z"}]`,
  "chess-alive:lichess-games": '[{"id":"abcd1234","name":"Con Anna","color":"white","opponent":"anna"}]',
  "chess-alive:settings":
    '{"lichessToken":"lip_prova","voice":false,"showGrid":true,"showEval":false,"level":5,"color":"random","manualCorners":null,"pace":"clock","days":3,"minutes":30,"increment":20,"videoSource":"camera","camera":null,"privacySeen":true}'
};

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  for (const [k, v] of Object.entries(saved)) store.set(k, v);
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

it("reads the games, names and settings saved by 1.0.0", () => {
  expect(listGames().map((g) => [g.id, g.name, g.result])).toEqual([["b", "Rivincita", "1-0"], ["c", undefined, "*"]]);
  expect(listOngoing().map((g) => [g.id, g.name, g.moves.length])).toEqual([["a", "Con calma", 2], ["d", undefined, 0]]);
  expect(listTracked()).toEqual([{ id: "abcd1234", name: "Con Anna", color: "white", opponent: "anna" }]);
  expect(loadSettings()).toMatchObject({ lichessToken: "lip_prova", level: 5, pace: "clock", minutes: 30, privacySeen: true });
});

it("keeps them all when the new version saves something", () => {
  const [a] = listOngoing();
  saveOngoing({ ...a, moves: [...a.moves, "g1f3"], updatedAt: "2026-12-28T10:00:00.000Z" });
  expect(listOngoing().map((g) => g.id)).toEqual(["a", "d"]);
  saveGame({ ...listGames()[0], id: "new" });
  expect(listGames().map((g) => g.id)).toEqual(["new", "b", "c"]);
  expect(takeBack(listGames()[2])?.moves).toEqual(["d2d4"]); // put aside with 1.0.0, resumed with the new version
});
