// Where the panel gets the game from: the hub on the PC (opening the connection again whenever it drops), or the app in
// another window of the same computer.
import { type HubMessage, WS_PATH } from "@shared/protocol";
import type { GameSnapshot } from "../game/types";
import { HERE_MS, LINK, type PanelSetup, SILENCE_MS as PC_SILENCE_MS, type ToApp, type ToPanel } from "../io/pcPanel";

export interface PanelState {
  /** Connected to the hub. */
  hub: boolean;
  /** The iPhone is connected to the hub (or the app is open on this computer). */
  phone: boolean;
  game: GameSnapshot | null;
  /** What to do before the game starts (only from the app on this computer). */
  setup: PanelSetup | null;
  /** Whether the camera sees the board (known only from the app on this computer). */
  boardSeen: boolean;
}

export const NOTHING_YET: PanelState = { hub: false, phone: false, game: null, setup: null, boardSeen: true };

/** What a hand in front of the glasses is doing to the panel. */
export type PanelCommand = Extract<ToPanel, { type: "held" | "move" | "zoom" | "sign" }>;

const RETRY_MS = [500, 1000, 2000, 4000];
const PING_MS = 4000;
const SILENCE_MS = 10000;

/** Follows the game, calling `onChange` at every news. Returns a function that stops. */
export const followGame = (onChange: (state: PanelState) => void, url = `${location.origin.replace(/^http/, "ws")}${WS_PATH}?role=panel&name=Pannello`): (() => void) => {
  let state = NOTHING_YET;
  let ws: WebSocket | null = null;
  let stopped = false;
  let tries = 0;
  let lastNews = 0;
  /** Hub's clock minus this device's. */
  let offset = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const set = (patch: Partial<PanelState>) => {
    state = { ...state, ...patch };
    onChange(state);
  };

  const onMessage = (m: HubMessage) => {
    if (m.type === "welcome") {
      offset = m.at - Date.now();
      set({ hub: true, phone: m.peers.source > 0 });
    } else if (m.type === "peers") {
      set({ phone: m.peers.source > 0 });
    } else if (m.type === "noState") {
      set({ game: null });
    } else if (m.type === "state") {
      // The clocks were read when the hub received them: bring that moment to this device's time
      const { clocks } = m.snapshot;
      set({ game: clocks ? { ...m.snapshot, clocks: { ...clocks, at: m.at - offset } } : m.snapshot });
    }
  };

  const connect = () => {
    clearTimeout(retry);
    if (stopped) return;
    const socket = new WebSocket(url);
    ws = socket;
    lastNews = Date.now();
    socket.onmessage = (e) => {
      lastNews = Date.now();
      tries = 0;
      onMessage(JSON.parse(String(e.data)) as HubMessage);
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null;
      set({ hub: false, phone: false });
      retry = setTimeout(connect, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    };
  };
  const drop = () => {
    const socket = ws;
    ws = null;
    socket?.close();
  };
  const watch = setInterval(() => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping" }));
    if (ws && Date.now() - lastNews > SILENCE_MS) {
      drop();
      set({ hub: false, phone: false });
      connect();
    }
  }, PING_MS);
  connect();
  return () => {
    stopped = true;
    clearInterval(watch);
    clearTimeout(retry);
    drop();
  };
};

/** The same, for the app in another window of this computer. */
export const followPc = (onChange: (state: PanelState) => void, onCommand: (c: PanelCommand) => void): (() => void) => {
  const link = new BroadcastChannel(LINK);
  const send = (type: ToApp["type"]) => link.postMessage({ to: "app", type } satisfies ToApp);
  let state: PanelState = { ...NOTHING_YET, hub: true };
  let lastNews = Date.now();
  const set = (patch: Partial<PanelState>) => {
    state = { ...state, ...patch };
    onChange(state);
  };
  link.onmessage = (e: MessageEvent<ToApp | ToPanel>) => {
    const m = e.data;
    if (m.to !== "panel") return;
    lastNews = Date.now();
    if (m.type === "bye") set({ phone: false });
    else if (m.type === "state") set({ phone: true, game: m.snapshot, setup: null });
    else if (m.type === "setup") set({ phone: true, game: null, setup: m.setup });
    else if (m.type === "idle") set({ phone: true, game: null, setup: null });
    else if (m.type === "board") set({ boardSeen: m.seen });
    else if (m.type === "here") {
      if (!state.phone) set({ phone: true });
    } else onCommand(m);
  };
  const watch = setInterval(() => {
    send("here");
    if (state.phone && Date.now() - lastNews > PC_SILENCE_MS) set({ phone: false });
  }, HERE_MS);
  const leave = () => send("bye");
  window.addEventListener("pagehide", leave);
  set({});
  send("hello");
  return () => {
    window.removeEventListener("pagehide", leave);
    clearInterval(watch);
    leave();
    link.close();
  };
};
