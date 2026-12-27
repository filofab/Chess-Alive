// Opens the panel on the glasses, which the computer sees as a second screen.
import { PC_HASH } from "./pcPanel";

// Window Management (Edge and Chrome): not in TypeScript's types yet
interface ScreenDetailed extends Screen {
  availLeft: number;
  availTop: number;
  label: string;
  isInternal: boolean;
}
interface ScreenDetails {
  screens: ScreenDetailed[];
  currentScreen: ScreenDetailed;
}
declare global {
  interface Window {
    getScreenDetails?: () => Promise<ScreenDetails>;
  }
}

/** The glasses' screen: the one with their name, or else any other than the one the app is on. */
export const pickScreen = <S extends { label: string; isInternal: boolean }>(screens: S[], current: S): S | null => {
  const others = screens.filter((s) => s !== current);
  return others.find((s) => /xreal|nreal|one pro/i.test(s.label)) ?? others.find((s) => !s.isInternal) ?? others[0] ?? null;
};

let panel: Window | null = null;

export type Opened = "glasses" | "here" | "blocked";

/** Must follow a click. "here": opened on this screen, as no other was found or the browser may not look for it. */
export const openPanel = async (): Promise<Opened> => {
  const url = new URL(`./panel.html${PC_HASH}`, location.href).href;
  const details = await window.getScreenDetails?.().catch(() => null);
  const target = details ? pickScreen(details.screens, details.currentScreen) : null;
  const place = target
    ? `popup,left=${target.availLeft},top=${target.availTop},width=${target.availWidth},height=${target.availHeight}`
    : "popup,width=1280,height=720";
  panel = window.open(url, "chess-alive-panel", place);
  if (!panel) return "blocked";
  return target ? "glasses" : "here";
};

/** Asks the panel to fill its screen, lending it this click (a window can't do it by itself). */
export const fillScreen = (): void => {
  const options: WindowPostMessageOptions & { delegate?: string } = { targetOrigin: location.origin, delegate: "fullscreen" };
  if (panel && !panel.closed) panel.postMessage("fullscreen", options);
};

/** Whether the panel was opened by this page, so it can be asked to fill the screen. */
export const ownsPanel = (): boolean => panel !== null && !panel.closed;
