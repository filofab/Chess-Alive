// Diagnostics for testing on the phone: in dev (`npm run dev`) the app sends what it does, and some camera frames, to
// the dev server on the PC, which writes them under web/.debug/. Lets problems that only happen on the device be
// read (and replayed) on the PC. Off in production builds.

const ENABLED = import.meta.env.DEV && typeof window !== "undefined" && import.meta.env.MODE !== "test";
const FLUSH_MS = 1000;
const MAX_FRAMES = 2400;

let queue: unknown[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let session = "";
let frames = 0;
let started = 0;
let frameBusy = false;

const now = () => Math.round(performance.now() - started);

const flush = () => {
  timer = null;
  if (queue.length === 0) {
    return;
  }
  const body = `${queue.map((e) => JSON.stringify(e)).join("\n")}\n`;
  queue = [];
  void fetch(`/__debug/log?s=${session}`, { method: "POST", body, keepalive: body.length < 60_000 }).catch(() => undefined);
};

/** Starts a diagnostics session (one log file on the PC). */
export const debugStart = (label: string): void => {
  // React's dev mode mounts twice: keep one session per game
  if (!ENABLED || (session.endsWith(`-${label}`) && performance.now() - started < 2000)) {
    return;
  }
  started = performance.now();
  session = `${new Date().toISOString().replace(/[:.]/g, "-")}-${label}`;
  frames = 0;
  debugLog("start", {
    label,
    ua: navigator.userAgent,
    crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    cores: navigator.hardwareConcurrency,
    screen: [screen.width, screen.height, devicePixelRatio]
  });
};

export const debugLog = (event: string, data?: unknown): void => {
  if (!ENABLED || !session) {
    return;
  }
  queue.push({ t: now(), event, data });
  timer ??= setTimeout(flush, FLUSH_MS);
};

/** Sends the current camera frame as a JPEG (named by time, so frames can be replayed in order). */
export const debugFrame = (video: HTMLVideoElement, tag: string): void => {
  if (!ENABLED || !session || frameBusy || frames >= MAX_FRAMES || video.readyState < 2 || !video.videoWidth) {
    return;
  }
  frameBusy = true;
  frames++;
  const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  const t = now();
  canvas.toBlob(
    (blob) => {
      frameBusy = false;
      if (blob) {
        void fetch(`/__debug/frame?s=${session}&t=${t}&tag=${tag}`, { method: "POST", body: blob }).catch(() => undefined);
      }
    },
    "image/jpeg",
    0.7
  );
};

if (ENABLED) {
  addEventListener("error", (e) => debugLog("window-error", { message: e.message, source: e.filename, line: e.lineno }));
  addEventListener("unhandledrejection", (e) => debugLog("unhandled-rejection", { reason: String(e.reason) }));
  document.addEventListener("visibilitychange", () => debugLog("visibility", document.visibilityState));
  addEventListener("pagehide", flush);
}
