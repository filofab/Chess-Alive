// The panel's connection to the hub: opens it again whenever it drops.
import { type HubMessage, WS_PATH } from "@shared/protocol";
import type { GameSnapshot } from "../game/types";

export interface PanelState {
  /** Connected to the hub. */
  hub: boolean;
  /** The iPhone is connected to the hub. */
  phone: boolean;
  game: GameSnapshot | null;
}

const RETRY_MS = [500, 1000, 2000, 4000];
const PING_MS = 4000;
const SILENCE_MS = 10000;

/** Follows the game, calling `onChange` at every news. Returns a function that stops. */
export const followGame = (onChange: (state: PanelState) => void, url = `${location.origin.replace(/^http/, "ws")}${WS_PATH}?role=panel&name=Pannello`): (() => void) => {
  let state: PanelState = { hub: false, phone: false, game: null };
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
