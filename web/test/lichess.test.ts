import { afterEach, describe, expect, it, vi } from "vitest";
import { FRIENDS_SCOPE, LichessClient, openLichessGame, PLAY_SCOPE, receivedChallenge, TOKEN_URL } from "../src/opponents/lichess";

describe("token permissions", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (body: unknown) => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body)));
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  it("reads the list Lichess returns for this token", async () => {
    const fetch = answer({ lip_x: { userId: "anna", scopes: "board:play,challenge:read", expires: null } });
    expect(await new LichessClient("lip_x").scopes()).toEqual(["board:play", "challenge:read"]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://lichess.org/api/token/test"); // the token goes in the body, never in the address
    expect(init).toMatchObject({ method: "POST", body: "lip_x" });
  });

  it("tells a token without permissions from an unknown one", async () => {
    answer({ lip_x: { userId: "anna", scopes: "", expires: null } });
    expect(await new LichessClient("lip_x").scopes()).toEqual([]);
    answer({ lip_x: null });
    expect(await new LichessClient("lip_x").scopes()).toBeNull();
  });

  it("opens Lichess's page with only the needed boxes ticked", () => {
    const params = new URL(TOKEN_URL).searchParams;
    expect(params.getAll("scopes[]")).toEqual([PLAY_SCOPE, FRIENDS_SCOPE]);
    expect(params.get("description")).toBe("Chess Alive");
  });
});

type Handler = (path: string, init: RequestInit) => Response | Promise<Response>;
const serve = (handler: Handler) =>
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => Promise.resolve(handler(url.replace("https://lichess.org", ""), init)));
const lines = (...objs: unknown[]) => new Response(objs.map((o) => `${JSON.stringify(o)}\n\n`).join(""));

describe("challenges", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("with a clock, keeps the request open until the friend answers", async () => {
    let body = "";
    serve((_path, init) => {
      body = String(init.body);
      return lines({ challenge: { id: "abc" } }, { done: "accepted" });
    });
    const sent = vi.fn();
    const opts = { username: "anna", limitSec: 900, incrementSec: 10, color: "white" as const };
    expect(await new LichessClient("t").challengeLive(opts, new AbortController().signal, sent)).toBe("accepted");
    expect(sent).toHaveBeenCalledWith("abc");
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({
      rated: "false",
      "clock.limit": "900",
      "clock.increment": "10",
      color: "white",
      keepAliveStream: "true"
    });
  });

  it("by days, sends no clock", async () => {
    let body = "";
    serve((_path, init) => {
      body = String(init.body);
      return lines({ id: "abc" });
    });
    await new LichessClient("t").challengeByDays({ username: "anna", days: 3, color: "random" });
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({ rated: "false", days: "3", color: "random" });
  });
});

describe("a challenge received", () => {
  const event = (over: object = {}, compat?: object) => ({
    type: "challenge",
    challenge: {
      id: "c1",
      challenger: { id: "anna", name: "Anna", rating: 1500 },
      destUser: { id: "me", name: "Me" },
      variant: { key: "standard" },
      rated: false,
      speed: "rapid",
      timeControl: { type: "clock", limit: 900, increment: 10, show: "15+10" },
      color: "white",
      ...over
    },
    ...(compat ? { compat } : {})
  });

  it("is told from the player's side", () => {
    expect(receivedChallenge(event(), "me")).toEqual({
      id: "c1",
      from: "Anna (1500)",
      rated: false,
      color: "black",
      pace: { limitSec: 900, incrementSec: 10 },
      obstacle: null
    });
    const days = event({ color: "random", speed: "correspondence", timeControl: { type: "correspondence", daysPerTurn: 3 } });
    expect(receivedChallenge(days, "me")).toMatchObject({ color: null, pace: { days: 3 } });
    expect(receivedChallenge(event({ timeControl: { type: "unlimited" } }), "me")).toMatchObject({ pace: null });
  });

  it("isn't confused with those the player sends", () => {
    expect(receivedChallenge(event({ challenger: { id: "me", name: "Me" } }), "me")).toBeNull();
  });

  it("says when it can't be played on a real board", () => {
    expect(receivedChallenge(event({ variant: { key: "atomic" } }), "me")?.obstacle).toBe("variant");
    expect(receivedChallenge(event({ speed: "bullet" }), "me")?.obstacle).toBe("speed"); // already waiting: no `compat`
    expect(receivedChallenge(event({}, { board: false }), "me")?.obstacle).toBe("speed");
    expect(receivedChallenge(event({ speed: "blitz" }, { board: true }), "me")?.obstacle).toBeNull();
  });

  it("is accepted or declined by its id", async () => {
    const posts: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      posts.push(`${init.method} ${url} ${init.body ?? ""}`);
      return new Response('{"ok":true}');
    });
    const client = new LichessClient("t");
    await client.acceptChallenge("c1");
    await client.declineChallenge("c2", "tooFast");
    vi.unstubAllGlobals();
    expect(posts).toEqual(["POST https://lichess.org/api/challenge/c1/accept ", "POST https://lichess.org/api/challenge/c2/decline reason=tooFast"]);
  });
});

describe("a game on Lichess", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const full = (moves: string, extra: object = {}) => ({
    type: "gameFull",
    white: { id: "me", name: "Me" },
    black: { id: "anna", name: "Anna", rating: 1500 },
    initialFen: "startpos",
    daysPerTurn: 3,
    state: { type: "gameState", moves, wtime: 259200000, btime: 259200000, status: "started" },
    ...extra
  });
  /** A stream that stays open until the test drops it. */
  const stream = (signal: AbortSignal | null | undefined, ...objs: unknown[]) => {
    let drop = () => undefined as void;
    const body = new ReadableStream({
      start(c) {
        for (const o of objs) c.enqueue(new TextEncoder().encode(`${JSON.stringify(o)}\n`));
        drop = () => c.error(new TypeError("network"));
        signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
      }
    });
    return { response: new Response(body), drop: () => drop() };
  };
  const events = () => ({ move: vi.fn(), clock: vi.fn(), end: vi.fn(), message: vi.fn() });

  it("connects again after a drop, catching up with the opponent's move and sending the one that was lost", async () => {
    vi.useFakeTimers();
    const server = { moves: "e2e4 e7e5", reachable: true };
    const posted: string[] = [];
    let current: { drop: () => void } | null = null;
    serve((path, init) => {
      if (!server.reachable) throw new TypeError("network");
      if (path.startsWith("/api/board/game/stream/")) {
        const s = stream(init.signal, full(server.moves));
        current = s;
        return s.response;
      }
      posted.push(path);
      server.moves += ` ${path.split("/").pop()}`;
      return new Response("{}");
    });
    const { info, opponent } = await openLichessGame(new LichessClient("t"), "g1", "me");
    expect(info).toMatchObject({ userColor: "white", moves: ["e2e4", "e7e5"], clocked: false, daysPerTurn: 3 });
    const e = events();
    opponent.connect(e);

    server.reachable = false;
    current!.drop();
    opponent.userMoved("g1f3", ["e2e4", "e7e5", "g1f3"]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(posted).toEqual([]);
    server.reachable = true;
    await vi.advanceTimersByTimeAsync(15000);
    expect(posted).toEqual(["/api/board/game/g1/move/g1f3"]); // once

    current!.drop();
    server.moves += " b8c6"; // Anna answers while the phone is locked
    await vi.advanceTimersByTimeAsync(15000);
    expect(e.move.mock.calls).toEqual([["b8c6"]]);
    expect(posted).toHaveLength(1);
    expect(e.clock).not.toHaveBeenCalled(); // no clock to show in a game by days
    opponent.dispose();
  });

  it("notices a connection that died in silence", async () => {
    vi.useFakeTimers();
    let opened = 0;
    serve((_path, init) => {
      opened++;
      return stream(init.signal, full("")).response;
    });
    const { opponent } = await openLichessGame(new LichessClient("t"), "g1", "me");
    await vi.advanceTimersByTimeAsync(20000);
    expect(opened).toBe(1);
    await vi.advanceTimersByTimeAsync(15000);
    expect(opened).toBe(2);
    opponent.dispose();
    await vi.advanceTimersByTimeAsync(120000);
    expect(opened).toBe(2);
  });

  it("doesn't insist on a move Lichess refuses", async () => {
    vi.useFakeTimers();
    let posts = 0;
    let current: { drop: () => void } | null = null;
    serve((path, init) => {
      if (path.startsWith("/api/board/game/stream/")) {
        const s = stream(init.signal, full(""));
        current = s;
        return s.response;
      }
      posts++;
      return new Response('{"error":"Not your turn"}', { status: 400 });
    });
    const { opponent } = await openLichessGame(new LichessClient("t"), "g1", "me");
    const e = events();
    opponent.connect(e);
    opponent.userMoved("e2e4", ["e2e4"]);
    await vi.advanceTimersByTimeAsync(100);
    current!.drop();
    await vi.advanceTimersByTimeAsync(20000);
    expect(posts).toBe(1);
    expect(e.message).toHaveBeenCalledWith(expect.stringContaining("Not your turn"));
    opponent.dispose();
  });

  it("reports a game that can't be opened instead of waiting forever", async () => {
    serve(() => new Response('{"error":"Not found"}', { status: 404 }));
    await expect(openLichessGame(new LichessClient("t"), "g1", "me")).rejects.toThrow("Not found");
  });
});
