// The archive: finished games, and games put aside before the end (PGN), in the browser's localStorage.
import { makePgn } from "@chesscam/recorder";
import { STORE } from "../channel";
import { type Color, uciToMovesText } from "../chess/rules";
import { deleteOngoing, type OngoingGame, saveOngoing } from "./ongoing";

export interface SavedGame {
  id: string;
  /** Given by the player. */
  name?: string;
  date: string; // ISO
  white: string;
  black: string;
  result: string; // "1-0", "0-1", "1/2-1/2", "*"
  reason: string;
  mode: string;
  pgn: string;
  moves: number;
  /** Only for a game put aside before the end: what is needed to go on playing it. */
  resume?: OngoingGame;
}

const KEY = `${STORE}:games`;

export const listGames = (): SavedGame[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
};

export const saveGame = (g: SavedGame) => {
  const games = listGames().filter((x) => x.id !== g.id);
  games.unshift(g);
  localStorage.setItem(KEY, JSON.stringify(games.slice(0, 500)));
};

export const deleteGame = (id: string) => {
  localStorage.setItem(KEY, JSON.stringify(listGames().filter((g) => g.id !== id)));
};

/** Gives a game a name; an empty one removes it. */
export const renameGame = (id: string, name: string) => {
  localStorage.setItem(KEY, JSON.stringify(listGames().map((g) => (g.id === id ? { ...g, name: name.trim() || undefined } : g))));
};

/** Writes a game down for the archive. */
export const gameRecord = (g: {
  id: string;
  name?: string;
  date: string;
  startFen: string;
  /** UCI */
  moves: string[];
  /** The player's side; null when recording a game between two people. */
  userColor: Color | null;
  opponent: string;
  result: string;
  reason: string;
  mode: string;
  site?: string;
}): SavedGame => {
  const white = g.userColor === null ? "Bianco" : g.userColor === "white" ? "Tu" : g.opponent;
  const black = g.userColor === null ? "Nero" : g.userColor === "black" ? "Tu" : g.opponent;
  const pgn = makePgn(
    { moves: uciToMovesText(g.startFen, g.moves), start: g.startFen },
    {
      Event: "Chess Alive",
      Site: g.site ?? "Scacchiera reale",
      Date: g.date.slice(0, 10).replace(/-/g, "."),
      White: white,
      Black: black,
      Result: g.result,
      Termination: g.reason
    }
  );
  return { id: g.id, name: g.name, date: g.date, white, black, result: g.result, reason: g.reason, mode: g.mode, pgn, moves: g.moves.length };
};

/** Moves a game in progress to the archive, from where it can still be resumed. Throws if the browser can't store it. */
export const putAside = (g: OngoingGame) => {
  saveGame({
    ...gameRecord({
      id: g.id,
      name: g.name,
      date: g.updatedAt,
      startFen: g.startFen,
      moves: g.moves,
      userColor: g.kind === "computer" ? g.color! : null,
      opponent: `Stockfish livello ${g.level}`,
      result: "*",
      reason: "Da finire",
      mode: g.kind
    }),
    resume: g
  });
  deleteOngoing(g.id);
};

/** The way back: from the archive to the games in progress. Returns the game, or null if it couldn't be moved. */
export const takeBack = (saved: SavedGame): OngoingGame | null => {
  if (!saved.resume) return null;
  const game = { ...saved.resume, name: saved.name, updatedAt: new Date().toISOString() };
  if (!saveOngoing(game)) return null;
  deleteGame(saved.id);
  return game;
};
