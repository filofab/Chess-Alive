// Lichess Board API: play real-time games on lichess.org with a physical board.
// Docs: https://lichess.org/api#tag/board  (needs a personal token with the board:play scope)
import { type Color, movesTextToUci, START_FEN } from "../chess/rules";
import type { Clocks, GameResult } from "../game/types";
import type { Opponent, OpponentEvents } from "./types";

export const LICHESS = "https://lichess.org";
/** The one permission the app can't do without: it covers games, challenges, seeks and the event stream. */
export const PLAY_SCOPE = "board:play";
/** Optional: the list of friends (the players this account follows). */
export const FRIENDS_SCOPE = "follow:read";
/** Lichess's page to manage the personal tokens. */
export const TOKENS_URL = `${LICHESS}/account/oauth/token`;
/** The page to create one, with the right boxes already ticked. */
export const TOKEN_URL = `${TOKENS_URL}/create?scopes[]=${PLAY_SCOPE}&scopes[]=${FRIENDS_SCOPE}&description=Chess%20Alive`;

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
  onLine: (obj: Record<string, unknown>) => void,
  /** Something arrived, even just the empty lines that keep the connection alive. */
  onData?: () => void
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
    onData?.();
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

/** A clock for the whole game, or days for each move: only the latter can be left and resumed at will. */
export type Pace = { limitSec: number; incrementSec: number } | { days: number };

const paceParams = (pace: Pace): Record<string, number> =>
  "days" in pace ? { days: pace.days } : { "clock.limit": pace.limitSec, "clock.increment": pace.incrementSec };

/** A challenge received from another player. */
export interface LichessChallenge {
  id: string;
  from: string;
  rated: boolean;
  /** The side this player would have; null if drawn at random. */
  color: Color | null;
  /** Null: no time limit. */
  pace: Pace | null;
  /** Why it can't be played on a real board, if so. */
  obstacle: "variant" | "speed" | null;
}

/** Reads a "challenge" event. Null if it isn't one received by `myId` (Lichess also announces those we send). */
export const receivedChallenge = (e: Record<string, unknown>, myId: string): LichessChallenge | null => {
  const c = e.challenge as Record<string, unknown> | undefined;
  const from = c?.challenger as Record<string, unknown> | null | undefined;
  if (!c || typeof c.id !== "string" || from?.id === myId) return null;
  const time = (c.timeControl ?? {}) as Record<string, unknown>;
  // Challenges already waiting when we connect come without `compat`: Lichess's rule is "blitz or slower"
  const board = (e.compat as Record<string, unknown> | undefined)?.board ?? !["ultraBullet", "bullet"].includes(String(c.speed));
  return {
    id: c.id,
    from: from ? playerName(from) : "Un giocatore anonimo",
    rated: Boolean(c.rated),
    color: c.color === "white" ? "black" : c.color === "black" ? "white" : null, // Lichess gives the challenger's
    pace:
      time.type === "clock"
        ? { limitSec: Number(time.limit), incrementSec: Number(time.increment) }
        : time.type === "correspondence"
          ? { days: Number(time.daysPerTurn) }
          : null,
    obstacle: !["standard", "fromPosition"].includes(String((c.variant as Record<string, unknown>)?.key)) ? "variant" : board ? null : "speed"
  };
};

/** A game in progress on Lichess. */
export interface LichessOngoing {
  gameId: string;
  color: Color;
  opponent: string;
  fen: string;
  isMyTurn: boolean;
  /** Played with a clock, which keeps running while the player is away. */
  clocked: boolean;
  secondsLeft: number | null;
}

/** A game that ended on Lichess, perhaps while the app was closed. */
export interface LichessFinished {
  startFen: string;
  moves: string[];
  /** Lichess's own PGN, in case the moves can't be read. */
  pgn: string;
  winner: Color | null;
  reason: string;
  endedAt: string; // ISO
}

export interface LichessPlayer {
  id: string;
  name: string;
  online: boolean;
  seenAt: number;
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

  async streamGame(gameId: string, onEvent: (e: Record<string, unknown>) => void, signal: AbortSignal, onData?: () => void) {
    const res = await this.#fetch(`/api/board/game/stream/${gameId}`, { signal });
    await readNdjson(res, onEvent, onData);
  }

  /** Game against Lichess's own computer (level 1-8). Returns the game id. */
  async challengeAi(opts: { level: number; pace: Pace; color: Color | "random" }) {
    const res = await this.#post("/api/challenge/ai", { level: opts.level, ...paceParams(opts.pace), color: opts.color });
    const game = await res.json();
    return game.id as string;
  }

  /** Challenge with days for each move: it stays open until the friend answers. */
  async challengeByDays(opts: { username: string; days: number; color: Color | "random" }): Promise<void> {
    await this.#post(`/api/challenge/${encodeURIComponent(opts.username)}`, { rated: false, days: opts.days, color: opts.color });
  }

  /**
   * Challenge with a clock. Lichess drops it after 20 seconds unless this request stays open: abort `signal` to give up.
   * Resolves with the friend's answer, or null if the challenge just expired.
   */
  async challengeLive(
    opts: { username: string; limitSec: number; incrementSec: number; color: Color | "random" },
    signal: AbortSignal,
    onSent: (challengeId: string) => void
  ): Promise<"accepted" | "declined" | "canceled" | null> {
    const res = await this.#post(
      `/api/challenge/${encodeURIComponent(opts.username)}`,
      { rated: false, ...paceParams(opts), color: opts.color, keepAliveStream: true },
      signal
    );
    let answer: "accepted" | "declined" | "canceled" | null = null;
    await readNdjson(res, (e) => {
      const id = (e.challenge as Record<string, unknown> | undefined)?.id ?? e.id;
      if (typeof id === "string") onSent(id);
      if (e.done === "accepted" || e.done === "declined" || e.done === "canceled") answer = e.done;
    });
    return answer;
  }

  /** The game that starts has the same id as the challenge. */
  acceptChallenge(id: string) {
    return this.#post(`/api/challenge/${id}/accept`);
  }

  declineChallenge(id: string, reason: "generic" | "variant" | "tooFast" = "generic") {
    return this.#post(`/api/challenge/${id}/decline`, { reason });
  }

  cancelChallenge(id: string) {
    return this.#post(`/api/challenge/${id}/cancel`);
  }

  /** The players this account follows. Needs the follow:read scope (else a LichessError with status 403). */
  async following(signal?: AbortSignal): Promise<LichessPlayer[]> {
    const res = await this.#fetch("/api/rel/following", { signal });
    const friends: LichessPlayer[] = [];
    await readNdjson(res, (u) => {
      if (typeof u.id === "string" && !u.disabled) {
        friends.push({ id: u.id, name: String(u.username ?? u.id), online: false, seenAt: Number(u.seenAt ?? 0) });
      }
    });
    return friends;
  }

  /** Which of these players are connected now. */
  async online(ids: string[], signal?: AbortSignal): Promise<Set<string>> {
    const online = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
      const res = await this.#fetch(`/api/users/status?ids=${ids.slice(i, i + 100).join(",")}`, { signal });
      for (const u of (await res.json()) as { id: string; online?: boolean }[]) if (u.online) online.add(u.id);
    }
    return online;
  }

  /** Players whose name starts with `term` (3 letters or more), those this account follows first. */
  async searchPlayers(term: string, signal?: AbortSignal): Promise<LichessPlayer[]> {
    const query = new URLSearchParams({ term, object: "true", friend: "true" });
    const { result } = (await (await this.#fetch(`/api/player/autocomplete?${query}`, { signal })).json()) as {
      result?: { id: string; name: string; online?: boolean }[];
    };
    return (result ?? []).map((u) => ({ id: u.id, name: u.name, online: Boolean(u.online), seenAt: 0 }));
  }

  /** This account's games in progress that can be played on a normal board, the most urgent first. */
  async playing(): Promise<LichessOngoing[]> {
    const body = await (await this.#fetch("/api/account/playing?nb=50")).json();
    return (body.nowPlaying as Record<string, unknown>[])
      .filter((g) => ["standard", "fromPosition"].includes(String((g.variant as Record<string, unknown>)?.key)))
      .map((g) => {
        const opponent = g.opponent as Record<string, unknown>;
        return {
          gameId: String(g.gameId),
          color: g.color as Color,
          opponent: playerName({ aiLevel: opponent?.ai, name: opponent?.username, rating: opponent?.rating }),
          fen: String(g.fen),
          isMyTurn: Boolean(g.isMyTurn),
          clocked: g.speed !== "correspondence",
          secondsLeft: typeof g.secondsLeft === "number" ? g.secondsLeft : null
        };
      });
  }

  /** How a game ended. Null if it is still being played; "gone" if Lichess has nothing worth keeping (never started). */
  async finished(gameId: string): Promise<LichessFinished | null | "gone"> {
    let g: Record<string, unknown>;
    try {
      const res = await this.#fetch(`/game/export/${gameId}?pgnInJson=true&clocks=false&evals=false&opening=false`, {
        headers: { Accept: "application/json" }
      });
      g = await res.json();
    } catch (e) {
      if (e instanceof LichessError && e.status === 404) return "gone";
      throw e;
    }
    const status = String(g.status);
    if (status === "created" || status === "started") return null;
    const text = String(g.moves ?? "").trim();
    if (!text || status === "aborted" || status === "noStart") return "gone";
    const startFen = typeof g.initialFen === "string" && g.initialFen !== "startpos" ? g.initialFen : START_FEN;
    let moves: string[] = [];
    try {
      moves = movesTextToUci(startFen, text);
      if (moves.length !== text.split(/\s+/).length) moves = []; // stopped at a move it doesn't understand
    } catch {
      // keep Lichess's PGN only
    }
    return {
      startFen,
      moves,
      pgn: String(g.pgn ?? ""),
      winner: g.winner === "white" || g.winner === "black" ? g.winner : null,
      reason: STATUS_IT[status] ?? status,
      endedAt: new Date(Number(g.lastMoveAt ?? g.createdAt ?? Date.now())).toISOString()
    };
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
  /** Played with a clock, which keeps running while the player is away. */
  clocked: boolean;
  daysPerTurn: number | null;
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

/** Pauses before opening a dropped stream again. */
const RETRY_MS = [1000, 2000, 5000, 10000];
/** Lichess sends at least an empty line every 6 seconds or so: after this long, the connection is dead. */
const SILENCE_MS = 25000;

type OpenStream = (onEvent: (e: Record<string, unknown>) => void, signal: AbortSignal, onData: () => void) => Promise<void>;

/**
 * Keeps a game's stream open: phones cut it when the screen locks or the network drops. Lichess starts every stream
 * with the whole game, so nothing is lost in between.
 */
class GameStream {
  readonly #open: OpenStream;
  #sink: ((e: Record<string, unknown>) => void) | null = null;
  #backlog: Record<string, unknown>[] = [];
  #connection = new AbortController();
  #endPause: () => void = () => undefined;
  #lastData = Date.now();
  #closed = false;
  readonly #watch: ReturnType<typeof setInterval>;
  /** The game as Lichess sent it first. Rejects if Lichess refuses to show it. */
  readonly full: Promise<Record<string, unknown>>;

  constructor(open: OpenStream) {
    this.#open = open;
    let refuse: (e: Error) => void = () => undefined;
    this.full = new Promise((resolve, reject) => {
      refuse = reject;
      this.#onFull = resolve;
    });
    this.#watch = setInterval(() => {
      if (Date.now() - this.#lastData > SILENCE_MS) this.reconnect();
    }, 5000);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.#onVisible);
    void this.#run(refuse);
  }

  #onFull: (e: Record<string, unknown>) => void = () => undefined;

  readonly #onVisible = () => {
    if (document.visibilityState === "visible") this.reconnect();
  };

  async #run(refuse: (e: Error) => void) {
    for (let tries = 0; !this.#closed; tries++) {
      this.#connection = new AbortController();
      this.#lastData = Date.now();
      try {
        await this.#open(
          (e) => {
            tries = 0;
            this.#emit(e);
          },
          this.#connection.signal,
          () => {
            this.#lastData = Date.now();
          }
        );
      } catch (e) {
        if (e instanceof LichessError && e.status < 500 && e.status !== 429) {
          refuse(e); // no use insisting
          this.close();
        }
      }
      if (this.#closed) return;
      await new Promise<void>((resolve) => {
        this.#endPause = resolve;
        setTimeout(resolve, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
      });
    }
  }

  #emit(e: Record<string, unknown>) {
    if (e.type === "gameFull") this.#onFull(e);
    if (this.#sink) this.#sink(e);
    else this.#backlog.push(e);
  }

  /** Hands over the events, starting from those already received. */
  attach(sink: (e: Record<string, unknown>) => void) {
    this.#sink = sink;
    for (const e of this.#backlog.splice(0)) sink(e);
  }

  /** Drops the connection, if any, and opens a new one now. */
  reconnect() {
    if (this.#closed) return;
    this.#lastData = Date.now();
    this.#connection.abort();
    this.#endPause();
  }

  close() {
    this.#closed = true;
    clearInterval(this.#watch);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.#onVisible);
    this.#connection.abort();
    this.#endPause();
  }
}

/**
 * Opens a game's stream, waits for its first message and returns the info needed to start the session, plus an
 * opponent that keeps listening to the same stream.
 */
export const openLichessGame = async (
  client: LichessClient,
  gameId: string,
  myId: string
): Promise<{ info: LichessGameInfo; opponent: LichessOpponent }> => {
  const stream = new GameStream((onEvent, signal, onData) => client.streamGame(gameId, onEvent, signal, onData));
  const g = await stream.full;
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
    moves,
    clocked: Boolean(g.clock),
    daysPerTurn: typeof g.daysPerTurn === "number" ? g.daysPerTurn : null
  };
  return { info, opponent: new LichessOpponent(client, info, stream) };
};

export class LichessOpponent implements Opponent {
  readonly name: string;
  readonly allowsAssist = false; // never any engine help against a human (Lichess fair play)
  readonly #client: LichessClient;
  readonly #info: LichessGameInfo;
  readonly #stream: GameStream;
  #known: string[];
  #events: OpponentEvents | null = null;
  #ended = false;
  /** A move is on its way to Lichess. */
  #sending = false;
  #refused: string | null = null;
  #retry: ReturnType<typeof setTimeout> | undefined;

  constructor(client: LichessClient, info: LichessGameInfo, stream: GameStream) {
    this.#client = client;
    this.#info = info;
    this.#stream = stream;
    this.name = info.opponentName;
    this.#known = [...info.moves];
  }

  connect(events: OpponentEvents): void {
    this.#events = events;
    this.#stream.attach((e) => this.#onEvent(e));
  }

  userMoved(uci: string, moves: string[]): void {
    this.#known = [...moves];
    void this.#send(uci);
  }

  async #send(uci: string) {
    this.#sending = true;
    try {
      await this.#client.move(this.#info.gameId, uci);
    } catch (e) {
      const status = e instanceof LichessError ? e.status : 0;
      if (status >= 400 && status < 500 && status !== 429) {
        this.#refused = uci;
        this.#events?.message(`Lichess ha rifiutato la mossa ${uci}: ${(e as Error).message}`);
      } else {
        // The new stream tells whether the move got there: if not, it is sent again (see #onEvent)
        this.#events?.message("Connessione a Lichess interrotta: invio la mossa appena torna");
        clearTimeout(this.#retry);
        this.#retry = setTimeout(() => this.#stream.reconnect(), status === 429 ? 60000 : 3000);
      }
    } finally {
      this.#sending = false;
    }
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
    clearTimeout(this.#retry);
    this.#stream.close();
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
    // After a lost connection: the player's last move never reached Lichess
    const last = this.#known[moves.length];
    if (
      e.type === "gameFull" &&
      !this.#sending &&
      this.#known.length === moves.length + 1 &&
      moves.every((m, i) => m === this.#known[i]) &&
      turnColor(moves.length) === this.#info.userColor &&
      last !== this.#refused &&
      String(state.status ?? "started") === "started"
    ) {
      void this.#send(last);
    }
    if (this.#info.clocked && typeof state.wtime === "number" && typeof state.btime === "number") {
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
      this.#stream.close();
      const winner = state.winner === "white" || state.winner === "black" ? (state.winner as Color) : null;
      const result: GameResult = { winner, reason: STATUS_IT[status] ?? status };
      this.#events?.end(result);
    }
  }

  #startsWhite(): boolean {
    return this.#info.startFen.split(" ")[1] !== "b";
  }
}
