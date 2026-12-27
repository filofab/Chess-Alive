// Lichess Board API: play real-time games on lichess.org with a physical board.
// Docs: https://lichess.org/api#tag/board  (needs a personal token with the board:play scope)
import { type Color, START_FEN } from "../chess/rules";
import type { Clocks, GameResult } from "../game/types";
import type { Opponent, OpponentEvents } from "./types";

export const LICHESS = "https://lichess.org";
/** The only permission the app needs: it covers games, challenges, seeks and the event stream. */
export const PLAY_SCOPE = "board:play";
/** Lichess's page to manage the personal tokens. */
export const TOKENS_URL = `${LICHESS}/account/oauth/token`;
/** The page to create one, with the right box already ticked. */
export const TOKEN_URL = `${TOKENS_URL}/create?scopes[]=${PLAY_SCOPE}&description=Chess%20Alive`;

export class LichessError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Reads a newline-delimited JSON stream, calling `onLine` for each object, until it ends or is aborted. */
export const readNdjson = async (
  response: Response,
  onLine: (obj: Record<string, unknown>) => void
): Promise<void> => {
  if (!response.body) {
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf("\n");
    while (nl >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) {
        try {
          onLine(JSON.parse(line));
        } catch {
          // keep-alive or partial garbage: ignore
        }
      }
      nl = buffer.indexOf("\n");
    }
  }
};

export interface LichessGameStart {
  gameId: string;
  color: Color;
  opponent: string;
  speed?: string;
  isMyTurn?: boolean;
}

export class LichessClient {
  constructor(readonly token: string) {}

  async #fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${LICHESS}${path}`, {
      ...init,
      headers: { ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...(init.headers ?? {}) }
    });
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText}`;
      try {
        const body = await res.json();
        msg = typeof body.error === "string" ? body.error : JSON.stringify(body.error ?? body);
      } catch {
        // not JSON
      }
      throw new LichessError(msg, res.status);
    }
    return res;
  }

  #post(path: string, params?: Record<string, string | number | boolean>, signal?: AbortSignal) {
    const body = params
      ? new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
      : undefined;
    return this.#fetch(path, {
      method: "POST",
      body,
      signal,
      headers: body ? { "Content-Type": "application/x-www-form-urlencoded" } : {}
    });
  }

  async account(): Promise<{ id: string; username: string }> {
    return (await this.#fetch("/api/account")).json();
  }

  /** What this token may do (e.g. "board:play"), or null if Lichess doesn't know it. */
  async scopes(): Promise<string[] | null> {
    const res = await this.#fetch("/api/token/test", {
      method: "POST",
      body: this.token,
      headers: { "Content-Type": "text/plain" }
    });
    const info = ((await res.json()) as Record<string, { scopes?: string } | null>)[this.token];
    return info ? (info.scopes ?? "").split(/[\s,]+/).filter(Boolean) : null;
  }

  /** Streams account events (games starting, challenges). Resolves when the stream closes. */
  async streamEvents(onEvent: (e: Record<string, unknown>) => void, signal: AbortSignal): Promise<void> {
    const res = await this.#fetch("/api/stream/event", { signal });
    await readNdjson(res, onEvent);
  }

  async streamGame(gameId: string, onEvent: (e: Record<string, unknown>) => void, signal: AbortSignal) {
    const res = await this.#fetch(`/api/board/game/stream/${gameId}`, { signal });
    await readNdjson(res, onEvent);
  }

  /** Game against Lichess's own computer (level 1-8). Returns the game id. */
  async challengeAi(opts: { level: number; limitSec: number; incrementSec: number; color: Color | "random" }) {
    const res = await this.#post("/api/challenge/ai", {
      level: opts.level,
      "clock.limit": opts.limitSec,
      "clock.increment": opts.incrementSec,
      color: opts.color
    });
    const game = await res.json();
    return game.id as string;
  }

  /** Challenge a friend by username; the game starts (event stream) when they accept. */
  async challengeUser(opts: {
    username: string;
    limitSec: number;
    incrementSec: number;
    color: Color | "random";
    rated: boolean;
  }) {
    const res = await this.#post(`/api/challenge/${encodeURIComponent(opts.username)}`, {
      rated: opts.rated,
      "clock.limit": opts.limitSec,
      "clock.increment": opts.incrementSec,
      color: opts.color
    });
    return res.json();
  }

  /**
   * Seek a random opponent (rapid or slower). The seek lasts while the request is open: abort `signal` to cancel.
   * The game itself arrives on the event stream.
   */
  async seek(opts: { minutes: number; increment: number; rated: boolean }, signal: AbortSignal) {
    const res = await this.#post(
      "/api/board/seek",
      { time: opts.minutes, increment: opts.increment, rated: opts.rated },
      signal
    );
    await readNdjson(res, () => undefined);
  }

  move(gameId: string, uci: string) {
    return this.#post(`/api/board/game/${gameId}/move/${uci}`);
  }

  resign(gameId: string) {
    return this.#post(`/api/board/game/${gameId}/resign`);
  }

  draw(gameId: string, accept: boolean) {
    return this.#post(`/api/board/game/${gameId}/draw/${accept ? "yes" : "no"}`);
  }

  abort(gameId: string) {
    return this.#post(`/api/board/game/${gameId}/abort`);
  }

  /** Imports a PGN for analysis; anyone may do this, the token just raises the rate limit. */
  async importPgn(pgn: string): Promise<string> {
    const res = await this.#post("/api/import", { pgn });
    const body = await res.json();
    return body.url as string;
  }
}

/** Parses the start of a game stream (gameFull), to set up the session before playing. */
export interface LichessGameInfo {
  gameId: string;
  userColor: Color;
  opponentName: string;
  startFen: string;
  moves: string[];
}

const playerName = (p: Record<string, unknown> | undefined): string => {
  if (!p) {
    return "?";
  }
  if (typeof p.aiLevel === "number") {
    return `Lichess AI livello ${p.aiLevel}`;
  }
  const rating = typeof p.rating === "number" ? ` (${p.rating})` : "";
  return `${String(p.name ?? p.id ?? "?")}${rating}`;
};

const STATUS_IT: Record<string, string> = {
  mate: "Scacco matto",
  resign: "Abbandono",
  stalemate: "Stallo",
  timeout: "Tempo scaduto",
  outoftime: "Tempo scaduto",
  draw: "Patta",
  aborted: "Partita annullata",
  noStart: "Partita non iniziata",
  cheat: "Irregolarità",
  variantEnd: "Fine variante",
  insufficientMaterialClaim: "Materiale insufficiente"
};

/**
 * Opens a game's stream, waits for its first message and returns the info needed to start the session, plus an
 * opponent that keeps listening to the same stream.
 */
export const openLichessGame = async (
  client: LichessClient,
  gameId: string,
  myId: string
): Promise<{ info: LichessGameInfo; opponent: LichessOpponent }> => {
  const abort = new AbortController();
  let resolveFull: (v: Record<string, unknown>) => void = () => undefined;
  const full = new Promise<Record<string, unknown>>((r) => {
    resolveFull = r;
  });
  const backlog: Record<string, unknown>[] = [];
  let sink: ((e: Record<string, unknown>) => void) | null = null;
  const stream = client.streamGame(
    gameId,
    (e) => {
      if (e.type === "gameFull") {
        resolveFull(e);
      }
      if (sink) {
        sink(e);
      } else {
        backlog.push(e);
      }
    },
    abort.signal
  );
  stream.catch(() => undefined);
  const g = await full;
  const white = g.white as Record<string, unknown>;
  const black = g.black as Record<string, unknown>;
  const userColor: Color = white?.id === myId ? "white" : "black";
  const initialFen = String(g.initialFen ?? "startpos");
  const state = g.state as Record<string, unknown>;
  const moves = String(state?.moves ?? "")
    .split(" ")
    .filter(Boolean);
  const info: LichessGameInfo = {
    gameId,
    userColor,
    opponentName: playerName(userColor === "white" ? black : white),
    startFen: initialFen === "startpos" ? START_FEN : initialFen,
    moves
  };
  const opponent = new LichessOpponent(client, info, abort, (fn) => {
    sink = fn;
    for (const e of backlog.splice(0)) {
      fn(e);
    }
  });
  return { info, opponent };
};

export class LichessOpponent implements Opponent {
  readonly name: string;
  readonly allowsAssist = false; // never any engine help against a human (Lichess fair play)
  readonly #client: LichessClient;
  readonly #info: LichessGameInfo;
  readonly #abort: AbortController;
  #known: string[];
  #events: OpponentEvents | null = null;
  #ended = false;

  constructor(
    client: LichessClient,
    info: LichessGameInfo,
    abort: AbortController,
    attach: (fn: (e: Record<string, unknown>) => void) => void
  ) {
    this.#client = client;
    this.#info = info;
    this.#abort = abort;
    this.name = info.opponentName;
    this.#known = [...info.moves];
    this.#attach = attach;
  }

  readonly #attach: (fn: (e: Record<string, unknown>) => void) => void;

  connect(events: OpponentEvents): void {
    this.#events = events;
    this.#attach((e) => this.#onEvent(e));
  }

  userMoved(uci: string, moves: string[]): void {
    this.#known = [...moves];
    this.#client.move(this.#info.gameId, uci).catch((e: Error) => {
      this.#events?.message(`Lichess ha rifiutato la mossa ${uci}: ${e.message}`);
    });
  }

  requestMove(): void {
    // The remote player's moves arrive on the game stream
  }

  resign(): void {
    const req = this.#known.length < 2 ? this.#client.abort(this.#info.gameId) : this.#client.resign(this.#info.gameId);
    req.catch((e: Error) => this.#events?.message(`Errore: ${e.message}`));
  }

  offerDraw(): void {
    this.#client
      .draw(this.#info.gameId, true)
      .then(() => this.#events?.message("Patta proposta"))
      .catch((e: Error) => this.#events?.message(`Errore: ${e.message}`));
  }

  dispose(): void {
    this.#abort.abort();
  }

  #onEvent(e: Record<string, unknown>): void {
    const state = (e.type === "gameFull" ? e.state : e) as Record<string, unknown>;
    if (e.type === "opponentGone") {
      this.#events?.message(e.gone ? "L'avversario si è disconnesso" : "L'avversario è tornato");
      return;
    }
    if (e.type === "chatLine") {
      if (e.username !== "lichess") {
        this.#events?.message(`💬 ${String(e.username)}: ${String(e.text)}`);
      }
      return;
    }
    if (state?.type !== "gameState") {
      return;
    }
    const moves = String(state.moves ?? "")
      .split(" ")
      .filter(Boolean);
    const turnColor = (n: number): Color => (n % 2 === 0) === this.#startsWhite() ? "white" : "black";
    if (moves.length > this.#known.length && moves.slice(0, this.#known.length).every((m, i) => m === this.#known[i])) {
      for (let i = this.#known.length; i < moves.length; i++) {
        if (turnColor(i) !== this.#info.userColor) {
          this.#events?.move(moves[i]);
        }
      }
      this.#known = moves;
    }
    if (typeof state.wtime === "number" && typeof state.btime === "number") {
      const clocks: Clocks = {
        white: state.wtime,
        black: state.btime,
        running: String(state.status) === "started" && moves.length >= 2 ? turnColor(moves.length) : null,
        at: Date.now()
      };
      this.#events?.clock(clocks);
    }
    if (state.wdraw && this.#info.userColor === "black") {
      this.#events?.message("Il Bianco propone patta");
    }
    if (state.bdraw && this.#info.userColor === "white") {
      this.#events?.message("Il Nero propone patta");
    }
    const status = String(state.status ?? "started");
    if (!this.#ended && status !== "started" && status !== "created") {
      this.#ended = true;
      const winner = state.winner === "white" || state.winner === "black" ? (state.winner as Color) : null;
      const result: GameResult = { winner, reason: STATUS_IT[status] ?? status };
      this.#events?.end(result);
    }
  }

  #startsWhite(): boolean {
    return this.#info.startFen.split(" ")[1] !== "b";
  }
}
