// The relay: clients join a room, the "source" (iPhone) publishes the game state, everyone else in the room gets it.
// Transport-agnostic: give it each accepted WebSocket with `accept`.
import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";
import type { GameSnapshot } from "../../shared/game.ts";
import {
  type ClientRole,
  CLIENT_ROLES,
  DEFAULT_ROOM,
  emptyPeers,
  type HubMessage,
  isValidRoom,
  type PeerCounts,
  PROTOCOL_VERSION,
  parseClientMessage,
  type RelayedStateMessage,
  SOURCE_TIMEOUT_MS,
  type SourceMessage,
  type SourceReply
} from "../../shared/protocol.ts";

interface Client {
  id: number;
  ws: WebSocket;
  role: ClientRole | null;
  room: Room | null;
  name: string;
  address: string;
  alive: boolean;
  helloTimer: NodeJS.Timeout | null;
}

/** A source that posts its messages instead of keeping a WebSocket open. */
interface PostingSource {
  room: Room;
  name: string;
  timer: NodeJS.Timeout;
}

interface Room {
  name: string;
  clients: Set<Client>;
  /** Ids of the posting sources. */
  posting: Set<string>;
  last: RelayedStateMessage | null;
  seq: number;
}

export interface RelayOptions {
  /** How long a new connection may stay without saying hello. */
  helloTimeoutMs?: number;
  /** How often dead connections are looked for (ping/pong). */
  heartbeatMs?: number;
  /** How long a source that posts may stay silent. */
  sourceTimeoutMs?: number;
  log?: (line: string) => void;
}

export interface RelayStatus {
  rooms: { name: string; peers: PeerCounts; seq: number; moves: number | null; phase: string | null; lastAt: number | null }[];
  clients: number;
}

export class Relay {
  readonly #rooms = new Map<string, Room>();
  readonly #clients = new Set<Client>();
  readonly #posting = new Map<string, PostingSource>();
  readonly #sourceTimeoutMs: number;
  readonly #helloTimeoutMs: number;
  readonly #log: (line: string) => void;
  readonly #heartbeat: NodeJS.Timeout;
  #nextId = 1;

  constructor(options: RelayOptions = {}) {
    this.#helloTimeoutMs = options.helloTimeoutMs ?? 10_000;
    this.#sourceTimeoutMs = options.sourceTimeoutMs ?? SOURCE_TIMEOUT_MS;
    this.#log = options.log ?? ((line) => console.log(line));
    this.#heartbeat = setInterval(() => this.#sweep(), options.heartbeatMs ?? 15_000);
    this.#heartbeat.unref();
  }

  /** Takes over a freshly opened WebSocket. A `?role=&room=&name=` query counts as a hello. */
  accept(ws: WebSocket, req: IncomingMessage): void {
    const client: Client = {
      id: this.#nextId++,
      ws,
      role: null,
      room: null,
      name: "",
      address: req.socket.remoteAddress ?? "?",
      alive: true,
      helloTimer: null
    };
    this.#clients.add(client);
    ws.on("pong", () => {
      client.alive = true;
    });
    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        this.#send(client, { type: "error", message: "text messages only" });
        return;
      }
      this.#onMessage(client, data.toString());
    });
    ws.on("close", () => this.#drop(client));
    ws.on("error", () => this.#drop(client));

    const url = new URL(req.url ?? "/", "http://hub");
    const role = url.searchParams.get("role");
    if (role !== null) {
      const room = url.searchParams.get("room") ?? undefined;
      if (!CLIENT_ROLES.includes(role as ClientRole) || (room !== undefined && !isValidRoom(room))) {
        this.#send(client, { type: "error", message: "invalid role or room in the URL" });
        ws.close(4001, "invalid hello");
        return;
      }
      this.#join(client, role as ClientRole, room ?? DEFAULT_ROOM, url.searchParams.get("name") ?? "");
      return;
    }
    client.helloTimer = setTimeout(() => {
      if (client.role === null) {
        this.#send(client, { type: "error", message: "hello expected" });
        ws.close(4000, "hello expected");
      }
    }, this.#helloTimeoutMs);
  }

  /** Takes a message posted by a source. The sender counts as connected until it stays silent for too long. */
  post(id: string, roomName: string, name: string, address: string, msg: SourceMessage): SourceReply {
    const known = this.#posting.get(id);
    if (known && known.room.name !== roomName) {
      this.#forget(id);
    }
    const room = this.#room(roomName);
    const source = this.#posting.get(id);
    if (source) {
      source.timer.refresh();
    } else {
      const timer = setTimeout(() => this.#forget(id), this.#sourceTimeoutMs);
      timer.unref();
      this.#posting.set(id, { room, name: name || "source", timer });
      room.posting.add(id);
      this.#log(`[hub] + ${name || "source"} (source) da ${address} nella stanza "${room.name}" ${this.#describe(room)}`);
      this.#broadcastPeers(room);
    }
    if (msg.type !== "ping") {
      this.#publish(room, msg.type === "state" ? msg.snapshot : null, null);
    }
    return { peers: this.#peers(room), hasState: room.last !== null };
  }

  status(): RelayStatus {
    return {
      clients: this.#clients.size,
      rooms: [...this.#rooms.values()].map((r) => ({
        name: r.name,
        peers: this.#peers(r),
        seq: r.seq,
        moves: r.last?.snapshot.moves.length ?? null,
        phase: r.last?.snapshot.phase ?? null,
        lastAt: r.last?.at ?? null
      }))
    };
  }

  close(): void {
    clearInterval(this.#heartbeat);
    for (const s of this.#posting.values()) {
      clearTimeout(s.timer);
    }
    for (const c of this.#clients) {
      c.ws.close(1001, "hub closing");
    }
  }

  #onMessage(client: Client, raw: string): void {
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.#send(client, { type: "error", message: parsed.error });
      return;
    }
    const msg = parsed.message;
    if (msg.type === "hello") {
      this.#join(client, msg.role, msg.room ?? DEFAULT_ROOM, msg.name ?? "");
      return;
    }
    if (msg.type === "ping") {
      this.#send(client, { type: "pong", t: msg.t, at: Date.now() });
      return;
    }
    const room = client.room;
    if (!room || client.role === null) {
      this.#send(client, { type: "error", message: "send hello first" });
      return;
    }
    if (msg.type === "requestState") {
      this.#send(client, room.last ?? { type: "noState" });
      return;
    }
    // state, idle
    if (client.role !== "source") {
      this.#send(client, { type: "error", message: "only the source can send state" });
      return;
    }
    this.#publish(room, msg.type === "state" ? msg.snapshot : null, client);
  }

  /** Passes the game (null: none any more) to everyone in the room but the sender. */
  #publish(room: Room, snapshot: GameSnapshot | null, sender: Client | null): void {
    if (snapshot) {
      room.seq++;
      room.last = { type: "state", snapshot, seq: room.seq, at: Date.now() };
    } else {
      room.last = null;
    }
    const text = JSON.stringify(room.last ?? ({ type: "noState" } satisfies HubMessage));
    for (const other of room.clients) {
      if (other !== sender && other.ws.readyState === other.ws.OPEN) {
        other.ws.send(text);
      }
    }
  }

  #room(name: string): Room {
    let room = this.#rooms.get(name);
    if (!room) {
      room = { name, clients: new Set(), posting: new Set(), last: null, seq: 0 };
      this.#rooms.set(name, room);
    }
    return room;
  }

  /** A posting source went silent. */
  #forget(id: string): void {
    const source = this.#posting.get(id);
    if (!source) {
      return;
    }
    clearTimeout(source.timer);
    this.#posting.delete(id);
    source.room.posting.delete(id);
    this.#log(`[hub] - ${source.name} (source) dalla stanza "${source.room.name}" ${this.#describe(source.room)}`);
    this.#broadcastPeers(source.room);
  }

  #join(client: Client, role: ClientRole, roomName: string, name: string): void {
    if (client.helloTimer) {
      clearTimeout(client.helloTimer);
      client.helloTimer = null;
    }
    if (client.room) {
      this.#leave(client);
    }
    const room = this.#room(roomName);
    client.role = role;
    client.room = room;
    client.name = name || role;
    room.clients.add(client);
    this.#send(client, {
      type: "welcome",
      room: room.name,
      role,
      version: PROTOCOL_VERSION,
      peers: this.#peers(room),
      at: Date.now()
    });
    if (role !== "source") {
      // A display that joins (or comes back) is up to date at once
      this.#send(client, room.last ?? { type: "noState" });
    }
    this.#log(`[hub] + ${client.name} (${role}) da ${client.address} nella stanza "${room.name}" ${this.#describe(room)}`);
    this.#broadcastPeers(room);
  }

  #leave(client: Client): void {
    const room = client.room;
    if (!room) {
      return;
    }
    room.clients.delete(client);
    client.room = null;
    this.#log(`[hub] - ${client.name} (${client.role}) dalla stanza "${room.name}" ${this.#describe(room)}`);
    this.#broadcastPeers(room);
  }

  #drop(client: Client): void {
    if (!this.#clients.has(client)) {
      return;
    }
    if (client.helloTimer) {
      clearTimeout(client.helloTimer);
    }
    this.#clients.delete(client);
    this.#leave(client);
  }

  #sweep(): void {
    for (const c of this.#clients) {
      if (!c.alive) {
        c.ws.terminate();
        this.#drop(c);
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }

  #peers(room: Room): PeerCounts {
    const peers = emptyPeers();
    peers.source = room.posting.size;
    for (const c of room.clients) {
      if (c.role) {
        peers[c.role]++;
      }
    }
    return peers;
  }

  #broadcastPeers(room: Room): void {
    const text = JSON.stringify({ type: "peers", peers: this.#peers(room) } satisfies HubMessage);
    for (const c of room.clients) {
      if (c.ws.readyState === c.ws.OPEN) {
        c.ws.send(text);
      }
    }
  }

  #describe(room: Room): string {
    const p = this.#peers(room);
    return `(iPhone: ${p.source}, pannelli: ${p.panel}, AR: ${p.ar})`;
  }

  #send(client: Client, msg: HubMessage): void {
    if (client.ws.readyState === client.ws.OPEN) {
      client.ws.send(JSON.stringify(msg));
    }
  }
}
