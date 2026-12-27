import type { BoardCorners } from "../ar/homography";
import { STORE } from "../channel";
import type { CameraChoice } from "../vision/cameras";

export interface Settings {
  lichessToken: string;
  voice: boolean;
  showGrid: boolean;
  showEval: boolean;
  level: number;
  color: "white" | "black" | "random";
  /** Board corners tapped by hand; null = follow the recogniser. */
  manualCorners: BoardCorners | null;
  /** Lichess games: days for each move (they can be left and resumed), or a clock. */
  pace: "days" | "clock";
  days: number;
  minutes: number;
  increment: number;
  /** Where the board image comes from: the camera, or a video file (for testing). */
  videoSource: "camera" | "file";
  /** Which of the phone's cameras to use; null = the rear one the phone prefers. */
  camera: CameraChoice | null;
  /** Commands by hand signs, with the glasses' camera. */
  gestures: boolean;
  /** The explanation of where the games are kept has been read (it opens by itself the first time). */
  privacySeen: boolean;
}

const KEY = `${STORE}:settings`;

export const DEFAULT_SETTINGS: Settings = {
  lichessToken: "",
  voice: true,
  showGrid: false,
  showEval: false,
  level: 2,
  color: "white",
  manualCorners: null,
  pace: "days",
  days: 3,
  minutes: 15,
  increment: 10,
  videoSource: "camera",
  camera: null,
  gestures: true,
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
