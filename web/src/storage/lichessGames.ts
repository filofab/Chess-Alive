// The Lichess games played with this app. Lichess keeps the games themselves; here we remember which ones to put in
// the archive when they end, even while the app is closed, and the names the player gave them.
import { STORE } from "../channel";
import type { Color } from "../chess/rules";
import type { LichessClient } from "../opponents/lichess";
import { gameRecord, type SavedGame, saveGame } from "./games";

export interface TrackedGame {
  id: string;
  name?: string;
  color: Color;
  opponent: string;
}

const KEY = `${STORE}:lichess-games`;

export const listTracked = (): TrackedGame[] => {
  try {
    const games: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(games) ? games.filter((g) => typeof g?.id === "string" && (g.color === "white" || g.color === "black")) : [];
  } catch {
    return [];
  }
};

const store = (games: TrackedGame[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(games));
  } catch {
    // storage full: the game is still on Lichess
  }
};

/** Remembers a game, keeping the name it may already have. */
export const track = (g: TrackedGame) => {
  const old = listTracked().find((x) => x.id === g.id);
  store([{ ...old, ...g, name: g.name ?? old?.name }, ...listTracked().filter((x) => x.id !== g.id)]);
};

export const untrack = (id: string) => store(listTracked().filter((g) => g.id !== id));

/** Gives a game a name; an empty one removes it. */
export const renameTracked = (g: TrackedGame, name: string) =>
  store([{ ...g, name: name.trim() || undefined }, ...listTracked().filter((x) => x.id !== g.id)]);

export const lichessRecordId = (gameId: string) => `lichess-${gameId}`;

/** Archives the games that ended while the app was closed: those we know that are no longer being played. */
export const archiveFinished = async (client: LichessClient, playingIds: string[]): Promise<SavedGame[]> => {
  const archived: SavedGame[] = [];
  for (const g of listTracked().filter((x) => !playingIds.includes(x.id))) {
    const end = await client.finished(g.id);
    if (end === null) continue; // not over after all
    if (end !== "gone") {
      const record = gameRecord({
        id: lichessRecordId(g.id),
        name: g.name,
        date: end.endedAt,
        startFen: end.startFen,
        moves: end.moves,
        userColor: g.color,
        opponent: g.opponent,
        result: end.winner ? (end.winner === "white" ? "1-0" : "0-1") : "1/2-1/2",
        reason: end.reason,
        mode: "lichess",
        site: `https://lichess.org/${g.id}`
      });
      const saved = end.moves.length > 0 ? record : { ...record, pgn: end.pgn };
      saveGame(saved);
      archived.push(saved);
    }
    untrack(g.id);
  }
  return archived;
};
