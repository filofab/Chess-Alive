// Sends the game to the hub on the PC, which passes it on to the XREAL glasses. Only when the app itself was opened from
// the hub: a page from elsewhere can't talk to the PC.
import { SOURCE_PATH, type SourceMessage, type SourceReply } from "@shared/protocol";
import { BETA } from "../channel";
import type { GameSnapshot } from "../game/types";
import type { MoveOutput } from "./moveOutput";
import { pcPanel } from "./pcPanel";

export interface GlassesStatus {
  /** This page comes from the hub. */
  hub: boolean;
  /** The hub answers. */
  connected: boolean;
  /** Displays showing the game (panel or Unity app). */
  displays: number;
}

const PING_MS = 4000;
const RETRY_MS = 2000;

/** The clocks as they are now, so that whoever receives them needn't share this phone's idea of the time. */
export const clocksNow = (s: GameSnapshot, now = Date.now()): GameSnapshot => {
  if (!s.clocks) return s;
  const { running, at } = s.clocks;
  const left = (c: "white" | "black") => s.clocks![c] - (running === c && s.phase !== "over" ? now - at : 0);
  return { ...s, clocks: { white: left("white"), black: left("black"), running, at: now } };
};

export class Glasses {
  #status: GlassesStatus = { hub: false, connected: false, displays: 0 };
  readonly #listeners = new Set<() => void>();
  readonly #id = Math.random().toString(36).slice(2, 12);
  #game: GameSnapshot | null = null;
  /** The game changed since it was last sent. */
  #changed = false;
  #busy = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  readonly status = (): GlassesStatus => this.#status;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Finds out whether this page comes from the hub, and if so keeps in touch with it. */
  async start(): Promise<void> {
    try {
      const res = await fetch("/status", { cache: "no-store" });
      const status = res.ok ? await res.json() : null;
      if (!Array.isArray(status?.rooms)) return;
    } catch {
      return; // no hub here
    }
    this.#set({ hub: true });
    // The phone stops the timers in the background: show up again at once when it comes back
    globalThis.document?.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void this.#send());
    await this.#send();
  }

  /** For the game session: every change goes to the glasses. */
  readonly output: MoveOutput = {
    state: (s) => {
      this.#game = s;
      this.#changed = true;
      void this.#send();
    }
  };

  /** The game was left. */
  clear(): void {
    if (!this.#game) return;
    this.#game = null;
    this.#changed = true;
    void this.#send();
  }

  #set(patch: Partial<GlassesStatus>): void {
    const next = { ...this.#status, ...patch };
    if (next.hub === this.#status.hub && next.connected === this.#status.connected && next.displays === this.#status.displays) return;
    this.#status = next;
    for (const l of this.#listeners) l();
  }

  /** One request at a time, always with the latest game; in between, a ping says the phone is still here. */
  async #send(): Promise<void> {
    if (!this.#status.hub || this.#busy) return;
    this.#busy = true;
    clearTimeout(this.#timer);
    const changed = this.#changed;
    this.#changed = false;
    const message: SourceMessage = !changed
      ? { type: "ping" }
      : this.#game
        ? { type: "state", snapshot: clocksNow(this.#game) }
        : { type: "idle" };
    let wait = RETRY_MS;
    try {
      const res = await fetch(`${SOURCE_PATH}?id=${this.#id}&name=iPhone`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(5000)
      });
      if (!res.ok) throw new Error(`${res.status}`);
      const { peers, hasState }: SourceReply = await res.json();
      if (this.#game && !hasState) this.#changed = true; // the hub was restarted
      this.#set({ connected: true, displays: peers.panel + peers.ar });
      wait = this.#changed ? 0 : PING_MS;
    } catch {
      this.#changed ||= changed;
      this.#set({ connected: false, displays: 0 });
    }
    this.#busy = false;
    this.#timer = setTimeout(() => void this.#send(), wait);
  }
}

export const glasses = new Glasses();

/** For now the glasses are only in the beta (and in development). */
if (typeof window !== "undefined" && (BETA || import.meta.env.DEV) && !import.meta.env.VITEST) {
  void glasses.start();
  pcPanel.start();
}
