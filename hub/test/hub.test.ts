import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { WebSocket } from "ws";
import type { GameSnapshot } from "../../shared/game.ts";
import type { HubMessage, SourceReply } from "../../shared/protocol.ts";
import { loadOrCreateCert } from "../src/cert.ts";
import { phoneAddresses } from "../src/connect.ts";
import { type Hub, startHub } from "../src/server.ts";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const snapshot = (moves: string[]): GameSnapshot => ({
  mode: "computer",
  phase: "waitingUser",
  userColor: "white",
  opponentName: "Stockfish livello 2",
  startFen: START,
  moves,
  sans: [],
  fen: START,
  turn: moves.length % 2 === 0 ? "white" : "black",
  lastMove: null,
  pending: null,
  mismatch: [],
  checkSquare: null,
  clocks: null,
  result: null,
  evalCp: null,
  message: null,
  doubt: null,
  correcting: null
});

/** A test client that records every message and can wait for the next one of a type. */
class TestClient {
  readonly ws: WebSocket;
  readonly received: HubMessage[] = [];
  #waiters: { type: string; resolve: (m: HubMessage) => void }[] = [];
  #seen = new Map<string, number>();

  constructor(url: string) {
    this.ws = new WebSocket(url, { rejectUnauthorized: false });
    this.ws.on("message", (data) => {
      const msg = JSON.parse(data.toString()) as HubMessage;
      this.received.push(msg);
      const i = this.#waiters.findIndex((w) => w.type === msg.type);
      if (i >= 0) {
        this.#seen.set(msg.type, (this.#seen.get(msg.type) ?? 0) + 1);
        this.#waiters.splice(i, 1)[0].resolve(msg);
      }
    });
  }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** The next message of `type` not yet claimed by an earlier `next` (including ones already received). */
  next<T extends HubMessage["type"]>(type: T, timeoutMs = 2000): Promise<Extract<HubMessage, { type: T }>> {
    const claimed = this.#seen.get(type) ?? 0;
    const already = this.received.filter((m) => m.type === type);
    if (already.length > claimed) {
      this.#seen.set(type, claimed + 1);
      return Promise.resolve(already[claimed] as Extract<HubMessage, { type: T }>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${type}" within ${timeoutMs} ms`)), timeoutMs);
      this.#waiters.push({
        type,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as Extract<HubMessage, { type: T }>);
        }
      });
    });
  }

  closed(): Promise<number> {
    return new Promise((resolve) => this.ws.once("close", (code) => resolve(code)));
  }

  close(): void {
    this.ws.close();
  }
}

const quiet = () => undefined;
let hub: Hub;
let staticDir: string;
let ws: string;
let wss: string;

const join_ = async (role: string, room?: string, url = ws) => {
  const c = new TestClient(url);
  await c.open();
  c.send({ type: "hello", role, room, name: `test-${role}` });
  await c.next("welcome");
  return c;
};

before(async () => {
  staticDir = mkdtempSync(join(tmpdir(), "chess-alive-static-"));
  writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>Chess Alive</title>");
  writeFileSync(join(staticDir, "panel.html"), "<!doctype html><title>Pannello</title>");
  const cert = await loadOrCreateCert(mkdtempSync(join(tmpdir(), "chess-alive-cert-")));
  hub = await startHub({ httpPort: 0, httpsPort: 0, cert, staticDir, host: "127.0.0.1", helloTimeoutMs: 300, sourceTimeoutMs: 250, log: quiet });
  ws = `ws://127.0.0.1:${hub.httpPort}/ws`;
  wss = `wss://127.0.0.1:${hub.httpsPort}/ws`;
});

after(async () => {
  await hub.close();
});

describe("relay", () => {
  it("welcomes a display and says there is no game yet", async () => {
    const panel = await join_("panel", "empty-room");
    const welcome = panel.received.find((m) => m.type === "welcome");
    assert.deepEqual(welcome && { room: welcome.room, role: welcome.role, version: welcome.version }, {
      room: "empty-room",
      role: "panel",
      version: 1
    });
    await panel.next("noState");
    panel.close();
  });

  it("sends the source's state to every display in the room, but not back to the source", async () => {
    const source = await join_("source", "r1");
    const panel = await join_("panel", "r1");
    const ar = await join_("ar", "r1");
    source.send({ type: "state", snapshot: snapshot(["e2e4"]) });
    const [p, a] = await Promise.all([panel.next("state"), ar.next("state")]);
    assert.deepEqual(p.snapshot.moves, ["e2e4"]);
    assert.equal(p.seq, 1);
    assert.deepEqual(a, p);
    source.send({ type: "state", snapshot: snapshot(["e2e4", "e7e5"]) });
    assert.equal((await panel.next("state")).seq, 2);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(source.received.filter((m) => m.type === "state").length, 0);
    for (const c of [source, panel, ar]) c.close();
  });

  it("gives a late (or reconnecting) display the last state at once", async () => {
    const source = await join_("source", "r2");
    source.send({ type: "state", snapshot: snapshot(["d2d4", "g8f6", "c2c4"]) });
    await new Promise((r) => setTimeout(r, 50));
    const late = await join_("panel", "r2");
    const s = await late.next("state");
    assert.deepEqual(s.snapshot.moves, ["d2d4", "g8f6", "c2c4"]);
    late.send({ type: "requestState" });
    assert.equal((await late.next("state")).seq, s.seq);
    source.close();
    late.close();
  });

  it("keeps rooms apart", async () => {
    const sourceA = await join_("source", "roomA");
    const panelB = await join_("panel", "roomB");
    sourceA.send({ type: "state", snapshot: snapshot(["e2e4"]) });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(panelB.received.filter((m) => m.type === "state").length, 0);
    sourceA.close();
    panelB.close();
  });

  it("refuses state from a display, and anything before hello", async () => {
    const c = new TestClient(ws);
    await c.open();
    c.send({ type: "requestState" });
    assert.equal((await c.next("error")).message, "send hello first");
    c.send({ type: "hello", role: "panel", room: "r3" });
    await c.next("welcome");
    c.send({ type: "state", snapshot: snapshot([]) });
    assert.equal((await c.next("error")).message, "only the source can send state");
    c.close();
  });

  it("rejects malformed messages without dropping the connection", async () => {
    const c = await join_("source", "r4");
    c.ws.send("not json");
    assert.equal((await c.next("error")).message, "not JSON");
    c.send({ type: "state", snapshot: { fen: 3 } });
    assert.equal((await c.next("error")).message, "invalid snapshot");
    c.send({ type: "hello", role: "king" });
    assert.match((await c.next("error")).message, /role must be/);
    c.send({ type: "ping", t: 7 });
    assert.equal((await c.next("pong")).t, 7);
    c.close();
  });

  it("accepts the hello in the URL", async () => {
    const c = new TestClient(`${ws}?role=ar&room=r5&name=S22`);
    await c.open();
    assert.equal((await c.next("welcome")).role, "ar");
    await c.next("noState");
    c.close();
  });

  it("tells displays when the source leaves", async () => {
    const source = await join_("source", "r6");
    const panel = await join_("panel", "r6");
    // peers after the panel joined
    let peers = await panel.next("peers");
    assert.equal(peers.peers.source, 1);
    source.close();
    peers = await panel.next("peers");
    assert.deepEqual(peers.peers, { source: 0, panel: 1, ar: 0 });
    panel.close();
  });

  it("closes connections that never say hello", async () => {
    const c = new TestClient(ws);
    await c.open();
    assert.equal(await c.closed(), 4000);
  });
});

describe("a source that posts (iPhone)", () => {
  const post = async (body: unknown, room: string, type = "application/json") => {
    const res = await fetch(`http://127.0.0.1:${hub.httpPort}/source?id=phone1&room=${room}&name=iPhone`, {
      method: "POST",
      headers: { "Content-Type": type },
      body: JSON.stringify(body)
    });
    return { status: res.status, body: (await res.json()) as SourceReply };
  };

  it("reaches the displays like any other, and learns who is watching", async () => {
    const panel = await join_("panel", "p1");
    await panel.next("noState");
    await panel.next("peers");
    const first = await post({ type: "ping" }, "p1");
    assert.deepEqual(first.body, { peers: { source: 1, panel: 1, ar: 0 }, hasState: false });
    assert.equal((await panel.next("peers")).peers.source, 1);
    assert.equal((await post({ type: "state", snapshot: snapshot(["e2e4"]) }, "p1")).body.hasState, true);
    assert.deepEqual((await panel.next("state")).snapshot.moves, ["e2e4"]);
    assert.equal((await post({ type: "idle" }, "p1")).body.hasState, false); // left the game
    await panel.next("noState");
    panel.close();
  });

  it("counts as gone after a silence, and back at the next message", async () => {
    const panel = await join_("panel", "p2");
    await panel.next("peers");
    await post({ type: "state", snapshot: snapshot(["e2e4"]) }, "p2");
    assert.equal((await panel.next("peers")).peers.source, 1);
    await new Promise((r) => setTimeout(r, 150));
    await post({ type: "ping" }, "p2"); // still here
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(hub.relay.status().rooms.find((r) => r.name === "p2")?.peers.source, 1);
    assert.equal((await panel.next("peers")).peers.source, 0);
    assert.equal((await post({ type: "ping" }, "p2")).body.hasState, true); // the game is still known
    assert.equal((await panel.next("peers")).peers.source, 1);
    panel.close();
  });

  it("refuses what isn't its own JSON", async () => {
    assert.equal((await post({ type: "ping" }, "p3", "text/plain")).status, 405); // what another site could send
    assert.equal((await post({ type: "hello", role: "panel" }, "p3")).status, 400);
    assert.equal((await post({ type: "state", snapshot: {} }, "p3")).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${hub.httpPort}/source`)).status, 405);
  });
});

describe("connecting the phones", () => {
  it("prefers the address a phone can reach", () => {
    const nets = [
      { name: "vEthernet (WSL)", address: "172.20.0.1" },
      { name: "Ethernet 2", address: "169.254.3.4" },
      { name: "Ethernet", address: "10.0.0.5" },
      { name: "Wi-Fi", address: "10.0.0.6" }
    ];
    assert.deepEqual(phoneAddresses(nets), ["10.0.0.6", "10.0.0.5", "172.20.0.1", "169.254.3.4"]);
    assert.deepEqual(phoneAddresses([]), []);
  });

  it("shows a page with the QR codes", async () => {
    const res = await fetch(`http://127.0.0.1:${hub.httpPort}/collega`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Chess Alive negli occhiali/);
  });
});

describe("HTTPS", () => {
  const get = (path: string) =>
    new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = request(
        { host: "127.0.0.1", port: hub.httpsPort!, path, rejectUnauthorized: false },
        (res) => {
          let body = "";
          res.on("data", (d) => (body += d));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        }
      );
      req.on("error", reject);
      req.end();
    });

  it("relays over WSS too", async () => {
    const source = await join_("source", "secure", wss);
    const panel = await join_("panel", "secure", ws); // a display on plain WS, same room
    source.send({ type: "state", snapshot: snapshot(["c2c4"]) });
    assert.deepEqual((await panel.next("state")).snapshot.moves, ["c2c4"]);
    source.close();
    panel.close();
  });

  it("serves the web app with the cross-origin isolation headers", async () => {
    const res = await get("/");
    assert.equal(res.status, 200);
    assert.match(res.body, /Chess Alive/);
    assert.equal(res.headers["cross-origin-opener-policy"], "same-origin");
    assert.equal(res.headers["cross-origin-embedder-policy"], "credentialless");
  });

  it("falls back to index.html for app routes, 404 for missing files, and blocks path tricks", async () => {
    assert.match((await get("/panel")).body, /Pannello/);
    assert.match((await get("/anything")).body, /Chess Alive/);
    assert.equal((await get("/missing.js")).status, 404);
    const evil = await get("/..%2f..%2fpackage.json");
    // Normalised inside the web folder: refused or not found, never the file outside it
    assert.ok([403, 404].includes(evil.status), `got ${evil.status}`);
    assert.doesNotMatch(evil.body, /chess-alive-hub/);
  });

  it("reports rooms on /status", async () => {
    const source = await join_("source", "status-room");
    source.send({ type: "state", snapshot: snapshot(["e2e4", "c7c5"]) });
    await new Promise((r) => setTimeout(r, 50));
    const status = JSON.parse((await get("/status")).body);
    const room = status.rooms.find((r: { name: string }) => r.name === "status-room");
    assert.equal(room.moves, 2);
    assert.equal(room.peers.source, 1);
    source.close();
  });
});
