import { useCallback, useEffect, useRef, useState } from "react";
import { type BoardCorners, boardToImage, cornerDistance, imageToSquare, invert, type Point } from "../ar/homography";
import { drawOverlay } from "../ar/overlay";
import { boardLetters, type Color, describeMove, positionAfter, START_FEN, uciToMovesText } from "../chess/rules";
import { formatClock, moveSpeech, moveSteps, moveText, pieceName } from "../game/notation";
import { debugLog, debugStart } from "../debug/telemetry";
import { GameSession } from "../game/session";
import type { GameSnapshot, Mode } from "../game/types";
import { type GestureEvent, Gestures } from "../game/gestures";
import { glasses } from "../io/glasses";
import { fanOut } from "../io/moveOutput";
import { pcPanel } from "../io/pcPanel";
import { speak, unlockSpeech, voiceOutput } from "../io/voice";
import { openLichessGame } from "../opponents/lichess";
import { StockfishOpponent } from "../opponents/stockfish";
import type { Opponent } from "../opponents/types";
import { gameRecord, saveGame } from "../storage/games";
import { lichessRecordId, listTracked, track, untrack } from "../storage/lichessGames";
import { deleteOngoing, saveOngoing } from "../storage/ongoing";
import type { Settings } from "../storage/settings";
import { type BoardRead, diffBoard, type SquareDiff } from "../vision/boardRead";
import { boardColours } from "../vision/boardColours";
import { activeCamera, type CameraChoice, cameraName, isGlassesCamera, listCameras, openCamera, stopStream } from "../vision/cameras";
import { watchHands } from "../vision/hands";
import { Vision, type VisionStats } from "../vision/vision";
import { BoardDiagram } from "./BoardDiagram";
import { useGlasses } from "./GlassesSection";
import { HistoryNav, MoveList, useHistory } from "./GameHistory";
import { usePanelOpen } from "./PcGlasses";
import type { GameSetup } from "./setup";

interface Props {
  setup: GameSetup;
  settings: Settings;
  setSettings: (s: Settings) => void;
  onExit: () => void;
}

interface GameInfo {
  mode: Mode;
  userColor: Color | null;
  startFen: string;
  moves: string[];
  opponent: Opponent | null;
  lichess?: {
    id: string;
    /** Played with a clock, which keeps running while the player is away. */
    clocked: boolean;
    daysPerTurn: number | null;
  };
}

type Stage = "loading" | "setup" | "playing";

const CORNER_ORDER = ["a1", "h1", "h8", "a8"] as const;
const CORNER_HINT: Record<(typeof CORNER_ORDER)[number], string> = {
  a1: "a1 (torre bianca lato donna)",
  h1: "h1 (torre bianca lato re)",
  h8: "h8 (torre nera lato re)",
  a8: "a8 (torre nera lato donna)"
};

/** Longer than a glance away, before telling the player to look at the board. */
const UNSEEN_MS = 4000;
/** How old the board's place in the picture may be, for the hand signs. */
const BOARD_FRESH_MS = 1500;

/** The colours of the squares are checked only if the board moves less than this share of the picture between two looks. */
const STILL_SHARE = 0.01;

const colourCanvas = document.createElement("canvas");

/** Whether the board on camera has its dark and light squares the right way round (null: not clear). */
const readColours = (video: HTMLVideoElement, corners: BoardCorners, expected: (string | null)[]) => {
  if (!video.videoWidth) return null;
  const scale = Math.min(1, 640 / video.videoWidth);
  colourCanvas.width = Math.round(video.videoWidth * scale);
  colourCanvas.height = Math.round(video.videoHeight * scale);
  const ctx = colourCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, colourCanvas.width, colourCanvas.height);
  const small = (p: Point): Point => [p[0] * scale, p[1] * scale];
  return boardColours(
    ctx.getImageData(0, 0, colourCanvas.width, colourCanvas.height),
    { a1: small(corners.a1), h1: small(corners.h1), h8: small(corners.h8), a8: small(corners.a8) },
    expected.map((piece) => piece === null)
  );
};

/** The last move of a game being resumed, to highlight it while the pieces are set up. */
const lastMoveOf = ({ startFen, moves }: GameInfo) =>
  moves.length ? describeMove(positionAfter(startFen, moves.slice(0, -1)), moves[moves.length - 1]) : null;

const resultCode = (s: GameSnapshot): string => {
  if (!s.result) return "*";
  if (s.result.winner === "white") return "1-0";
  if (s.result.winner === "black") return "0-1";
  return s.mode === "record" && s.result.reason === "Registrazione terminata" ? "*" : "1/2-1/2";
};

export function PlayScreen({ setup, settings, setSettings, onExit }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visionRef = useRef<Vision | null>(null);
  const sessionRef = useRef<GameSession | null>(null);
  const infoRef = useRef<GameInfo | null>(null);
  const cornersRef = useRef<BoardCorners | null>(null);
  const boardSeenAtRef = useRef(0);
  /** The board moved in the picture since the last look (the player is turning their head). */
  const shiftingRef = useRef(false);
  const snapRef = useRef<GameSnapshot | null>(null);
  const stageRef = useRef<Stage>("loading");
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const savedRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  // The game in progress, as saved after every move (not for Lichess, which keeps its own games)
  const resume = setup.kind === "lichess" ? undefined : setup.resume;
  const ongoingRef = useRef({
    id: resume?.id ?? `${Date.now()}`,
    startedAt: resume?.startedAt ?? new Date().toISOString(),
    savedMoves: resume?.moves.join(" ") ?? ""
  });
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const setupDiffsRef = useRef<SquareDiff[]>([]);
  /** Squares the player said are right while setting up. */
  const acceptedRef = useRef(new Set<string>());
  const startVisionRef = useRef<() => Promise<void>>(async () => undefined);

  const [stage, setStageState] = useState<Stage>("loading");
  const [status, setStatus] = useState("Preparo la partita…");
  const [error, setError] = useState<string | null>(null);
  const [cameraFailed, setCameraFailed] = useState(false);
  const [needFile, setNeedFile] = useState(false);
  const [snap, setSnap] = useState<GameSnapshot | null>(null);
  const [setupDiffs, setSetupDiffs] = useState<SquareDiff[]>([]);
  const [boardFound, setBoardFound] = useState(false);
  const [turned, setTurned] = useState(false);
  const [aspect, setAspect] = useState(16 / 9);
  const [tapMode, setTapMode] = useState<null | "move" | "calibrate">(null);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const [calib, setCalib] = useState<Point[]>([]);
  const [, setTick] = useState(0);
  const [saved, setSaved] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [cameras, setCameras] = useState<CameraChoice[]>([]);
  const [cameraId, setCameraId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inGlasses = useGlasses();
  /** The camera is the glasses': it moves with the player's head. */
  const [onHead, setOnHead] = useState(false);
  const onHeadRef = useRef(false);
  const panelOpen = usePanelOpen();
  const sayYesRef = useRef<{ label: string; act: () => void } | null>(null);

  const cameraOpened = (stream: MediaStream) => {
    setCameraId(activeCamera(stream));
    onHeadRef.current = isGlassesCamera(stream.getVideoTracks()[0]?.label ?? "");
    setOnHead(onHeadRef.current);
    if (visionRef.current) visionRef.current.moving = onHeadRef.current;
  };

  const setStage = (s: Stage) => {
    debugLog("stage", s);
    stageRef.current = s;
    setStageState(s);
  };

  // --- Board reads from the camera -----------------------------------------------------------------------------
  const onBoardRead = useCallback((read: BoardRead) => {
    if (stageRef.current === "playing") {
      sessionRef.current?.onBoardRead(read);
      return;
    }
    const info = infoRef.current;
    if (!info) return;
    const expected = boardLetters(positionAfter(info.startFen, info.moves));
    const diffs = diffBoard(expected, read).filter((d) => !acceptedRef.current.has(d.square));
    setupDiffsRef.current = diffs;
    setSetupDiffs(diffs);
    // A board turned by 90 degrees makes the recogniser read the pieces one square off
    const corners = settingsRef.current.manualCorners ?? cornersRef.current;
    const colours = corners && videoRef.current && !shiftingRef.current ? readColours(videoRef.current, corners, expected) : null;
    if (colours) {
      if (colours === "turned") debugLog("board-turned");
      setTurned(colours === "turned");
    }
  }, []);

  // --- Set up: game info, camera, model ------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    const video = videoRef.current!;

    debugStart(setup.kind);
    const prepareGame = async (): Promise<GameInfo> => {
      if (setup.kind !== "lichess") {
        const startFen = setup.resume?.startFen ?? START_FEN;
        const moves = setup.resume?.moves ?? [];
        return setup.kind === "computer"
          ? {
              mode: "computer",
              userColor: setup.color,
              startFen,
              moves,
              opponent: new StockfishOpponent({ level: setup.level, startFen })
            }
          : { mode: "record", userColor: null, startFen, moves, opponent: null };
      }
      setStatus("Mi collego alla partita su Lichess…");
      const { info, opponent } = await openLichessGame(setup.client, setup.gameId, setup.myId);
      return {
        mode: "lichess",
        userColor: info.userColor,
        startFen: info.startFen,
        moves: info.moves,
        opponent,
        lichess: { id: info.gameId, clocked: info.clocked, daysPerTurn: info.daysPerTurn }
      };
    };

    const startVision = async () => {
      const vision = new Vision(video, {
        onCorners: (c) => {
          const before = cornersRef.current;
          shiftingRef.current = Boolean(c && before && cornerDistance(before, c) > STILL_SHARE * videoRef.current!.videoWidth);
          cornersRef.current = c;
          boardSeenAtRef.current = performance.now();
          setBoardFound(true);
        },
        onBoardRead,
        onGame: (g) => sessionRef.current?.onRecorderGame(g.moves),
        onError: (e) => {
          console.warn(e);
          if ("code" in e && e.code === "worker-stopped") {
            setError("Il riconoscimento si è fermato (memoria esaurita?). Ricarica la pagina.");
          }
        }
      });
      vision.moving = onHeadRef.current;
      visionRef.current = vision;
      setStatus("Carico il riconoscimento (circa 22 MB la prima volta)…");
      await vision.load();
      if (cancelled) return;
      vision.startPreview();
      setStage("setup");
    };

    (async () => {
      try {
        const info = await prepareGame();
        if (cancelled) {
          info.opponent?.dispose();
          return;
        }
        infoRef.current = info;
        // So that it gets to the archive even if it ends while the app is closed
        if (info.lichess && info.userColor) {
          track({ id: info.lichess.id, color: info.userColor, opponent: info.opponent?.name ?? "Avversario" });
        }
        debugLog("game-info", { mode: info.mode, userColor: info.userColor, moves: info.moves, manualCorners: settingsRef.current.manualCorners });
        if (settingsRef.current.videoSource === "file") {
          setNeedFile(true);
          setStatus("Scegli un video della scacchiera");
          return;
        }
        setStatus("Apro la fotocamera…");
        try {
          streamRef.current = await openCamera(settingsRef.current.camera);
        } catch (e) {
          debugLog("camera-error", String(e));
          setCameraFailed(true);
          setError(`Fotocamera non disponibile: ${(e as Error).message}`);
          return;
        }
        const stream = streamRef.current;
        if (cancelled) {
          stopStream(stream);
          return;
        }
        video.srcObject = stream;
        cameraOpened(stream);
        void listCameras().then((list) => {
          debugLog("cameras", list.map((c) => c.label));
          if (!cancelled) setCameras(list);
        });
        await video.play().catch((e) => debugLog("video-play-error", String(e)));
        debugLog("camera", { settings: stream.getVideoTracks()[0]?.getSettings(), video: [video.videoWidth, video.videoHeight] });
        await startVision();
      } catch (e) {
        setError((e as Error).message);
      }
    })();

    startVisionRef.current = startVision;

    // Back from another app or a locked screen: the phone may have stopped the camera, and lets the screen sleep again
    const onVisible = async () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (sessionRef.current && sessionRef.current.phase !== "over") {
        wakeLockRef.current = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
      }
      if (!streamRef.current) return;
      if (streamRef.current.getVideoTracks().some((t) => t.readyState === "ended")) {
        const reopened = await openCamera(settingsRef.current.camera).catch((e) => {
          debugLog("camera-reopen-error", String(e));
          return null;
        });
        if (!reopened) return;
        if (cancelled) {
          stopStream(reopened);
          return;
        }
        streamRef.current = reopened;
        video.srcObject = reopened;
      }
      if (video.paused) await video.play().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      visionRef.current?.destroy();
      stopStream(streamRef.current);
      streamRef.current = null;
      infoRef.current?.opponent?.dispose();
      glasses.clear();
      pcPanel.clear();
      void wakeLockRef.current?.release().catch(() => undefined);
      if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src);
    };
  }, [setup, onBoardRead]);

  /** Uses another of the phone's cameras, now and from the next game on. */
  const switchCamera = async (camera: CameraChoice) => {
    const video = videoRef.current;
    if (!video || switching) return;
    setSwitching(true);
    try {
      stopStream(streamRef.current); // phones use one camera at a time
      const stream = await openCamera(camera);
      if (videoRef.current !== video) {
        stopStream(stream); // left the screen meanwhile
        return;
      }
      streamRef.current = stream;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      cameraOpened(stream);
      debugLog("camera-switch", { wanted: camera.label, ok: activeCamera(stream) === camera.id });
      // The board is somewhere else in the new picture: look for it again
      cornersRef.current = null;
      setBoardFound(false);
      visionRef.current?.cameraChanged();
      setSettings({ ...settingsRef.current, camera, manualCorners: null });
    } catch (e) {
      debugLog("camera-switch-error", String(e));
      setError(`Non riesco ad aprire questa fotocamera: ${(e as Error).message}`);
    } finally {
      setSwitching(false);
    }
  };

  const cameraPicker = cameras.length > 1 && !cameraFailed && settings.videoSource === "camera" && (
    <label className="camera-pick">
      Fotocamera
      <select
        value={cameraId ?? ""}
        disabled={switching}
        onChange={(e) => {
          const camera = cameras.find((c) => c.id === e.target.value);
          if (camera) void switchCamera(camera);
        }}
      >
        {!cameras.some((c) => c.id === cameraId) && <option value={cameraId ?? ""}>Scelta dal telefono</option>}
        {cameras.map((c) => (
          <option key={c.id} value={c.id}>
            {cameraName(c.label)}
          </option>
        ))}
      </select>
    </label>
  );

  const chooseFile = async (file: File) => {
    const video = videoRef.current!;
    video.srcObject = null;
    video.src = URL.createObjectURL(file);
    video.loop = false;
    await video.play().catch(() => undefined);
    setNeedFile(false);
    await startVisionRef.current();
  };

  // --- AR drawing loop -----------------------------------------------------------------------------------------
  useEffect(() => {
    let raf = 0;
    const draw = (time: number) => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.videoWidth > 0) {
        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          setAspect(video.videoWidth / video.videoHeight);
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const corners = settingsRef.current.manualCorners ?? cornersRef.current;
          const playing = stageRef.current === "playing";
          const snapNow = snapRef.current;
          // While correcting a move, only the grid and the tapped square: no arrows or warnings of the old game
          const shown =
            playing && snapNow?.correcting ? { ...snapNow, pending: null, lastMove: null, mismatch: [], checkSquare: null } : snapNow;
          drawOverlay(ctx, corners, playing ? shown : null, {
            showGrid: settingsRef.current.showGrid || !playing,
            setupDiffs: playing ? [] : setupDiffsRef.current,
            selected: selectedRef.current,
            time
          });
        }
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Clocks tick
  useEffect(() => {
    if (!snap?.clocks?.running || snap.phase === "over") return;
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, [snap?.clocks, snap?.phase]);

  const saveProgress = useCallback(
    (s: GameSnapshot) => {
      if (setup.kind === "lichess") return;
      const game = ongoingRef.current;
      const stored = saveOngoing({
        id: game.id,
        kind: setup.kind,
        name: setup.resume?.name,
        ...(setup.kind === "computer" ? { level: setup.level, color: setup.color } : {}),
        startFen: s.startFen,
        moves: s.moves,
        startedAt: game.startedAt,
        updatedAt: new Date().toISOString()
      });
      if (stored) game.savedMoves = s.moves.join(" ");
      setSaveFailed(!stored);
      return stored;
    },
    [setup]
  );

  // Save the game in progress after every move, so it can be resumed even if the phone closes the page
  useEffect(() => {
    if (!snap) return;
    const game = ongoingRef.current;
    if (snap.phase === "over") {
      deleteOngoing(game.id);
    } else if (snap.moves.join(" ") !== game.savedMoves) {
      saveProgress(snap);
    }
  }, [snap, saveProgress]);

  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(id);
  }, [note]);

  // Save the game when it ends
  useEffect(() => {
    if (!snap || snap.phase !== "over" || savedRef.current || snap.moves.length === 0) return;
    savedRef.current = true;
    const lichess = infoRef.current?.lichess;
    const now = new Date();
    saveGame(
      gameRecord({
        id: lichess ? lichessRecordId(lichess.id) : `${now.getTime()}`,
        name: lichess ? listTracked().find((g) => g.id === lichess.id)?.name : resume?.name,
        date: now.toISOString(),
        startFen: snap.startFen,
        moves: snap.moves,
        userColor: snap.userColor,
        opponent: snap.opponentName || "Avversario",
        result: resultCode(snap),
        reason: snap.result?.reason ?? "",
        mode: snap.mode,
        site: lichess && `https://lichess.org/${lichess.id}`
      })
    );
    if (lichess) untrack(lichess.id);
    setSaved(true);
  }, [snap, resume]);

  // --- Start the game ------------------------------------------------------------------------------------------
  const startGame = async (withCamera: boolean) => {
    const info = infoRef.current;
    if (!info) return;
    unlockSpeech();
    try {
      wakeLockRef.current = (await navigator.wakeLock?.request("screen")) ?? null;
    } catch {
      // not supported or refused: the screen may dim
    }
    debugLog("start-game", { withCamera, userColor: info.userColor, mode: info.mode });
    let recorder = null;
    if (withCamera && visionRef.current) {
      const rec = await visionRef.current.startRecording({
        start: info.startFen,
        color: info.userColor,
        moves: info.moves.length ? uciToMovesText(info.startFen, info.moves) : undefined
      });
      recorder = {
        setGame: (change: { moves: string; fromOpponent?: boolean }) => {
          debugLog("recorder-setGame", change);
          rec.setGame(change);
        }
      };
    }
    const session = new GameSession(
      {
        mode: info.mode,
        userColor: info.userColor,
        startFen: info.startFen,
        initialMoves: info.moves,
        ignoredSquares: [...acceptedRef.current],
        inferMoves: onHeadRef.current
      },
      {
        opponent: info.opponent,
        recorder,
        output: fanOut([voiceOutput(() => settingsRef.current.voice), glasses.output, pcPanel.output])
      }
    );
    sessionRef.current = session;
    let logged = "";
    session.subscribe((s) => {
      const key = `${s.phase}|${s.moves.join(" ")}|${s.mismatch.length}`;
      if (key !== logged) {
        logged = key;
        debugLog("session", { phase: s.phase, moves: s.moves, pending: s.pending?.uci ?? null, mismatch: s.mismatch, message: s.message });
      }
      snapRef.current = s;
      setSnap(s);
    });
    setStage("playing");
    session.start();
  };

  // --- Manual input (taps) -------------------------------------------------------------------------------------
  const onSquare = (sq: string) => {
    const session = sessionRef.current;
    const s = snapRef.current;
    if (!session || !s) return;
    // While correcting, the move is entered in the position before the misread one
    const pos = s.correcting ? positionAfter(s.correcting.fen, []) : positionAfter(s.startFen, s.moves);
    const piece = pos.board.get("abcdefgh".indexOf(sq[0]) + (Number(sq[1]) - 1) * 8);
    if (!selected) {
      if (piece && piece.color === pos.turn) setSelected(sq);
      return;
    }
    if (sq === selected) {
      setSelected(null);
      return;
    }
    const moving = pos.board.get("abcdefgh".indexOf(selected[0]) + (Number(selected[1]) - 1) * 8);
    const promo = moving?.role === "pawn" && (sq[1] === "8" || sq[1] === "1") ? "q" : "";
    const uci = `${selected}${sq}${promo}`;
    debugLog(s.correcting ? "correction" : "manual-move", uci);
    if (s.correcting ? session.applyCorrection(uci) : session.manualUserMove(uci)) {
      setSelected(null);
      setTapMode(null);
    } else if (piece && piece.color === pos.turn) {
      setSelected(sq);
    } else {
      setSelected(null);
    }
  };

  const onVideoTap = (e: React.MouseEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!tapMode || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const p: Point = [((e.clientX - rect.left) / rect.width) * canvas.width, ((e.clientY - rect.top) / rect.height) * canvas.height];
    if (tapMode === "calibrate") {
      const pts = [...calib, p];
      if (pts.length === 4) {
        setSettings({ ...settingsRef.current, manualCorners: { a1: pts[0], h1: pts[1], h8: pts[2], a8: pts[3] } });
        setCalib([]);
        setTapMode(null);
      } else {
        setCalib(pts);
      }
      return;
    }
    const corners = settingsRef.current.manualCorners ?? cornersRef.current;
    const h = corners && boardToImage(corners);
    const hInv = h && invert(h);
    const sq = hInv ? imageToSquare(hInv, p) : null;
    if (sq) onSquare(sq);
  };

  // --- Correcting a misread move ------------------------------------------------------------------------------
  const startCorrection = () => {
    if (sessionRef.current?.beginCorrection()) {
      debugLog("correction-start");
      setSelected(null);
      setTapMode(cameraFailed ? null : "move");
    }
  };
  const cancelCorrection = () => {
    sessionRef.current?.cancelCorrection();
    setSelected(null);
    setTapMode(null);
  };

  /** Whether leaving now leaves a game to resume later. */
  const canSave = stage === "playing" && snap !== null && snap.phase !== "over" && snap.mode !== "lichess";
  /** A game on Lichess that is still going on. */
  const live = stage === "playing" && snap !== null && snap.phase !== "over" ? infoRef.current?.lichess : undefined;
  const exit = () => {
    if (live?.clocked && !confirm("L'orologio continua a correre anche se esci: se non torni in tempo perdi la partita. Uscire comunque?")) return;
    if (canSave && !saveProgress(snap) && !confirm("Non riesco a salvare la partita su questo telefono. Uscire comunque?")) return;
    onExit();
  };

  const ignoreErrors = () => {
    const squares = sessionRef.current?.ignoreErrors() ?? [];
    debugLog("ignore-errors", squares);
    setNote(
      squares.length > 0
        ? `Errori eliminati (${squares.join(", ")}): non controllo più quelle case finché una mossa non le tocca.`
        : "Nessun errore in questo momento."
    );
  };

  // --- The XREAL glasses on this computer ------------------------------------------------------------------------
  const gestures = onHead && panelOpen && settings.gestures && stage !== "loading";
  const ready = stage === "setup" && boardFound && !turned && setupDiffs.length === 0;
  // What a thumb up means now
  sayYesRef.current = ready
    ? { label: resume ? "Riprendo la partita" : "Inizio la partita", act: () => void startGame(true) }
    : stage !== "playing" || !snap || snap.correcting
      ? null
      : snap.doubt
        ? { label: "La mossa è giusta", act: () => sessionRef.current?.dismissDoubt() }
        : snap.pending
          ? { label: "Mossa eseguita", act: () => sessionRef.current?.confirmExecuted() }
          : null;

  useEffect(() => {
    const game = infoRef.current;
    if (stage === "playing") return;
    if (stage === "loading" || !game) {
      pcPanel.setup({
        title: error ? "C'è un problema" : "Preparo la partita…",
        lines: [error ?? "Ci vuole qualche secondo"],
        tone: error ? "warn" : "act",
        fen: START_FEN,
        orientation: "white",
        marked: []
      });
      return;
    }
    const lines = !boardFound
      ? ["Guardala in modo da vedere tutti e 4 gli angoli"]
      : turned
        ? ["Nell'angolo in basso a destra del Bianco ci va una casa chiara"]
        : setupDiffs.length > 0
          ? [`Controlla ${setupDiffs.slice(0, 6).map((d) => d.square).join(", ")}${setupDiffs.length > 6 ? "…" : ""}`]
          : [gestures ? "👍 Pollice in su per iniziare" : "Premi Inizia sul PC"];
    pcPanel.setup({
      title: !boardFound ? "Cerco la scacchiera…" : turned ? "La scacchiera è girata di 90°" : setupDiffs.length > 0 ? "Disponi i pezzi" : "Tutto pronto",
      lines,
      tone: !boardFound ? "act" : turned || setupDiffs.length > 0 ? "warn" : "ok",
      fen: positionAfter(game.startFen, game.moves).fen(),
      orientation: game.userColor ?? "white",
      marked: setupDiffs.map((d) => d.square)
    });
  }, [stage, error, boardFound, turned, setupDiffs, gestures]);

  useEffect(() => {
    if (!onHead || stage !== "playing") return;
    const id = setInterval(() => pcPanel.boardSeen(performance.now() - boardSeenAtRef.current < UNSEEN_MS), 500);
    return () => clearInterval(id);
  }, [onHead, stage]);

  useEffect(() => {
    const video = videoRef.current;
    if (!gestures || !video) return;
    let stop: (() => void) | undefined;
    let left = false;
    let holding = false;
    const signs = new Gestures((e: GestureEvent) => {
      const yes = sayYesRef.current;
      if (e.type === "yes") {
        debugLog("gesture-yes", yes?.label);
        yes?.act();
      } else if (e.type === "sign") {
        pcPanel.send({ to: "panel", type: "sign", label: yes?.label ?? null, progress: e.progress });
      } else {
        if (e.type === "held") holding = e.held;
        pcPanel.send({ to: "panel", ...e });
      }
    });
    watchHands(
      video,
      (hands, aspect, now) => {
        const c = now - boardSeenAtRef.current < BOARD_FRESH_MS ? cornersRef.current : null;
        const board = c && [c.a1, c.h1, c.h8, c.a8].map(([x, y]) => ({ x: x / video.videoWidth, y: y / video.videoHeight }));
        signs.update(hands, board, aspect, now);
      },
      () => holding
    )
      .then((s) => (left ? s() : (stop = s)))
      .catch((e) => {
        console.warn("hands", e);
        setNote("I comandi con la mano non sono disponibili: serve internet la prima volta.");
      });
    return () => {
      left = true;
      stop?.();
      signs.reset();
    };
  }, [gestures]);

  // --- Render --------------------------------------------------------------------------------------------------
  const info = infoRef.current;
  const resuming = Boolean(resume) || (info?.mode === "lichess" && info.moves.length > 1);
  const orientation: Color = info?.userColor ?? "white";
  const clockOf = (c: Color) => {
    const k = snap?.clocks;
    if (!k) return null;
    const run = k.running === c && snap?.phase !== "over" ? Date.now() - k.at : 0;
    return k[c] - run;
  };

  return (
    <div
      className={`play${cameraFailed && stage === "playing" ? " no-camera" : ""}`}
      style={{ ["--ar" as string]: aspect } as React.CSSProperties}
    >
      <div className="stage">
        <div className={`video-wrap${tapMode ? " tapping" : ""}`} style={{ aspectRatio: aspect }} onClick={onVideoTap}>
          <video ref={videoRef} playsInline muted autoPlay />
          <canvas ref={canvasRef} />
          {tapMode === "calibrate" && (
            <div className="tap-hint">Tocca l'angolo esterno di {CORNER_HINT[CORNER_ORDER[calib.length]]}</div>
          )}
          {tapMode === "move" && <div className="tap-hint">Tocca la casa di partenza e poi quella di arrivo</div>}
        </div>
        {needFile && (
          <label className="file-pick">
            Scegli un video della scacchiera
            <input type="file" accept="video/*" onChange={(e) => e.target.files?.[0] && void chooseFile(e.target.files[0])} />
          </label>
        )}
      </div>

      <aside className="panel">
        <div className="topbar">
          <button className="small" onClick={exit}>
            {canSave || (live && !live.clocked) ? "← Salva ed esci" : "← Esci"}
          </button>
          {stage === "playing" && !cameraFailed && snap && snap.phase !== "over" && snap.mode !== "record" ? (
            <button className="small" onClick={ignoreErrors}>
              Elimina errori
            </button>
          ) : (
            <span className="badge">
              {cameraFailed ? "Senza fotocamera" : boardFound || settings.manualCorners ? "Scacchiera ✓" : "Cerco la scacchiera…"}
            </span>
          )}
        </div>

        {stage === "playing" && note && (
          <p className="message" role="status">
            {note}
          </p>
        )}

        {inGlasses.hub && stage === "playing" && (
          <p className={inGlasses.displays > 0 ? "ok" : "hint"}>
            {inGlasses.displays > 0 ? "Occhiali collegati ✓" : inGlasses.connected ? "Occhiali non collegati: apri il pannello" : "Occhiali: il PC non risponde"}
          </p>
        )}

        {error && stage !== "playing" && <p className="error">{error}</p>}

        {stage === "loading" && !error && <p className="status">{status}</p>}
        {cameraFailed && stage !== "playing" && (
          <button onClick={() => void startGame(false)}>Gioca senza fotocamera (mosse a mano sul diagramma)</button>
        )}

        {stage === "setup" && info && (
          <div className="setup">
            <h2>{resuming ? "Riprendi la partita" : "Prepara la scacchiera"}</h2>
            {cameraPicker}
            <ol>
              {onHead ? (
                <li>Con gli occhiali addosso guarda la scacchiera: devono vedersi i 4 angoli.</li>
              ) : (
              <li>Telefono fermo su un supporto, di lato e un po' in alto: devono vedersi i 4 angoli. Se non ci stanno, scegli l'ultra-grandangolo (0,5×) nel menu Fotocamera.</li>
              )}
              <li>Il Bianco ha una casa chiara nell'angolo in basso a destra.</li>
              <li>Luce uniforme, senza ombre forti né riflessi sui pezzi.</li>
              <li>{info.moves.length ? "Disponi i pezzi come nello schema qui sotto: comprende già l'ultima mossa giocata, evidenziata." : "Disponi i pezzi nella posizione iniziale."}</li>
              <li>Quando la griglia combacia e non ci sono case rosse, premi {resuming ? "Riprendi" : "Inizia"}.</li>
            </ol>
            {info.userColor && <p>Giochi con il {info.userColor === "white" ? "Bianco" : "Nero"}{info.opponent ? ` contro ${info.opponent.name}` : ""}.</p>}
            {boardFound && turned && (
              <div className="doubt">
                <strong>La scacchiera è girata di 90°</strong>
                <span>
                  Nell'angolo in basso a destra del Bianco (h1) ci deve essere una casa <b>chiara</b>. Gira la scacchiera e
                  risistema i pezzi, con la donna bianca su casa chiara: altrimenti le mosse vengono lette male.
                </span>
              </div>
            )}
            {boardFound && !turned && setupDiffs.length > 0 && (
              <p className="warn">
                {setupDiffs.length} case non corrispondono:{" "}
                {setupDiffs
                  .slice(0, 6)
                  .map((d) => `${d.square} (atteso: ${pieceName(d.expected)})`)
                  .join(", ")}
                {setupDiffs.length > 6 ? "…" : ""}
              </p>
            )}
            {boardFound && !turned && setupDiffs.length > 0 && setupDiffs.length <= 6 && (
              <button
                onClick={() => {
                  for (const d of setupDiffs) acceptedRef.current.add(d.square);
                  setupDiffsRef.current = [];
                  setSetupDiffs([]);
                }}
              >
                La scacchiera è giusta, elimina gli errori
              </button>
            )}
            {boardFound && !turned && setupDiffs.length === 0 && <p className="ok">Posizione riconosciuta ✓</p>}
            <button className="primary" onClick={() => void startGame(true)}>
              {resuming ? "Riprendi la partita" : "Inizia la partita"}
            </button>
            <BoardDiagram
              fen={positionAfter(info.startFen, info.moves).fen()}
              orientation={orientation}
              lastMove={lastMoveOf(info)}
              marked={setupDiffs.map((d) => d.square)}
            />
          </div>
        )}

        {stage === "playing" && !cameraFailed && visionRef.current && <RecognitionStatus vision={visionRef.current} />}

        {stage === "playing" && snap && (
          <GamePanel
            snap={snap}
            orientation={orientation}
            clockOf={clockOf}
            showEval={settings.showEval}
            selected={selected}
            onSquare={onSquare}
            saved={saved}
            onCorrect={startCorrection}
            onDismissDoubt={() => sessionRef.current?.dismissDoubt()}
            onManualEntry={cameraFailed ? undefined : () => setTapMode("move")}
            onIgnoreMismatch={ignoreErrors}
          />
        )}

        {stage === "playing" && snap && snap.correcting && (
          <div className="actions">
            <button onClick={cancelCorrection}>Annulla correzione</button>
          </div>
        )}

        {canSave && saveFailed && <p className="warn">Non riesco a salvare la partita su questo telefono.</p>}
        {canSave && !saveFailed && snap.moves.length > 0 && <p className="hint">Partita salvata ✓ La riprendi da «Partite in corso».</p>}
        {live && !live.clocked && (
          <p className="hint">
            Partita salvata su Lichess ✓ Puoi uscire e riprenderla da «Partite in corso»
            {live.daysPerTurn ? `: hai ${live.daysPerTurn === 1 ? "1 giorno" : `${live.daysPerTurn} giorni`} per ogni mossa` : ""}.
          </p>
        )}

        {stage === "playing" && snap && !snap.correcting && (
          <div className="actions">
            {snap.pending && (
              <button className="primary" onClick={() => sessionRef.current?.confirmExecuted()}>
                Fatto, mossa eseguita
              </button>
            )}
            {snap.pending && (
              <button onClick={() => snap.pending && speak(moveSpeech(snap.pending))}>Ripeti a voce</button>
            )}
            {snap.phase !== "over" && !cameraFailed && (
              <button className={tapMode === "move" ? "on" : ""} onClick={() => setTapMode(tapMode === "move" ? null : "move")}>
                Inserisci mossa a mano
              </button>
            )}
            {!snap.doubt && sessionRef.current?.canCorrect() && <button onClick={startCorrection}>Correggi la mia mossa</button>}
            {snap.phase !== "over" && snap.mode === "lichess" && <button onClick={() => sessionRef.current?.offerDraw()}>Proponi patta</button>}
            {snap.phase !== "over" && snap.mode !== "record" && (
              <button
                className="danger"
                onClick={() => confirm("Abbandonare la partita?") && sessionRef.current?.resign()}
              >
                Abbandona
              </button>
            )}
            {snap.phase !== "over" && snap.mode === "record" && (
              <button onClick={() => sessionRef.current?.stopRecording()}>Termina registrazione</button>
            )}
          </div>
        )}

        {stage !== "loading" && !cameraFailed && (
          <details className="tools">
            <summary>Fotocamera e allineamento AR</summary>
            {stage === "playing" && cameraPicker}
            <label className="check">
              <input type="checkbox" checked={settings.showGrid} onChange={(e) => setSettings({ ...settings, showGrid: e.target.checked })} />
              Mostra la griglia
            </label>
            <button onClick={() => { setCalib([]); setTapMode("calibrate"); }}>Calibra gli angoli a mano</button>
            {settings.manualCorners && (
              <button onClick={() => setSettings({ ...settings, manualCorners: null })}>Torna agli angoli automatici</button>
            )}
          </details>
        )}
      </aside>
    </div>
  );
}

/** Squares that look wrong: what the camera sees, what the game expects, and how to settle it. */
function MismatchBox({
  title,
  diffs,
  onIgnore,
  children
}: {
  title: string;
  diffs: SquareDiff[];
  onIgnore: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="mismatch">
      <strong>{title}</strong>
      <ul>
        {diffs.map((d) => (
          <li key={d.square}>
            <b>{d.square}</b>: la fotocamera {d.seen === null ? "la vede vuota" : `vede ${pieceName(d.seen)}`}, per l'app{" "}
            {d.expected === null ? "è vuota" : `c'è ${pieceName(d.expected)}`}
          </li>
        ))}
      </ul>
      <span>Se sulla scacchiera c'è un errore, sistema il pezzo. Se invece è giusta, sbaglia la fotocamera: elimina l'errore.</span>
      <button onClick={onIgnore}>La scacchiera è giusta, elimina l'errore</button>
      {children}
      <span className="hint">La partita non è bloccata: puoi continuare a muovere.</span>
    </div>
  );
}

/** One line on what the recogniser is doing during the game, so a problem shows instead of silence. */
const recognitionState = (s: VisionStats, now: number): { text: string; warn: boolean } => {
  if (s.mode !== "recording") {
    return { text: "", warn: false };
  }
  const since = (now - s.modeSince) / 1000;
  if (s.detections === 0) {
    return since > 6
      ? { text: "Il riconoscimento non è partito: nessuna lettura della scacchiera.", warn: true }
      : { text: "Avvio il riconoscimento…", warn: false };
  }
  const age = s.lastDetectAt === null ? Infinity : (now - s.lastDetectAt) / 1000;
  if (age > 5) {
    return { text: `Il riconoscimento è fermo da ${Math.round(age)} s.`, warn: true };
  }
  if (!s.roiLocked) {
    return { text: "Cerco la scacchiera… (finché non la trovo non leggo le mosse)", warn: true };
  }
  if (!s.lastGoodFit) {
    return { text: "Vedo male la scacchiera: inquadrala tutta e controlla la luce.", warn: true };
  }
  return { text: `Riconoscimento attivo${s.fps !== null ? ` · ${s.fps.toFixed(1)} letture/s` : ""}`, warn: false };
};

function RecognitionStatus({ vision }: { vision: Vision }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 500);
    return () => clearInterval(id);
  }, []);
  const state = recognitionState(vision.stats, performance.now());
  if (!state.text) return null;
  return <p className={state.warn ? "recog warn" : "recog"}>{state.text}</p>;
}

function GamePanel({
  snap,
  orientation,
  clockOf,
  showEval,
  selected,
  onSquare,
  saved,
  onCorrect,
  onDismissDoubt,
  onManualEntry,
  onIgnoreMismatch
}: {
  snap: GameSnapshot;
  orientation: Color;
  clockOf: (c: Color) => number | null;
  showEval: boolean;
  selected: string | null;
  onSquare: (sq: string) => void;
  saved: boolean;
  onCorrect: () => void;
  onDismissDoubt: () => void;
  onManualEntry?: () => void;
  onIgnoreMismatch: () => void;
}) {
  const history = useHistory(snap.startFen, snap.moves);
  const top: Color = orientation === "white" ? "black" : "white";
  const bottom: Color = orientation;
  const sideName = (c: Color) => (snap.userColor === null ? (c === "white" ? "Bianco" : "Nero") : c === snap.userColor ? "Tu" : snap.opponentName);
  const clock = (c: Color) => {
    const ms = clockOf(c);
    return ms === null ? null : (
      <span className={`clock${snap.clocks?.running === c ? " running" : ""}${ms < 30000 ? " low" : ""}`}>{formatClock(ms)}</span>
    );
  };
  return (
    <div className="game">
      <div className="player">
        <span>{sideName(top)}</span>
        {clock(top)}
      </div>

      <div className={`status-box phase-${snap.correcting ? "correcting" : snap.phase}`}>
        {snap.correcting && (
          <>
            <span className="label">Correzione di {snap.correcting.replacing}</span>
            <strong>Quale mossa hai fatto?</strong>
            <span>Tocca la casa di partenza e poi quella di arrivo, sul video o sullo schema.</span>
          </>
        )}
        {!snap.correcting && snap.phase === "waitingUser" && (
          <>
            <strong>{snap.mode === "record" ? `Muove il ${snap.turn === "white" ? "Bianco" : "Nero"}` : "Tocca a te"}</strong>
            <span>Muovi sulla scacchiera</span>
          </>
        )}
        {!snap.correcting && snap.phase === "opponentThinking" && <strong>{snap.opponentName} sta pensando…</strong>}
        {!snap.correcting && snap.pending && (
          <>
            <span className="label">Mossa dell'avversario ({snap.pending.san})</span>
            <strong className="big">{moveText(snap.pending)}</strong>
            <ul>
              {moveSteps(snap.pending).map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </>
        )}
        {snap.phase === "over" && snap.result && (
          <>
            <strong className="big">{snap.result.reason}</strong>
            <span>
              {snap.result.winner === null ? "Patta" : `Vince il ${snap.result.winner === "white" ? "Bianco" : "Nero"}`}
              {saved ? " · salvata nell'archivio" : ""}
            </span>
          </>
        )}
      </div>

      {snap.doubt && !snap.correcting && (
        <div className="doubt">
          <strong>Controlla la tua mossa</strong>
          <span>
            Ho capito <b>{moveText(snap.doubt.move)}</b>, ma {snap.doubt.reason}.
          </span>
          {snap.doubt.canCorrect ? (
            <div className="row">
              <button className="primary" onClick={onCorrect}>
                Correggi
              </button>
              <button onClick={onDismissDoubt}>È giusta</button>
            </div>
          ) : (
            <div className="row">
              <span>La mossa è già stata inviata a Lichess.</span>
              <button onClick={onDismissDoubt}>Ok</button>
            </div>
          )}
        </div>
      )}

      {snap.mismatch.length > 0 && !snap.correcting && snap.phase === "waitingUser" && (
        <MismatchBox title="C'è qualcosa che non torna" diffs={snap.mismatch} onIgnore={onIgnoreMismatch}>
          {onManualEntry && <button onClick={onManualEntry}>Ho già mosso: inserisci la mossa</button>}
        </MismatchBox>
      )}

      {snap.mismatch.length > 0 && !snap.correcting && snap.phase !== "waitingUser" && (
        <MismatchBox title="Controlla la scacchiera" diffs={snap.mismatch} onIgnore={onIgnoreMismatch} />
      )}

      {snap.message && <p className="message">{snap.message}</p>}

      {showEval && snap.evalCp !== null && snap.mode === "computer" && (
        <p className="eval">Valutazione: {snap.evalCp > 0 ? "+" : ""}{(snap.evalCp / 100).toFixed(1)}</p>
      )}

      {!snap.correcting && history.past ? (
        <>
          <p className="past">
            Stai guardando una posizione passata.{" "}
            <button className="small" onClick={() => history.go(history.total)}>
              Torna alla partita
            </button>
          </p>
          <BoardDiagram fen={history.fen} orientation={orientation} lastMove={history.lastMove} />
        </>
      ) : (
        <BoardDiagram
          fen={snap.correcting?.fen ?? snap.fen}
          orientation={orientation}
          pending={snap.correcting ? null : snap.pending}
          lastMove={snap.correcting ? null : snap.lastMove}
          marked={snap.correcting ? [] : snap.mismatch.map((d) => d.square)}
          selected={selected}
          checkSquare={snap.checkSquare}
          onSquareClick={snap.phase === "over" ? undefined : onSquare}
        />
      )}
      {!snap.correcting && <HistoryNav history={history} />}

      <div className="player">
        <span>{sideName(bottom)}</span>
        {clock(bottom)}
      </div>

      <MoveList sans={snap.sans} startsWhite={snap.startFen.split(" ")[1] !== "b"} history={history} />
    </div>
  );
}
