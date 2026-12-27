// The panel in another window of the same computer: the glasses are plugged into the PC as a second screen, and the app
// and the panel talk to each other inside the browser, with no hub in between.
import { STORE } from "../channel";
import type { Color } from "../chess/rules";
import type { GameSnapshot } from "../game/types";
import type { MoveOutput } from "./moveOutput";

/** What the player has to do before the game starts, for the glasses. */
export interface PanelSetup {
  title: string;
  lines: string[];
  tone: "act" | "warn" | "ok";
  fen: string;
  orientation: Color;
  marked: string[];
}

export type ToPanel =
  | { to: "panel"; type: "state"; snapshot: GameSnapshot }
  | { to: "panel"; type: "setup"; setup: PanelSetup }
  | { to: "panel"; type: "idle" }
  /** The app is still here. */
  | { to: "panel"; type: "here" }
  | { to: "panel"; type: "bye" }
  /** Whether the glasses' camera sees the board. */
  | { to: "panel"; type: "board"; seen: boolean }
  /** The panel is held by a hand (outlined), or let go. */
  | { to: "panel"; type: "held"; held: boolean }
  /** By how much of the screen's width and height to move it. */
  | { to: "panel"; type: "move"; dx: number; dy: number }
  | { to: "panel"; type: "zoom"; by: number }
  /** A sign being held: from 0 to 1, when it takes effect. Null: no sign. */
  | { to: "panel"; type: "sign"; label: string | null; progress: number };

export type ToApp = { to: "app"; type: "hello" | "here" | "bye" };

export const LINK = `${STORE}:panel`;
export const HERE_MS = 2000;
/** Generous: browsers slow down the timers of covered windows to one a minute. Closing a window is told at once. */
export const SILENCE_MS = 70_000;
/** Opens the panel for this mode rather than for the hub. */
export const PC_HASH = "#pc";

export class PcPanel {
  #link: BroadcastChannel | null = null;
  #open = false;
  #lastNews = 0;
  #now: ToPanel = { to: "panel", type: "idle" };
  #boardSeen = true;
  readonly #listeners = new Set<() => void>();

  /** Whether a panel is open. */
  readonly isOpen = (): boolean => this.#open;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  start(): void {
    if (this.#link || typeof BroadcastChannel === "undefined") return;
    this.#link = new BroadcastChannel(LINK);
    this.#link.onmessage = (e: MessageEvent<ToApp | ToPanel>) => {
      if (e.data.to !== "app") return;
      this.#lastNews = Date.now();
      this.#set(e.data.type !== "bye");
      if (e.data.type === "hello") {
        this.send(this.#now);
        this.send({ to: "panel", type: "board", seen: this.#boardSeen });
      }
    };
    setInterval(() => {
      if (this.#open && Date.now() - this.#lastNews > SILENCE_MS) this.#set(false);
      if (this.#open) this.send({ to: "panel", type: "here" });
    }, HERE_MS);
    globalThis.addEventListener?.("pagehide", () => this.send({ to: "panel", type: "bye" }));
    // A panel that was already open (the app was reloaded) answers at once
    this.send(this.#now);
  }

  /** For the game session: every change goes to the panel. */
  readonly output: MoveOutput = { state: (snapshot) => this.#show({ to: "panel", type: "state", snapshot }) };

  setup(setup: PanelSetup): void {
    this.#show({ to: "panel", type: "setup", setup });
  }

  boardSeen(seen: boolean): void {
    if (seen === this.#boardSeen) return;
    this.#boardSeen = seen;
    this.send({ to: "panel", type: "board", seen });
  }

  /** The game was left. */
  clear(): void {
    this.boardSeen(true);
    if (this.#now.type !== "idle") this.#show({ to: "panel", type: "idle" });
  }

  send(message: ToPanel): void {
    this.#link?.postMessage(message);
  }

  #show(message: ToPanel): void {
    this.#now = message;
    this.send(message);
  }

  #set(open: boolean): void {
    if (open === this.#open) return;
    this.#open = open;
    for (const l of this.#listeners) l();
  }
}

export const pcPanel = new PcPanel();
