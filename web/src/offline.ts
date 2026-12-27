// Using the app without the PC and without internet: the service worker (sw.template.js) keeps its files on the phone,
// and the recogniser is loaded once so that it is kept too. Only in the published build, not in development.
import { DEFAULT_MODEL_URL } from "@chesscam/recorder";
import { STORE } from "./channel";
import { getModel } from "./vision/vision";

/** This version's own service worker. The stable version's one also covers ./beta/ until the beta has its own. */
const workerUrl = () => new URL("./sw.js", location.href).href;

export type OfflineState = "unsupported" | "preparing" | "ready" | "failed";

/** Whether the model and the runtime this phone uses are stored. */
const engineSaved = async (): Promise<boolean> => {
  for (const name of await caches.keys()) {
    if (name.startsWith(`${STORE}-engine-`)) {
      const urls = (await (await caches.open(name)).keys()).map((r) => r.url);
      return urls.includes(DEFAULT_MODEL_URL) && urls.some((u) => u.endsWith(".wasm")) && urls.some((u) => u.endsWith(".js"));
    }
  }
  return false;
};

/** Resolves once the service worker handles this page's requests. */
const controlled = async (): Promise<void> => {
  while (navigator.serviceWorker.controller?.scriptURL !== workerUrl()) {
    await new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
    });
  }
};

export const prepareOffline = async (): Promise<OfflineState> => {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !window.isSecureContext) {
    return "unsupported";
  }
  try {
    await navigator.serviceWorker.register(workerUrl());
    await controlled();
    // Asks the browser not to clear the saved games and files when space runs low
    await navigator.storage?.persist?.().catch(() => false);
    if (!(await engineSaved())) {
      await getModel();
    }
    return (await engineSaved()) ? "ready" : "failed";
  } catch (e) {
    console.warn("offline", e);
    return "failed";
  }
};

/**
 * New versions. One already downloaded when the app opens is applied at once (nothing is being played yet); one that
 * arrives later is offered through `onReady`. Returns a function that stops watching.
 */
export const watchUpdates = (onReady: (apply: () => void) => void): (() => void) => {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) {
    return () => undefined;
  }
  let stopped = false;
  const offer = (registration: ServiceWorkerRegistration, now: boolean) => {
    // Without a controller this is the first installation, not an update
    if (stopped || !registration.waiting || !navigator.serviceWorker.controller) {
      return;
    }
    const apply = () => {
      navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
      registration.waiting?.postMessage("activate");
    };
    if (now) {
      apply();
    } else {
      onReady(apply);
    }
  };
  void navigator.serviceWorker.getRegistration().then((registration) => {
    if (!registration || registration.scope !== new URL("./", location.href).href) {
      return;
    }
    offer(registration, performance.now() < 5000);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        if (worker.state === "installed") {
          offer(registration, false);
        }
      });
    });
    void registration.update().catch(() => undefined);
  });
  return () => {
    stopped = true;
  };
};

/** Opened from the Home Screen icon rather than in a browser tab. */
export const isInstalled = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
