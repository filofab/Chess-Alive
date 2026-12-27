// Starts the hub on the PC:  node src/main.ts   (or: npm start)
//
// Environment (optional):
//   HUB_HTTPS_PORT  default 8443   web app + WSS for the iPhone
//   HUB_HTTP_PORT   default 8080   web app + WS (Unity app, Vite dev proxy)
//   HUB_STATIC_DIR  default ../web/dist
//   HUB_CERT_DIR    default ./.cert
// --open shows the page that connects the phones (with their QR codes) in the PC's browser.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEFAULT_ROOM, WS_PATH } from "../../shared/protocol.ts";
import { lanAddresses, loadOrCreateCert } from "./cert.ts";
import { CONNECT_PATH } from "./connect.ts";
import { startHub } from "./server.ts";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const port = (name: string, fallback: number) => {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : Number(v);
};

const cert = await loadOrCreateCert(process.env.HUB_CERT_DIR ?? here("../.cert"));
const hub = await startHub({
  httpPort: port("HUB_HTTP_PORT", 8080),
  httpsPort: port("HUB_HTTPS_PORT", 8443),
  cert,
  staticDir: process.env.HUB_STATIC_DIR ?? here("../../web/dist")
});

const lines = [
  "",
  "  Chess Alive hub attivo",
  "",
  `  Per collegare i telefoni apri sul PC:  http://localhost:${hub.httpPort}${CONNECT_PATH}`,
  "  Per chiudere: Ctrl+C, oppure chiudi questa finestra.",
  "",
  `  iPhone (HTTPS):   https://localhost:${hub.httpsPort}`,
  ...lanAddresses().map((a) => `                    https://${a.address}:${hub.httpsPort}   (${a.name})`),
  `  WebSocket:        wss://<indirizzo>:${hub.httpsPort}${WS_PATH}   ·   ws://<indirizzo>:${hub.httpPort}${WS_PATH}`,
  `  Stato:            http://localhost:${hub.httpPort}/status`,
  `  Stanza predefinita: "${DEFAULT_ROOM}"`,
  "",
  "  Il certificato è self-signed: sul telefono accetta l'avviso la prima volta.",
  ""
];
console.log(lines.join("\n"));

if (process.argv.includes("--open") && process.platform === "win32") {
  spawn("cmd", ["/c", "start", "", `http://localhost:${hub.httpPort}${CONNECT_PATH}`], { detached: true, stdio: "ignore" }).unref();
}

const stop = async () => {
  console.log("\n[hub] chiusura…");
  await hub.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
