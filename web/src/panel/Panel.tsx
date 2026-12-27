import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { STORE } from "../channel";
import type { Color } from "../chess/rules";
import { formatClock } from "../game/notation";
import type { GameSnapshot } from "../game/types";
import { BoardDiagram } from "../ui/BoardDiagram";
import { PC_HASH, type PanelSetup } from "../io/pcPanel";
import { followGame, followPc, NOTHING_YET, type PanelCommand, type PanelState } from "./link";
import { backInside, lastMoves, panelView } from "./view";

interface Look {
  /** Percentage. */
  size: number;
  side: "left" | "center" | "right";
  board: boolean;
  /** Moved by hand, in fractions of the screen. */
  x: number;
  y: number;
}

/** The app is in another window of this computer, rather than on an iPhone reached through the hub. */
const ON_PC = location.hash === PC_HASH;
/** The camera sees more than the glasses show: the panel moves by this much more than the hand does in the picture. */
const HAND_GAIN = 1.5;
const MIN_SIZE = 40;
const MAX_SIZE = 200;
const within = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

const KEY = `${STORE}:panel`;
const loadLook = (): Look => {
  const standard: Look = { size: 100, side: "center", board: true, x: 0, y: 0 };
  try {
    return { ...standard, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return standard;
  }
};

/** Black is transparent in the glasses: only what is needed is drawn, and nothing is filled. */
export function Panel() {
  const [state, setState] = useState<PanelState>(NOTHING_YET);
  const [look, setLookState] = useState(loadLook);
  const [held, setHeld] = useState(false);
  const placeRef = useRef<HTMLDivElement>(null);
  const [sign, setSign] = useState<{ label: string; progress: number } | null>(null);
  const awake = useAwake();
  const setLook = (patch: Partial<Look>) => setLookState((now) => ({ ...now, ...patch }));
  useEffect(() => {
    if (held) return; // once, when it is let go
    try {
      localStorage.setItem(KEY, JSON.stringify(look));
    } catch {
      // it just won't be remembered
    }
  }, [look, held]);
  useEffect(() => {
    if (!ON_PC) return followGame(setState);
    const onCommand = (c: PanelCommand) => {
      if (c.type === "held") setHeld(c.held);
      else if (c.type === "sign") setSign(c.label && c.progress > 0 ? { label: c.label, progress: c.progress } : null);
      else if (c.type === "zoom") setLookState((l) => ({ ...l, size: within(l.size * c.by, MIN_SIZE, MAX_SIZE) }));
      else setLookState((l) => ({ ...l, x: within(l.x + c.dx * HAND_GAIN, -1, 1), y: within(l.y + c.dy * HAND_GAIN, -1, 1) }));
    };
    // The app lends its click, as a window can't fill the screen by itself
    const onMessage = (e: MessageEvent) => {
      if (e.origin === location.origin && e.data === "fullscreen") void document.documentElement.requestFullscreen().catch(() => undefined);
    };
    window.addEventListener("message", onMessage);
    const stop = followPc(setState, onCommand);
    return () => {
      window.removeEventListener("message", onMessage);
      stop();
    };
  }, []);
  const { game, setup } = state;
  // Wherever the hand takes it, and whatever it shows, the panel stays on the screen
  useLayoutEffect(() => {
    const box = placeRef.current?.getBoundingClientRect();
    if (!box || (look.x === 0 && look.y === 0)) return;
    const dx = backInside(box.left, box.right, window.innerWidth);
    const dy = backInside(box.top, box.bottom, window.innerHeight);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) setLookState((l) => ({ ...l, x: l.x + dx / window.innerWidth, y: l.y + dy / window.innerHeight }));
  }, [look, game, setup]);
  return (
    <main className={`panel ${look.side}`} style={{ "--size": look.size / 100 } as CSSProperties}>
      <div ref={placeRef} className={`place${held ? " held" : ""}`} style={{ transform: `translate(${look.x * 100}vw, ${look.y * 100}vh)` }}>
        {game ? (
          <Game game={game} board={look.board} stale={!state.phone} hub={state.hub} boardSeen={state.boardSeen} />
        ) : setup && state.phone ? (
          <Setup setup={setup} />
        ) : (
          <Waiting state={state} />
        )}
      </div>
      {sign && (
        <div className="sign" role="status">
          <span>👍 {sign.label}</span>
          <progress max={1} value={sign.progress} />
        </div>
      )}
      <Controls look={look} setLook={setLook} awake={awake} />
    </main>
  );
}

function Waiting({ state }: { state: PanelState }) {
  return (
    <div className="waiting">
      <h1>Chess Alive</h1>
      <p>
        {ON_PC
          ? state.phone
            ? "Scegli una partita sullo schermo del PC"
            : "Apri Chess Alive sullo schermo del PC"
          : !state.hub
            ? "Cerco il PC…"
            : state.phone
              ? "Inizia una partita sull'iPhone"
              : "Apri Chess Alive sull'iPhone con il codice che vedi sul PC"}
      </p>
    </div>
  );
}

/** Before the game: whether the board is seen well, and how to start. */
function Setup({ setup }: { setup: PanelSetup }) {
  return (
    <div className="view">
      <div className="text">
        <section className={`now ${setup.tone === "ok" ? "act" : setup.tone === "warn" ? "alert" : "turn"}`}>
          <h1>{setup.title}</h1>
          <ul>
            {setup.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      </div>
      <BoardDiagram fen={setup.fen} orientation={setup.orientation} marked={setup.marked} />
    </div>
  );
}

function Game({ game, board, stale, hub, boardSeen }: { game: GameSnapshot; board: boolean; stale: boolean; hub: boolean; boardSeen: boolean }) {
  const view = panelView(game);
  const bottom: Color = game.userColor ?? "white";
  const top: Color = bottom === "white" ? "black" : "white";
  return (
    <div className={`view${stale ? " stale" : ""}`}>
      <div className="text">
        <Player game={game} color={top} />
        <section className={`now ${view.tone}`}>
          {view.label && <p className="label">{view.label}</p>}
          <h1>{view.title}</h1>
          {view.steps.length > 0 && (
            <ol className={view.steps.length === 1 ? "single" : ""}>
              {view.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          )}
        </section>
        {view.warning && (
          <section className="warning">
            <h2>{view.warning.title}</h2>
            {view.warning.lines.map((l) => (
              <p key={l}>{l}</p>
            ))}
          </section>
        )}
        {stale && (
          <section className="warning">
            <h2>{ON_PC ? "L'app sul PC è chiusa" : hub ? "iPhone scollegato" : "PC scollegato"}</h2>
            <p>Questa è l'ultima posizione ricevuta</p>
          </section>
        )}
        {!boardSeen && !stale && !view.warning && game.phase !== "over" && <p className="unseen">Non vedo la scacchiera: guardala un momento</p>}
        {boardSeen && !view.warning && !stale && (
          <ul className="moves">
            {lastMoves(game).map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        <Player game={game} color={bottom} />
      </div>
      {board && (
        <BoardDiagram
          fen={game.correcting?.fen ?? game.fen}
          orientation={bottom}
          pending={game.correcting ? null : game.pending}
          lastMove={game.correcting ? null : game.lastMove}
          marked={game.correcting ? [] : game.mismatch.map((d) => d.square)}
          checkSquare={game.checkSquare}
        />
      )}
    </div>
  );
}

function Player({ game, color }: { game: GameSnapshot; color: Color }) {
  const { clocks } = game;
  const running = clocks?.running === color && game.phase !== "over";
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [running]);
  const name = game.userColor === null ? (color === "white" ? "Bianco" : "Nero") : color === game.userColor ? "Tu" : game.opponentName;
  const left = clocks && clocks[color] - (running ? Date.now() - clocks.at : 0);
  return (
    <p className={`player${game.turn === color && game.phase !== "over" ? " turn" : ""}`}>
      <span>{name}</span>
      {left !== null && <span className={`clock${running ? " running" : ""}${left < 30000 ? " low" : ""}`}>{formatClock(left)}</span>}
    </p>
  );
}

/** Keeps the screen on, where the browser allows it. */
function useAwake(): boolean {
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let left = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const got = (await navigator.wakeLock?.request("screen").catch(() => null)) ?? null;
      if (left) {
        void got?.release();
        return;
      }
      lock = got;
      setAwake(got !== null);
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    document.addEventListener("pointerup", ask, { once: true }); // some browsers want a tap first
    return () => {
      left = true;
      document.removeEventListener("visibilitychange", ask);
      document.removeEventListener("pointerup", ask);
      void lock?.release();
    };
  }, []);
  return awake;
}

const SIDES = [
  ["left", "Sinistra"],
  ["center", "Centro"],
  ["right", "Destra"]
] as const;

/** Appear at a tap or when the mouse moves, then go away. */
function Controls({ look, setLook, awake }: { look: Look; setLook: (l: Partial<Look>) => void; awake: boolean }) {
  const [shown, setShown] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback(() => {
    setShown(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setShown(false), 6000);
  }, []);
  useEffect(() => {
    show();
    const events = ["pointerdown", "pointermove", "keydown"] as const;
    for (const e of events) window.addEventListener(e, show);
    return () => {
      for (const e of events) window.removeEventListener(e, show);
      clearTimeout(timer.current);
    };
  }, [show]);
  const fullScreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    await document.documentElement.requestFullscreen().catch(() => undefined);
    await (screen.orientation as { lock?: (o: string) => Promise<void> }).lock?.("landscape").catch(() => undefined);
  };
  return (
    <nav className={shown ? "" : "hidden"} inert={!shown}>
      <button onClick={() => void fullScreen()}>Schermo intero</button>
      <button onClick={() => setLook({ size: Math.max(MIN_SIZE, look.size - 10) })} aria-label="Più piccolo">
        A−
      </button>
      <button onClick={() => setLook({ size: Math.min(MAX_SIZE, look.size + 10) })} aria-label="Più grande">
        A+
      </button>
      {SIDES.map(([side, label]) => (
        <button key={side} className={look.side === side ? "on" : ""} onClick={() => setLook({ side, x: 0, y: 0 })}>
          {label}
        </button>
      ))}
      <button className={look.board ? "on" : ""} onClick={() => setLook({ board: !look.board })}>
        Scacchiera
      </button>
      {!awake && <span>Lo schermo può spegnersi: allunga il tempo nelle impostazioni {ON_PC ? "di Windows" : "del telefono"}</span>}
    </nav>
  );
}
