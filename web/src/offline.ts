// Using the app without the PC and without internet: the service worker (sw.template.js) keeps its files on the phone,
// and the recogniser is loaded once so that it is kept too. Only in the published build, not in development.
import { DEFAULT_MODEL_URL } from "@chesscam/recorder";
import { getModel } from "./vision/vision";

export type OfflineState = "unsupported" | "preparing" | "ready" | "failed";

/** Whether the model and the runtime this phone uses are stored. */
const engineSaved = async (): Promise<boolean> => {
  if (!(await caches.match(DEFAULT_MODEL_URL))) {
    return false;
  }
  for (const name of await caches.keys()) {
    if (name.startsWith("chess-alive-engine-")) {
      const urls = (await (await caches.open(name)).keys()).map((r) => r.url);
      return urls.some((u) => u.endsWith(".wasm")) && urls.some((u) => u.endsWith(".js"));
    }
  }
  return false;
};

/** Resolves once the service worker handles this page's requests. */
const controlled = async (): Promise<void> => {
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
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
    await navigator.serviceWorker.register("./sw.js");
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

/** Opened from the Home Screen icon rather than in a browser tab. */
export const isInstalled = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
