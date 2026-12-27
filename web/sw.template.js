// Service worker: keeps the whole app on the phone, so it works without the PC and without internet.
// The build (vite.config.ts, offlineApp) fills in the three constants and writes it to dist/sw.js.
const VERSION = "__VERSION__";
const FILES = __FILES__;
const ENGINE = "chess-alive-engine-__ENGINE__";

// The app's own files, replaced as a whole when a new version is published
const APP = `chess-alive-app-${VERSION}`;
// ENGINE: the recogniser's model and runtime (about 33 MB), kept across versions. Only the runtime this phone uses is
// stored, the first time it is loaded.
const isEngine = (url) =>
  (url.hostname === "huggingface.co" && url.pathname.endsWith(".tflite")) ||
  (url.origin === self.location.origin && url.pathname.includes("/vendor/litert/"));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(APP).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
});

// A new version takes over when the app is opened again or when the player asks for it, never in the middle of a game
self.addEventListener("message", (event) => {
  if (event.data === "activate") {
    void self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("chess-alive-") && name !== APP && name !== ENGINE) {
          await caches.delete(name);
        }
      }
      await self.clients.claim();
    })()
  );
});

const fromEngine = async (request) => {
  const cache = await caches.open(ENGINE);
  const saved = await cache.match(request.url);
  if (saved) {
    return saved;
  }
  const response = await fetch(request);
  if (response.status !== 200) {
    return response;
  }
  // Stored before it is handed over, so "loaded" also means "saved"
  await cache.put(request.url, response.clone());
  return response;
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET") {
    return;
  }
  if (isEngine(url)) {
    event.respondWith(fromEngine(request));
    return;
  }
  if (url.origin !== self.location.origin) {
    return; // Lichess and the like
  }
  event.respondWith(
    (async () => {
      const cache = await caches.open(APP);
      const saved = await cache.match(request.mode === "navigate" ? "./index.html" : request.url, { ignoreSearch: true });
      return saved ?? fetch(request);
    })()
  );
});
