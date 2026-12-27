// The hub: HTTP and HTTPS servers that serve the web app and accept WebSockets on /ws, all feeding one relay.
import { createServer as createHttp, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { DEFAULT_ROOM, isValidRoom, MAX_MESSAGE_BYTES, parseClientMessage, SOURCE_PATH, WS_PATH } from "../../shared/protocol.ts";
import type { Cert } from "./cert.ts";
import { CONNECT_PATH, connectPage } from "./connect.ts";
import { Relay, type RelayOptions } from "./relay.ts";
import { ISOLATION_HEADERS, staticHandler } from "./static.ts";

export interface HubOptions extends RelayOptions {
  /** Plain HTTP port (WebSocket clients that can't trust a self-signed certificate, e.g. the Unity app). 0 = any. */
  httpPort?: number | null;
  /** HTTPS port (the iPhone: camera and WSS need HTTPS). Needs `cert`. 0 = any. */
  httpsPort?: number | null;
  cert?: Cert | null;
  /** Folder of the built web app. */
  staticDir: string;
  host?: string;
}

export interface Hub {
  relay: Relay;
  httpPort: number | null;
  httpsPort: number | null;
  close: () => Promise<void>;
}

const listen = (server: HttpServer, port: number, host: string) =>
  new Promise<number>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolveListen((server.address() as AddressInfo).port);
    });
  });

const readText = (req: IncomingMessage, limit: number) =>
  new Promise<string>((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

export const startHub = async (options: HubOptions): Promise<Hub> => {
  const host = options.host ?? "0.0.0.0";
  const relay = new Relay(options);
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  wss.on("connection", (ws, req) => relay.accept(ws, req));
  const serveFile = staticHandler(options.staticDir);

  let httpPort: number | null = null;
  let httpsPort: number | null = null;

  /** The iPhone's messages (see SOURCE_PATH in shared/protocol.ts). */
  const onSourcePost = async (req: IncomingMessage, res: ServerResponse) => {
    const answer = (status: number, body: unknown) =>
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(body));
    // Other sites open in a browser of the house can't send JSON here without permission: this keeps them out
    if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
      answer(405, { error: "POST with JSON expected" });
      return;
    }
    const query = new URL(req.url ?? "/", "http://hub").searchParams;
    const id = query.get("id") ?? "";
    const room = query.get("room") ?? DEFAULT_ROOM;
    const parsed = parseClientMessage(await readText(req, MAX_MESSAGE_BYTES));
    if (!isValidRoom(id) || !isValidRoom(room)) {
      answer(400, { error: "invalid id or room" });
    } else if (!parsed.ok) {
      answer(400, { error: parsed.error });
    } else if (parsed.message.type === "hello" || parsed.message.type === "requestState") {
      answer(400, { error: "only state, idle and ping can be posted" });
    } else {
      answer(200, relay.post(id, room, (query.get("name") ?? "").slice(0, 64), req.socket.remoteAddress ?? "?", parsed.message));
    }
  };

  const onRequest = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://hub");
    const path = url.pathname;
    if (path === SOURCE_PATH) {
      onSourcePost(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(413).end();
      });
      return;
    }
    if (path === CONNECT_PATH) {
      res
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
        .end(connectPage(httpsPort, url.searchParams.get("ip")));
      return;
    }
    if (path === "/status") {
      res
        .writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...ISOLATION_HEADERS })
        .end(JSON.stringify(relay.status(), null, 2));
      return;
    }
    if (path === WS_PATH) {
      res.writeHead(426, { "Content-Type": "text/plain; charset=utf-8" }).end("WebSocket expected");
      return;
    }
    serveFile(req, res);
  };

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(req.url ?? "/", "http://hub").pathname;
    if (path !== WS_PATH) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  };

  const servers: HttpServer[] = [];

  if (options.httpPort !== null && options.httpPort !== undefined) {
    const s = createHttp(onRequest);
    s.on("upgrade", onUpgrade);
    httpPort = await listen(s, options.httpPort, host);
    servers.push(s);
  }
  if (options.httpsPort !== null && options.httpsPort !== undefined) {
    if (!options.cert) {
      throw new Error("HTTPS needs a certificate");
    }
    const s = createHttps({ key: options.cert.key, cert: options.cert.cert }, onRequest);
    s.on("upgrade", onUpgrade);
    httpsPort = await listen(s as unknown as HttpServer, options.httpsPort, host);
    servers.push(s as unknown as HttpServer);
  }

  return {
    relay,
    httpPort,
    httpsPort,
    close: async () => {
      relay.close();
      wss.close();
      await Promise.all(
        servers.map(
          (s) =>
            new Promise<void>((done) => {
              s.closeAllConnections?.();
              s.close(() => done());
            })
        )
      );
    }
  };
};
