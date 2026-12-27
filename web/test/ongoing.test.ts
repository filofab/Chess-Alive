import { beforeEach, describe, expect, it, vi } from "vitest";
import { START_FEN } from "../src/chess/rules";
import { deleteOngoing, listOngoing, type OngoingGame, saveOngoing } from "../src/storage/ongoing";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k)
});

const game = (over: Partial<OngoingGame> = {}): OngoingGame => ({
  id: "a",
  kind: "computer",
  level: 2,
  color: "white",
  startFen: START_FEN,
  moves: ["e2e4", "c7c5"],
  startedAt: "2026-12-27T10:00:00.000Z",
  updatedAt: "2026-12-27T10:05:00.000Z",
  ...over
});

describe("games in progress", () => {
  beforeEach(() => store.clear());

  it("keeps one entry per game, updated at every move, latest first", () => {
    saveOngoing(game());
    saveOngoing(game({ id: "b", updatedAt: "2026-12-27T11:00:00.000Z" }));
    saveOngoing(game({ moves: ["e2e4", "c7c5", "g1f3"], updatedAt: "2026-12-27T12:00:00.000Z" }));
    expect(listOngoing().map((g) => [g.id, g.moves.length])).toEqual([
      ["a", 3],
      ["b", 2]
    ]);
  });

  it("removes a finished game", () => {
    saveOngoing(game());
    deleteOngoing("a");
    expect(listOngoing()).toEqual([]);
  });

  it("ignores damaged data instead of breaking the home screen", () => {
    store.set("chess-alive:ongoing", "{not json");
    expect(listOngoing()).toEqual([]);
    store.set("chess-alive:ongoing", JSON.stringify([game(), game({ id: "bad", moves: ["e2e5"] }), { id: "x" }, null]));
    expect(listOngoing().map((g) => g.id)).toEqual(["a"]);
  });

  it("reports when the browser refuses to store", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("quota");
      }
    });
    expect(saveOngoing(game())).toBe(false);
  });
});
