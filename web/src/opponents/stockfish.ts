// The computer opponent: Stockfish (WebAssembly, lite single-threaded build) in a Web Worker.
import { type Color, positionAfter } from "../chess/rules";
import type { Opponent, OpponentEvents } from "./types";

export const STOCKFISH_URL = `${import.meta.env.BASE_URL}vendor/stockfish/stockfish.js`;

/** Levels 1-8, roughly like Lichess's computer levels. */
export const LEVELS = [
  { skill: 0, depth: 1, movetime: 50, label: "Principiante" },
  { skill: 3, depth: 2, movetime: 100, label: "Facile" },
  { skill: 6, depth: 4, movetime: 150, label: "Facile+" },
  { skill: 9, depth: 6, movetime: 250, label: "Medio" },
  { skill: 12, depth: 8, movetime: 400, label: "Medio+" },
  { skill: 15, depth: 12, movetime: 700, label: "Forte" },
  { skill: 18, depth: 16, movetime: 1000, label: "Molto forte" },
  { skill: 20, depth: 22, movetime: 1500, label: "Massimo" }
] as const;

export interface SearchResult {
  bestmove: string;
  /** Score from White's point of view, in centipawns (mates as ±100000). */
  scoreCp: number | null;
}

/** Minimal UCI driver. */
export class StockfishEngine {
  readonly #worker: Worker;
  readonly #ready: Promise<void>;
  #lineHandlers: ((line: string) => void)[] = [];

  constructor(url = STOCKFISH_URL) {
    this.#worker = new Worker(url);
    this.#worker.onmessage = (e: MessageEvent) => {
      const line = typeof e.data === "string" ? e.data : String(e.data);
      for (const h of [...this.#lineHandlers]) {
        h(line);
      }
    };
    this.#ready = (async () => {
      await this.#exchange("uci", (l) => l === "uciok");
      await this.isReady();
    })();
  }

  get ready(): Promise<void> {
    return this.#ready;
  }

  send(cmd: string): void {
    this.#worker.postMessage(cmd);
  }

  isReady(): Promise<void> {
    return this.#exchange("isready", (l) => l === "readyok").then(() => undefined);
  }

  setOption(name: string, value: string | number | boolean): void {
    this.send(`setoption name ${name} value ${value}`);
  }

  async search(opts: { fen: string; moves: string[]; depth?: number; movetime?: number }): Promise<SearchResult> {
    await this.#ready;
    const turn: Color = positionAfter(opts.fen, opts.moves).turn;
    let scoreCp: number | null = null;
    const pos = `position fen ${opts.fen}${opts.moves.length ? ` moves ${opts.moves.join(" ")}` : ""}`;
    this.send(pos);
    const limits = [opts.depth ? `depth ${opts.depth}` : "", opts.movetime ? `movetime ${opts.movetime}` : ""]
      .filter(Boolean)
      .join(" ");
    const last = await this.#exchange(`go ${limits || "movetime 500"}`, (line) => {
      const m = /score (cp|mate) (-?\d+)/.exec(line);
      if (m) {
        const v = Number(m[2]);
        const cp = m[1] === "cp" ? v : Math.sign(v) * 100000;
        scoreCp = turn === "white" ? cp : -cp; // UCI scores are from the side to move
      }
      return line.startsWith("bestmove");
    });
    const bestmove = last.split(/\s+/)[1];
    return { bestmove, scoreCp };
  }

  stop(): void {
    this.send("stop");
  }

  dispose(): void {
    this.send("quit");
    this.#worker.terminate();
  }

  #exchange(cmd: string, done: (line: string) => boolean): Promise<string> {
    return new Promise((resolve) => {
      const handler = (line: string) => {
        if (done(line)) {
          this.#lineHandlers = this.#lineHandlers.filter((h) => h !== handler);
          resolve(line);
        }
      };
      this.#lineHandlers.push(handler);
      this.send(cmd);
    });
  }
}

export class StockfishOpponent implements Opponent {
  readonly name: string;
  readonly allowsAssist = true;
  readonly #engine: StockfishEngine;
  readonly #startFen: string;
  readonly #level: (typeof LEVELS)[number];
  #events: OpponentEvents | null = null;
  #disposed = false;
  #thinking = 0;

  constructor(opts: { level: number; startFen: string; engine?: StockfishEngine }) {
    const idx = Math.min(Math.max(opts.level, 1), LEVELS.length) - 1;
    this.#level = LEVELS[idx];
    this.name = `Stockfish livello ${idx + 1}`;
    this.#startFen = opts.startFen;
    this.#engine = opts.engine ?? new StockfishEngine();
    void this.#engine.ready.then(() => {
      this.#engine.setOption("Skill Level", this.#level.skill);
      this.#engine.send("ucinewgame");
    });
  }

  connect(events: OpponentEvents): void {
    this.#events = events;
  }

  userMoved(_uci: string, moves: string[]): void {
    this.requestMove(moves);
  }

  requestMove(moves: string[]): void {
    void this.#think(moves);
  }

  takeback(_moves: string[]): void {
    // A search still running answers an older position: its result is dropped
    this.#thinking++;
  }

  resign(): void {
    this.#engine.stop();
  }

  dispose(): void {
    this.#disposed = true;
    this.#engine.dispose();
  }

  async #think(moves: string[]): Promise<void> {
    const id = ++this.#thinking;
    const started = performance.now();
    try {
      const { bestmove, scoreCp } = await this.#engine.search({
        fen: this.#startFen,
        moves,
        depth: this.#level.depth,
        movetime: this.#level.movetime
      });
      // A short pause so the reply doesn't feel instantaneous
      const wait = Math.max(0, 600 - (performance.now() - started));
      await new Promise((r) => setTimeout(r, wait));
      if (this.#disposed || id !== this.#thinking || !bestmove || bestmove === "(none)") {
        return;
      }
      this.#events?.evaluation?.(scoreCp);
      this.#events?.move(bestmove);
    } catch (e) {
      this.#events?.message(`Errore del motore: ${String(e)}`);
    }
  }
}
