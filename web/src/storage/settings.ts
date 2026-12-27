import type { BoardCorners } from "../ar/homography";

export interface Settings {
  lichessToken: string;
  voice: boolean;
  showGrid: boolean;
  showEval: boolean;
  level: number;
  color: "white" | "black" | "random";
  /** Board corners tapped by hand; null = follow the recogniser. */
  manualCorners: BoardCorners | null;
  /** Lichess time control */
  minutes: number;
  increment: number;
  /** Where the board image comes from: the camera, or a video file (for testing). */
  videoSource: "camera" | "file";
  /** The explanation of where the games are kept has been read (it opens by itself the first time). */
  privacySeen: boolean;
}

const KEY = "chess-alive:settings";

export const DEFAULT_SETTINGS: Settings = {
  lichessToken: "",
  voice: true,
  showGrid: false,
  showEval: false,
  level: 2,
  color: "white",
  manualCorners: null,
  minutes: 15,
  increment: 10,
  videoSource: "camera",
  privacySeen: false
};

export const loadSettings = (): Settings => {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
};

export const saveSettings = (s: Settings) => localStorage.setItem(KEY, JSON.stringify(s));
