// Service worker: keeps the whole app on the phone, so it works without the PC and without internet.
// The build (vite.config.ts, offlineApp) fills in the four constants and writes it to dist/sw.js.
const VERSION = "__VERSION__";
const FILES = __FILES__;
// The stable version and the beta (in ./beta/) share the browser's caches: each one only touches those with its name
const STORE = "__STORE__";
const ENGINE = `${STORE}-engine-__ENGINE__`;

// The app's own files, replaced as a whole when a new version is published
const APP = `${STORE}-app-${VERSION}`;
// ENGINE: the recogniser's model and runtime (about 33 MB), and those for the hand signs (22 MB, only with the glasses),
// kept across versions. Only what this device uses is stored, the first time it is loaded.
const isEngine = (url) =>
  (url.hostname === "huggingface.co" && url.pathname.endsWith(".tflite")) ||
  (url.hostname === "storage.googleapis.com" && url.pathname.endsWith(".task")) ||
  (url.origin === self.location.origin && /\/vendor\/(litert|mediapipe)\//.test(url.pathname));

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
        const mine = name.startsWith(`${STORE}-app-`) || name.startsWith(`${STORE}-engine-`);
        if (mine && name !== APP && name !== ENGINE) {
          await caches.delete(name);
        }
      }
      await self.clients.claim();
    })()
  );
});

// The beta's pages are also within the stable version's reach, until they have their own service worker
const BETA = new URL("./beta/", self.registration.scope).href;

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
  if (request.method !== "GET" || url.href.startsWith(BETA)) {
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
      // The app is one page; other addresses within reach (the glasses' panel, the hub's pages) are what they are
      const home = request.mode === "navigate" && url.origin + url.pathname === self.registration.scope;
      const saved = await cache.match(home ? "./index.html" : request.url, { ignoreSearch: true });
      return saved ?? fetch(request);
    })()
  );
});
