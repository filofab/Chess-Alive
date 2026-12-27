import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parsePgn, START_FEN } from "../src/chess/rules";
import { LichessClient } from "../src/opponents/lichess";
import { listGames, putAside, renameGame, takeBack } from "../src/storage/games";
import { archiveFinished, listTracked, renameTracked, track } from "../src/storage/lichessGames";
import { listOngoing, type OngoingGame, renameOngoing, saveOngoing } from "../src/storage/ongoing";

const store = new Map<string, string>();
const storage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k)
};
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

const game: OngoingGame = {
  id: "a",
  kind: "computer",
  level: 2,
  color: "black",
  startFen: START_FEN,
  moves: ["e2e4", "c7c5", "g1f3"],
  startedAt: "2026-12-27T10:00:00.000Z",
  updatedAt: "2026-12-27T10:05:00.000Z"
};

describe("putting a game aside", () => {
  it("moves it to the archive with its name, and back to go on playing", () => {
    saveOngoing(game);
    renameOngoing("a", "  Siciliana di Natale ");
    putAside(listOngoing()[0]);
    expect(listOngoing()).toEqual([]);
    const [saved] = listGames();
    expect(saved).toMatchObject({ name: "Siciliana di Natale", white: "Stockfish livello 2", black: "Tu", result: "*", moves: 3 });
    expect(parsePgn(saved.pgn)?.moves).toEqual(game.moves);

    renameGame("a", "Rivincita");
    expect(takeBack(listGames()[0])).toMatchObject({ id: "a", name: "Rivincita", moves: game.moves, level: 2, color: "black" });
    expect(listGames()).toEqual([]);
    expect(listOngoing().map((g) => g.name)).toEqual(["Rivincita"]);
  });

  it("an empty name brings back the usual title", () => {
    saveOngoing({ ...game, name: "X" });
    renameOngoing("a", " ");
    expect(listOngoing()[0].name).toBeUndefined();
  });

  it("loses nothing when the browser refuses to store", () => {
    saveOngoing(game);
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem: () => {
        throw new Error("quota");
      }
    });
    expect(() => putAside(game)).toThrow();
    expect(listOngoing()).toHaveLength(1);
  });
});

describe("Lichess games that end while the app is closed", () => {
  const serve = (games: Record<string, object>) =>
    vi.stubGlobal("fetch", async (url: string) => {
      const g = games[/export\/(\w+)/.exec(url)![1]];
      return g ? new Response(JSON.stringify(g)) : new Response("{}", { status: 404 });
    });
  const client = new LichessClient("t");

  it("go to the archive with their name; the others stay", async () => {
    track({ id: "over", color: "black", opponent: "Anna (1500)" });
    renameTracked(listTracked()[0], "Sfida con Anna");
    track({ id: "over", color: "black", opponent: "Anna (1510)" }); // opened again: the name stays
    track({ id: "playing", color: "white", opponent: "Bruno" });
    track({ id: "started", color: "white", opponent: "Carla" });
    track({ id: "never", color: "white", opponent: "Dario" });
    serve({
      over: { status: "mate", winner: "white", moves: "e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#", lastMoveAt: 1798318461699 },
      started: { status: "started", moves: "e4" }
    });
    const archived = await archiveFinished(client, ["playing"]);
    expect(archived).toHaveLength(1);
    const [saved] = listGames();
    expect(saved).toMatchObject({ id: "lichess-over", name: "Sfida con Anna", white: "Anna (1510)", black: "Tu", result: "1-0", reason: "Scacco matto", moves: 7 });
    expect(parsePgn(saved.pgn)?.moves.at(-1)).toBe("h5f7");
    expect(listTracked().map((g) => g.id).sort()).toEqual(["playing", "started"]);
  });

  it("are tried again later if there is no network", async () => {
    track({ id: "over", color: "black", opponent: "Anna" });
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network");
    });
    await expect(archiveFinished(client, [])).rejects.toThrow();
    expect(listTracked()).toHaveLength(1);
  });
});
