// Games in progress (against the computer, or being recorded), saved after every move so they can be resumed later,
// even if the phone closed the page. Lichess keeps its own games.
import { STORE } from "../channel";
import { type Color, positionAfter } from "../chess/rules";

export interface OngoingGame {
  id: string;
  kind: "computer" | "record";
  /** Given by the player. */
  name?: string;
  /** Stockfish level and the player's side; only against the computer. */
  level?: number;
  color?: Color;
  startFen: string;
  /** UCI */
  moves: string[];
  startedAt: string; // ISO
  updatedAt: string; // ISO
}

const KEY = `${STORE}:ongoing`;
const MAX_GAMES = 200;

const isGame = (g: unknown): g is OngoingGame => {
  const x = g as OngoingGame;
  if (typeof x !== "object" || x === null || typeof x.id !== "string" || typeof x.startFen !== "string") {
    return false;
  }
  if (x.kind !== "record" && !(x.kind === "computer" && typeof x.level === "number" && (x.color === "white" || x.color === "black"))) {
    return false;
  }
  try {
    positionAfter(x.startFen, x.moves); // throws if the game can't be replayed
    return true;
  } catch {
    return false;
  }
};

/** Most recently played first. Damaged entries are left out. */
export const listOngoing = (): OngoingGame[] => {
  try {
    const games: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(games) ? games.filter(isGame).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [];
  } catch {
    return [];
  }
};

/** Adds or updates a game. Returns whether it was stored (the browser may refuse, e.g. when storage is full). */
export const saveOngoing = (g: OngoingGame): boolean => {
  try {
    const others = listOngoing().filter((x) => x.id !== g.id);
    localStorage.setItem(KEY, JSON.stringify([g, ...others].slice(0, MAX_GAMES)));
    return true;
  } catch {
    return false;
  }
};

/** Gives a game a name; an empty one removes it. */
export const renameOngoing = (id: string, name: string): void => {
  const game = listOngoing().find((g) => g.id === id);
  if (game) saveOngoing({ ...game, name: name.trim() || undefined });
};

export const deleteOngoing = (id: string): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify(listOngoing().filter((g) => g.id !== id)));
  } catch {
    // nothing to do: the list just keeps the game
  }
};
