// Saved games (PGN) in the browser's localStorage.
export interface SavedGame {
  id: string;
  date: string; // ISO
  white: string;
  black: string;
  result: string; // "1-0", "0-1", "1/2-1/2", "*"
  reason: string;
  mode: string;
  pgn: string;
  moves: number;
}

const KEY = "chess-alive:games";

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
