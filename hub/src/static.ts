// Serves the built web app (web/dist), with the same headers as the Vite dev server.
import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".tflite": "application/octet-stream",
  ".mp4": "video/mp4",
  ".webm": "video/webm"
};

/** Lets LiteRT.js use threads where the browser supports it (as in web/vite.config.ts). */
export const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless"
};

const MISSING_BUILD = `<!doctype html><meta charset="utf-8"><title>Chess Alive hub</title>
<body style="font-family:system-ui;background:#111;color:#eee;padding:2rem">
<h1>Hub attivo</h1>
<p>Il relay WebSocket è su <code>/ws</code>, lo stato su <a style="color:#2ee59d" href="/status">/status</a>.</p>
<p>La web app non è ancora compilata: esegui <code>npm run build</code> nella cartella <code>web</code>,
oppure avvia il hub con <code>npm run start:full</code>.</p></body>`;

/** Returns a request handler for files under `root`. "/panel" gets panel.html; other paths without an extension, index.html. */
export const staticHandler = (root: string) => {
  const base = resolve(root);
  const hasBuild = () => existsSync(join(base, "index.html"));

  return (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (!hasBuild()) {
      res.writeHead(200, { "Content-Type": MIME[".html"], ...ISOLATION_HEADERS }).end(MISSING_BUILD);
      return;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? "/", "http://hub").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let file = resolve(base, `.${normalize(pathname)}`);
    if (file !== base && !file.startsWith(base + sep)) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (extname(pathname)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Not found");
        return;
      }
      const page = `${file}.html`;
      file = file !== base && existsSync(page) ? page : join(base, "index.html");
    }
    const ext = extname(file).toLowerCase();
    const immutable = file.includes(`${sep}assets${sep}`);
    res.writeHead(200, {
      "Content-Type": MIME[ext] ?? "application/octet-stream",
      "Content-Length": statSync(file).size,
      "Cache-Control": ext === ".html" ? "no-cache" : immutable ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      ...ISOLATION_HEADERS
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    createReadStream(file).pipe(res);
  };
};
