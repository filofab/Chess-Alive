// Finds the hands in the glasses' camera, for the gestures (game/gestures.ts). MediaPipe runs here, in the browser: the
// pictures don't leave the computer. Loaded only when the gestures are used.
import type { GestureRecognizer } from "@mediapipe/tasks-vision";
import type { Hand } from "../game/gestures";

/** Google's model (Apache-2.0, 8 MB). Kept on the device after the first time (sw.template.js). */
export const HANDS_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task";

let loading: Promise<GestureRecognizer> | null = null;

/** A look at the hands should take less than this with the graphics card (a few looks later, as the first ones are slow). */
const SLOW_MS = 120;
const WARM_UP_LOOKS = 4;

/** Whether the graphics card does this faster than the processor would: some computers only pretend to have one. */
const isQuick = (recogniser: GestureRecognizer): boolean => {
  const picture = document.createElement("canvas");
  picture.width = 640;
  picture.height = 360;
  picture.getContext("2d")?.fillRect(0, 0, 640, 360);
  let took = 0;
  for (let i = 0; i < WARM_UP_LOOKS; i++) {
    const start = performance.now();
    recogniser.recognizeForVideo(picture, start);
    took = performance.now() - start;
    if (i > 0 && took > SLOW_MS * 4) return false;
  }
  return took < SLOW_MS;
};

const load = (): Promise<GestureRecognizer> => {
  loading ??= (async () => {
    const { GestureRecognizer } = await import("@mediapipe/tasks-vision");
    const base = new URL(`${import.meta.env.BASE_URL}vendor/mediapipe/vision_wasm_internal`, location.href).href;
    const files = { wasmLoaderPath: `${base}.js`, wasmBinaryPath: `${base}.wasm` };
    const make = (delegate: "GPU" | "CPU") =>
      GestureRecognizer.createFromOptions(files, {
        baseOptions: { modelAssetPath: HANDS_MODEL_URL, delegate },
        runningMode: "VIDEO",
        numHands: 2
      });
    const withGraphics = await make("GPU").catch(() => null);
    if (withGraphics && isQuick(withGraphics)) return withGraphics;
    withGraphics?.close();
    return make("CPU");
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
};

const MIN_SCORE = 0.6;
/** Looks per second: enough to follow a hand, and leaves time for the board. */
const IDLE_MS = 120;
const BUSY_MS = 50;

/**
 * Watches the hands in `video`, calling `onHands` at every look. `busy` says whether a hand is being followed (looks more
 * often). Returns a function that stops.
 */
export const watchHands = async (
  video: HTMLVideoElement,
  onHands: (hands: Hand[], aspect: number, now: number) => void,
  busy: () => boolean
): Promise<() => void> => {
  const recogniser = await load();
  let stopped = false;
  let lastTime = -1;
  const look = () => {
    if (stopped) return;
    const started = performance.now();
    if (video.readyState >= 2 && video.videoWidth > 0 && video.currentTime !== lastTime) {
      lastTime = video.currentTime;
      try {
        const seen = recogniser.recognizeForVideo(video, started);
        const hands = seen.landmarks.map((points, i) => ({
          points: points.map(({ x, y }) => ({ x, y })),
          thumbUp: seen.gestures[i]?.[0]?.categoryName === "Thumb_Up" && seen.gestures[i][0].score >= MIN_SCORE
        }));
        onHands(hands, video.videoWidth / video.videoHeight, started);
      } catch (e) {
        console.warn("hands", e);
      }
    }
    // At least as long a rest as the work took, so that slow computers still read the board
    const took = performance.now() - started;
    setTimeout(look, Math.max(took, (busy() ? BUSY_MS : IDLE_MS) - took));
  };
  look();
  return () => {
    stopped = true;
  };
};
