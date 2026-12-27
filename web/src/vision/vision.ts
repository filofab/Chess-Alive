// Camera + ChessCam recogniser: finds the board, reads the player's moves, and tracks the board corners for AR.
import {
  type Color,
  createRecorder,
  type Detection,
  type Game,
  loadModel,
  type Model,
  type Recorder,
  type RecorderError,
  type Roi
} from "@chesscam/recorder";
import {
  type BoardCorners,
  blendCorners,
  cornerDistance,
  cornersFromFit,
  type Point
} from "../ar/homography";
import { debugFrame, debugLog } from "../debug/telemetry";
import { type BoardRead, readBoard } from "./boardRead";

const LITERT_URL = `${import.meta.env.BASE_URL}vendor/litert/`;

let modelPromise: Promise<Model> | null = null;

/** Loads the recognition model once (about 22 MB the first time, then cached by the browser). */
export const getModel = (): Promise<Model> => {
  modelPromise ??= loadModel({ wasmUrl: new URL(LITERT_URL, location.href).href }).catch((e) => {
    modelPromise = null;
    throw e;
  });
  return modelPromise;
};

// Same thresholds as the recogniser's own (MIN_INLIERS, MAX_SIGMA)
const goodFit = (b: Detection["board"]): b is NonNullable<Detection["board"]> =>
  b !== null && b.inliers >= 40 && b.sigma <= 0.6;

/** What the recogniser is doing, for the status line and diagnostics. */
export interface VisionStats {
  /** "preview" before the game, "recording" during it. */
  mode: "idle" | "preview" | "recording";
  /** performance.now() when this mode started. */
  modeSince: number;
  /** Frames read so far in this mode. */
  detections: number;
  /** performance.now() of the last frame read, or null. */
  lastDetectAt: number | null;
  /** Whether the last frame showed the board well (enough squares found, low error). */
  lastGoodFit: boolean;
  /** The recorder's crop around the board is set (it reads moves only then). */
  roiLocked: boolean;
  fps: number | null;
  /** The moves as the recorder last reported them. */
  recorderMoves: string;
  lastError: string | null;
}

const summarise = (det: Detection) => {
  const read = readBoard(det.update);
  const rows: string[] = [];
  for (let r = 7; r >= 0; r--) {
    rows.push(read.slice(r * 8, r * 8 + 8).map((x) => (x === null ? "." : x === undefined ? "?" : x)).join(""));
  }
  return {
    fit: det.board ? { inliers: det.board.inliers, sigma: Number(det.board.sigma.toFixed(3)) } : null,
    direction: det.direction?.map((v) => Number(v.toFixed(2))) ?? null,
    board: rows.join("/"),
    unsure: read.filter((x) => x === undefined).length
  };
};

export interface VisionHandlers {
  onGame?: (game: Game) => void;
  onCorners?: (corners: BoardCorners | null) => void;
  onBoardRead?: (read: BoardRead) => void;
  onFps?: (fps: number | null) => void;
  onRoi?: (roi: Roi | null) => void;
  onError?: (error: RecorderError | Error) => void;
}

/**
 * Smooths the board corners: small jitter is averaged away, a real jump (the phone was moved) is followed at once.
 * Keeps the labels stable: if a new fit names the corners differently (rotated), the earlier names win.
 */
export class CornerTracker {
  #corners: BoardCorners | null = null;

  get corners(): BoardCorners | null {
    return this.#corners;
  }

  reset(): void {
    this.#corners = null;
  }

  /** `weight`: how much of the new place to take at once (the rest is smoothing). */
  update(fit: [Point, Point, Point, Point], weight = 0.35): BoardCorners {
    let next = cornersFromFit(fit);
    if (this.#corners) {
      next = this.#keepLabels(this.#corners, next);
      const d = cornerDistance(this.#corners, next);
      const size = cornerDistance(this.#corners, { a1: this.#corners.h8, h1: this.#corners.a8, h8: this.#corners.a1, a8: this.#corners.h1 });
      next = d > size * 0.06 ? next : blendCorners(this.#corners, next, weight);
    }
    this.#corners = next;
    return next;
  }

  #keepLabels(prev: BoardCorners, next: BoardCorners): BoardCorners {
    const names = ["a1", "h1", "h8", "a8"] as const;
    const pts = names.map((n) => next[n]);
    let bestShift = 0;
    let best = Number.POSITIVE_INFINITY;
    for (let s = 0; s < 4; s++) {
      const d = names.reduce((sum, n, i) => {
        const p = pts[(i + s) % 4];
        return sum + Math.hypot(p[0] - prev[n][0], p[1] - prev[n][1]);
      }, 0);
      if (d < best) {
        best = d;
        bestShift = s;
      }
    }
    if (bestShift === 0) {
      return next;
    }
    const out = {} as BoardCorners;
    names.forEach((n, i) => {
      out[n] = pts[(i + bestShift) % 4];
    });
    return out;
  }
}

/**
 * Owns the recogniser for one game. Before the game starts it previews (finds the board, reads the pieces) so the
 * player can check the setup; then it records in play mode.
 */
export class Vision {
  readonly video: HTMLVideoElement;
  readonly #handlers: VisionHandlers;
  readonly #corners = new CornerTracker();
  #model: Model | null = null;
  #recorder: Recorder | null = null;
  #previewing = false;
  #previewBusy = false;
  #lastSummaryAt = 0;
  /** The camera is on the player's head: the board moves in the picture all the time, so it is followed closely. */
  moving = false;
  #frameTimer: ReturnType<typeof setInterval> | null = null;
  readonly stats: VisionStats = {
    mode: "idle",
    modeSince: 0,
    detections: 0,
    lastDetectAt: null,
    lastGoodFit: false,
    roiLocked: false,
    fps: null,
    recorderMoves: "",
    lastError: null
  };

  constructor(video: HTMLVideoElement, handlers: VisionHandlers) {
    this.video = video;
    this.#handlers = handlers;
  }

  get recorder(): Recorder | null {
    return this.#recorder;
  }

  async load(): Promise<void> {
    this.#model = await getModel();
  }

  /** Reads the whole frame a couple of times a second to find the board, until `startRecording`. */
  startPreview(): void {
    if (this.#previewing || !this.#model) {
      return;
    }
    this.#previewing = true;
    this.#setMode("preview", 1000);
    const tick = async () => {
      if (!this.#previewing) {
        return;
      }
      if (!this.#previewBusy && this.video.readyState >= 2 && this.video.videoWidth > 0) {
        this.#previewBusy = true;
        try {
          const roi = this.#corners.corners ? padRoi(this.#corners.corners, this.video) : null;
          const det = await this.#model!.detect(this.video, roi);
          if (this.#previewing) {
            this.#onDetection(det);
          }
        } catch (e) {
          this.stats.lastError = String(e);
          debugLog("preview-error", String(e));
          this.#handlers.onError?.(e as Error);
        } finally {
          this.#previewBusy = false;
        }
      }
      setTimeout(tick, this.moving ? 100 : 400);
    };
    void tick();
  }

  stopPreview(): void {
    this.#previewing = false;
  }

  /**
   * Starts recording the game. `color`: the side the player plays against an opponent (play mode), or null to record
   * both sides.
   */
  async startRecording(opts: { start: string; color: Color | null; moves?: string }): Promise<Recorder> {
    this.stopPreview();
    while (this.#previewBusy) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (!this.#model) {
      await this.load();
    }
    const play = opts.color !== null;
    this.#setMode("recording", 1000);
    debugLog("recorder-create", {
      start: opts.start,
      color: opts.color,
      moves: opts.moves ?? "",
      play,
      video: [this.video.videoWidth, this.video.videoHeight, this.video.readyState, this.video.paused]
    });
    const recorder = createRecorder({
      model: this.#model!,
      video: this.video,
      start: opts.start,
      play,
      color: opts.color,
      onUpdate: (g) => {
        this.stats.recorderMoves = g.moves;
        debugLog("recorder-update", { moves: g.moves, lastMove: g.lastMove, fromOpponent: g.fromOpponent });
        this.#handlers.onGame?.(g);
      },
      onDetect: (d) => this.#onDetection(d),
      onFps: (f) => {
        this.stats.fps = f;
        debugLog("recorder-fps", f);
        this.#handlers.onFps?.(f);
      },
      onRoi: (r) => {
        this.stats.roiLocked = r !== null;
        debugLog("recorder-roi", r);
        this.#handlers.onRoi?.(r);
      },
      onOrientation: (o) => debugLog("recorder-orientation", o),
      onError: (e) => {
        this.stats.lastError = `${e.name}: ${e.message}`;
        debugLog("recorder-error", { name: e.name, message: e.message, code: "code" in e ? e.code : undefined });
        this.#handlers.onError?.(e);
      }
    });
    if (opts.moves) {
      recorder.setGame({ moves: opts.moves });
    }
    recorder.start();
    debugLog("recorder-start", { running: recorder.running });
    this.#recorder = recorder;
    return recorder;
  }

  /** Another camera now feeds the video: where the board was in the picture no longer counts. */
  cameraChanged(): void {
    this.#corners.reset();
  }

  destroy(): void {
    this.stopPreview();
    this.#setMode("idle", 0);
    this.#recorder?.destroy();
    this.#recorder = null;
  }

  /** Switches mode, resets the counters, and sends camera frames to the diagnostics every `frameMs`. */
  #setMode(mode: VisionStats["mode"], frameMs: number): void {
    this.stats.mode = mode;
    this.stats.modeSince = performance.now();
    this.stats.detections = 0;
    this.stats.lastDetectAt = null;
    if (this.#frameTimer) {
      clearInterval(this.#frameTimer);
      this.#frameTimer = null;
    }
    debugLog("vision-mode", mode);
    if (frameMs > 0 && import.meta.env.DEV) {
      this.#frameTimer = setInterval(() => debugFrame(this.video, mode), frameMs);
    }
  }

  #onDetection(det: Detection): void {
    this.stats.detections++;
    this.stats.lastDetectAt = performance.now();
    this.stats.lastGoodFit = goodFit(det.board);
    if (this.stats.lastDetectAt - this.#lastSummaryAt > 1000) {
      this.#lastSummaryAt = this.stats.lastDetectAt;
      debugLog("detect", { mode: this.stats.mode, n: this.stats.detections, ...summarise(det) });
    }
    if (goodFit(det.board)) {
      const c = this.#corners.update(det.board.corners, this.moving ? 0.8 : undefined);
      this.#handlers.onCorners?.(c);
      this.#handlers.onBoardRead?.(readBoard(det.update));
    }
  }
}

/** A crop around the board with some margin, inside the video. */
const padRoi = (c: BoardCorners, video: HTMLVideoElement): Roi => {
  const xs = [c.a1[0], c.h1[0], c.h8[0], c.a8[0]];
  const ys = [c.a1[1], c.h1[1], c.h8[1], c.a8[1]];
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const padX = (x1 - x0) * 0.12;
  const padTop = (y1 - y0) * 0.2; // more room above for tall pieces
  const padBottom = (y1 - y0) * 0.08;
  const x = Math.max(0, x0 - padX);
  const y = Math.max(0, y0 - padTop);
  return {
    x,
    y,
    width: Math.min(video.videoWidth, x1 + padX) - x,
    height: Math.min(video.videoHeight, y1 + padBottom) - y
  };
};
