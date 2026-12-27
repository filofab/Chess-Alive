// Messages between the hub and its clients, as JSON text over a WebSocket on WS_PATH.
//
// - The "source" (the iPhone web app) is the only authority on the game: it sends `state` on every change.
// - "panel" (glasses / PC page) and "ar" (Unity app on the S22) only listen.
// - The hub keeps the last state of each room and sends it at once to anyone who joins, so a display that connects
//   late (or reconnects) is up to date immediately.
//
// A source may also POST its messages to SOURCE_PATH instead of opening a WebSocket: iOS Safari may refuse WebSockets on
// a self-signed certificate even when the page itself was accepted.
//
// See protocol.md for the same contract in words, for the Unity client.
import type { GameSnapshot } from "./game.ts";

export const PROTOCOL_VERSION = 1;
export const WS_PATH = "/ws";
export const SOURCE_PATH = "/source";
/** A source that posts must do so at least this often (a `ping` is enough), or it counts as gone. */
export const SOURCE_TIMEOUT_MS = 10_000;
export const DEFAULT_ROOM = "casa";
/** Largest message the hub accepts. A snapshot is a few KB. */
export const MAX_MESSAGE_BYTES = 256 * 1024;

export type ClientRole = "source" | "panel" | "ar";
export const CLIENT_ROLES: readonly ClientRole[] = ["source", "panel", "ar"];

export type PeerCounts = Record<ClientRole, number>;

// --- client -> hub ---------------------------------------------------------------------------------------------
export interface HelloMessage {
  type: "hello";
  role: ClientRole;
  /** Defaults to DEFAULT_ROOM. Letters, digits, "-" and "_" only, up to 32 characters. */
  room?: string;
  /** Free label shown in the hub log, e.g. "iPhone" or "XREAL S22". */
  name?: string;
  version?: number;
}

export interface StateMessage {
  type: "state";
  snapshot: GameSnapshot;
}

/** From the source: no game is being played any more. */
export interface IdleMessage {
  type: "idle";
}

export interface RequestStateMessage {
  type: "requestState";
}

export interface PingMessage {
  type: "ping";
  t?: number;
}

export type ClientMessage = HelloMessage | StateMessage | IdleMessage | RequestStateMessage | PingMessage;

/** What a source can post. */
export type SourceMessage = StateMessage | IdleMessage | PingMessage;

/** The hub's answer to a post. */
export interface SourceReply {
  peers: PeerCounts;
  /** Whether the hub has a game for this room: if not (it was restarted), the source should send it again. */
  hasState: boolean;
}

// --- hub -> client ---------------------------------------------------------------------------------------------
export interface WelcomeMessage {
  type: "welcome";
  room: string;
  role: ClientRole;
  version: number;
  peers: PeerCounts;
  /** Hub clock (epoch ms), so a client can estimate its offset for the game clocks. */
  at: number;
}

export interface RelayedStateMessage {
  type: "state";
  snapshot: GameSnapshot;
  /** Increases with every state the room receives. */
  seq: number;
  /** Hub clock (epoch ms) when the hub received it. */
  at: number;
}

/** No game in this room (answer to `requestState`, on joining an empty room, or when the game was left). */
export interface NoStateMessage {
  type: "noState";
}

export interface PeersMessage {
  type: "peers";
  peers: PeerCounts;
}

export interface PongMessage {
  type: "pong";
  t?: number;
  at: number;
}

export interface ErrorMessage {
  type: "error";
  message: string;
}

export type HubMessage =
  | WelcomeMessage
  | RelayedStateMessage
  | NoStateMessage
  | PeersMessage
  | PongMessage
  | ErrorMessage;

// --- validation ------------------------------------------------------------------------------------------------
const ROOM_RE = /^[A-Za-z0-9_-]{1,32}$/;

export const isValidRoom = (room: unknown): room is string => typeof room === "string" && ROOM_RE.test(room);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A light structural check of a snapshot: enough to catch a wrong client, not a full schema. */
export const isSnapshot = (v: unknown): v is GameSnapshot =>
  isObject(v) &&
  typeof v.fen === "string" &&
  typeof v.startFen === "string" &&
  typeof v.phase === "string" &&
  typeof v.mode === "string" &&
  Array.isArray(v.moves) &&
  v.moves.every((m) => typeof m === "string") &&
  (v.turn === "white" || v.turn === "black");

/** Parses and checks a message from a client; returns an error text when it isn't valid. */
export const parseClientMessage = (raw: string): { ok: true; message: ClientMessage } | { ok: false; error: string } => {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ok: false, error: "not JSON" };
  }
  if (!isObject(data) || typeof data.type !== "string") {
    return { ok: false, error: "missing type" };
  }
  switch (data.type) {
    case "hello": {
      if (!CLIENT_ROLES.includes(data.role as ClientRole)) {
        return { ok: false, error: `role must be one of ${CLIENT_ROLES.join(", ")}` };
      }
      if (data.room !== undefined && !isValidRoom(data.room)) {
        return { ok: false, error: "invalid room" };
      }
      return {
        ok: true,
        message: {
          type: "hello",
          role: data.role as ClientRole,
          room: data.room as string | undefined,
          name: typeof data.name === "string" ? data.name.slice(0, 64) : undefined,
          version: typeof data.version === "number" ? data.version : undefined
        }
      };
    }
    case "state":
      return isSnapshot(data.snapshot)
        ? { ok: true, message: { type: "state", snapshot: data.snapshot } }
        : { ok: false, error: "invalid snapshot" };
    case "idle":
      return { ok: true, message: { type: "idle" } };
    case "requestState":
      return { ok: true, message: { type: "requestState" } };
    case "ping":
      return { ok: true, message: { type: "ping", t: typeof data.t === "number" ? data.t : undefined } };
    default:
      return { ok: false, error: `unknown type ${String(data.type)}` };
  }
};

export const emptyPeers = (): PeerCounts => ({ source: 0, panel: 0, ar: 0 });
