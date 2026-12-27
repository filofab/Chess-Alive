import { createHash } from "node:crypto";
import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Cross-origin isolation lets LiteRT.js use several threads where the browser supports it
// (Chrome/Android). Safari ignores "credentialless" and simply runs single-threaded.
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "credentialless"
};

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const shared = fileURLToPath(new URL("../shared", import.meta.url));
const debugDir = fileURLToPath(new URL("./.debug", import.meta.url));

// In dev, /ws goes to the hub (hub/), so the page and its WebSocket share one origin and one certificate.
const HUB_WS = process.env.HUB_WS ?? "ws://localhost:8080";
const HUB_HTTP = HUB_WS.replace(/^ws/, "http");
const proxy = {
  "/ws": { target: HUB_WS, ws: true, changeOrigin: true },
  "/source": { target: HUB_HTTP, changeOrigin: true },
  "/status": { target: HUB_HTTP, changeOrigin: true }
};

const readBody = (req: IncomingMessage, limit: number) =>
  new Promise<Buffer>((resolve, reject) => {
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
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

// Dev only: receives the phone's diagnostics (src/debug/telemetry.ts) into web/.debug/<session>/
const debugSink = (): Plugin => ({
  name: "chess-alive-debug-sink",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use("/__debug", (req, res) => {
      const url = new URL(req.url ?? "/", "http://dev");
      const session = url.searchParams.get("s") ?? "";
      if (req.method !== "POST" || !/^[\w-]{1,80}$/.test(session)) {
        res.statusCode = 400;
        res.end();
        return;
      }
      const dir = join(debugDir, session);
      readBody(req, 8 * 1024 * 1024)
        .then((body) => {
          if (url.pathname === "/log") {
            mkdirSync(dir, { recursive: true });
            appendFileSync(join(dir, "log.ndjson"), body);
          } else if (url.pathname === "/frame") {
            const t = String(Number(url.searchParams.get("t")) || 0).padStart(8, "0");
            const tag = (url.searchParams.get("tag") ?? "").replace(/\W/g, "").slice(0, 20);
            mkdirSync(join(dir, "frames"), { recursive: true });
            writeFileSync(join(dir, "frames", `${t}-${tag}.jpg`), body);
          }
          res.statusCode = 204;
          res.end();
        })
        .catch(() => {
          res.statusCode = 413;
          res.end();
        });
    });
  }
});

// Which version to build: the stable one, or the beta that lives next to it in ./beta/ (see src/channel.ts)
const CHANNEL = process.env.APP_CHANNEL === "beta" || process.argv.includes("--mode=beta") ? "beta" : "stable";
const STORE = CHANNEL === "beta" ? "chess-alive-beta" : "chess-alive";

/** Shown on the home screen: the number of a release, otherwise when it was built (Italian time) and from which commit. */
const buildName = (command: string): string => {
  if (command !== "build") {
    return "di sviluppo (PC)";
  }
  if (process.env.APP_VERSION) {
    return process.env.APP_VERSION;
  }
  const date = new Date().toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });
  const commit = process.env.GITHUB_SHA?.slice(0, 7);
  return commit ? `${date} · ${commit}` : date;
};

const version = (name: string): string =>
  JSON.parse(readFileSync(new URL(`./node_modules/${name}/package.json`, import.meta.url), "utf8")).version;

// The recogniser's worker reads its runtime script with a synchronous request, which some browsers don't pass through
// the service worker: offline it would fail. Here it is fetched first, asynchronously, and the request is only a fallback.
const offlineRuntime = (): Plugin => ({
  name: "chess-alive-offline-runtime",
  transform(code, id) {
    if (!/@chesscam[\\/]recorder[\\/]dist[\\/]vision[\\/]worker\.js/.test(id)) {
      return;
    }
    const replaceOnce = (from: string, to: string) => {
      if (code.split(from).length !== 2) {
        throw new Error(`@chesscam/recorder's worker has changed: update offlineRuntime ("${from}")`);
      }
      code = code.replace(from, () => to);
    };
    replaceOnce("for (const url of urls) {", "for (const url of urls) {\nif (scope.__runtime?.url === url) { runtimeUrl = url; globalThis.eval(scope.__runtime.text); continue; }");
    replaceOnce(
      "await loadLiteRt(wasmUrl,",
      `const runtimeName = !(await supportsFeature("relaxedSimd")) ? "litert_wasm_compat_internal.js" : threaded ? "litert_wasm_threaded_internal.js" : "Suspending" in WebAssembly ? "litert_wasm_jspi_internal.js" : "litert_wasm_internal.js";
    const runtimeFile = wasmUrl + (wasmUrl.endsWith("/") ? "" : "/") + runtimeName;
    const runtime = await fetch(runtimeFile);
    if (runtime.ok) globalThis.__runtime = { url: runtimeFile, text: (await runtime.text()) + "\\n//# sourceURL=" + runtimeFile };
    await loadLiteRt(wasmUrl,`
    );
    return { code, map: null };
  }
});

// The beta has its own name and icon, so the two can sit side by side on the phone
const betaLook = (outDir: string) => {
  cpSync(new URL("./beta/", import.meta.url), outDir, { recursive: true });
  const file = join(outDir, "manifest.webmanifest");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...manifest, name: "Chess Alive beta", short_name: "Chess beta" }, null, 2));
};

// Writes dist/sw.js: the service worker with the list of the app's files (see sw.template.js)
const offlineApp = (): Plugin => {
  let outDir = "";
  return {
    name: "chess-alive-offline-app",
    apply: "build",
    configResolved(config) {
      outDir = fileURLToPath(new URL(`${config.build.outDir}/`, import.meta.url));
    },
    transformIndexHtml: (html) => (CHANNEL === "beta" ? html.replace("<title>Chess Alive</title>", "<title>Chess beta</title>") : html),
    closeBundle() {
      if (CHANNEL === "beta") {
        betaLook(outDir);
      } else {
        rmSync(join(outDir, "vendor/mediapipe"), { recursive: true, force: true }); // hand signs: only with the glasses
      }
      const files = readdirSync(outDir, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath, f.name).slice(outDir.length).replaceAll("\\", "/"))
        // The recogniser's runtimes are saved when used; the licence texts and maps aren't needed offline
        .filter((f) => !/^(sw\.js|vendor\/(litert|mediapipe)\/.*|.*\.map|.*\.txt|_headers)$/.test(f))
        .sort();
      const hash = createHash("sha256");
      for (const f of files) {
        hash.update(f).update(readFileSync(join(outDir, f)));
      }
      const template = readFileSync(new URL("./sw.template.js", import.meta.url), "utf8");
      hash.update(template);
      const filled = template
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__STORE__", STORE)
        .replace("__FILES__", JSON.stringify(files.map((f) => `./${f}`)))
        .replace("__ENGINE__", `${version("@chesscam/recorder")}-${version("@litertjs/core")}`);
      writeFileSync(join(outDir, "sw.js"), filled);
    }
  };
};

// `--mode http` serves plain HTTP (fine on localhost); otherwise HTTPS with a self-signed certificate, which phones on
// the LAN need for camera access.
export default defineConfig(({ mode, command }) => ({
  define: { __BUILD__: JSON.stringify(buildName(command)), __CHANNEL__: JSON.stringify(CHANNEL) },
  // Relative addresses, so the built app works in any folder of any site
  base: command === "build" ? "./" : "/",
  plugins: [react(), ...(mode === "http" ? [] : [basicSsl()]), debugSink(), offlineRuntime(), offlineApp()],
  // The panel for the glasses is a page of its own; the stable version doesn't have it yet
  build: { rolldownOptions: { input: CHANNEL === "beta" ? ["index.html", "panel.html"] : ["index.html"] } },
  worker: { format: "es", plugins: () => [offlineRuntime()] },
  resolve: { alias: { "@shared": shared } },
  optimizeDeps: { exclude: ["@chesscam/recorder"] },
  server: { host: true, headers: isolation, proxy, fs: { allow: [repoRoot] } },
  preview: { host: true, headers: isolation, proxy }
}));
