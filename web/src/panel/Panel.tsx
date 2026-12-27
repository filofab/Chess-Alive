import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { STORE } from "../channel";
import type { Color } from "../chess/rules";
import { formatClock } from "../game/notation";
import type { GameSnapshot } from "../game/types";
import { BoardDiagram } from "../ui/BoardDiagram";
import { followGame, type PanelState } from "./link";
import { lastMoves, panelView } from "./view";

interface Look {
  /** Percentage. */
  size: number;
  side: "left" | "center" | "right";
  board: boolean;
}

const KEY = `${STORE}:panel`;
const loadLook = (): Look => {
  const standard: Look = { size: 100, side: "center", board: true };
  try {
    return { ...standard, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return standard;
  }
};

/** Black is transparent in the glasses: only what is needed is drawn, and nothing is filled. */
export function Panel() {
  const [state, setState] = useState<PanelState>({ hub: false, phone: false, game: null });
  const [look, setLookState] = useState(loadLook);
  useEffect(() => followGame(setState), []);
  const awake = useAwake();
  const setLook = (patch: Partial<Look>) => {
    const next = { ...look, ...patch };
    setLookState(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // it just won't be remembered
    }
  };
  const { game } = state;
  return (
    <main className={`panel ${look.side}`} style={{ "--size": look.size / 100 } as CSSProperties}>
      {game ? <Game game={game} board={look.board} stale={!state.phone} hub={state.hub} /> : <Waiting state={state} />}
      <Controls look={look} setLook={setLook} awake={awake} />
    </main>
  );
}

function Waiting({ state }: { state: PanelState }) {
  return (
    <div className="waiting">
      <h1>Chess Alive</h1>
      <p>{!state.hub ? "Cerco il PC…" : state.phone ? "Inizia una partita sull'iPhone" : "Apri Chess Alive sull'iPhone con il codice che vedi sul PC"}</p>
    </div>
  );
}

function Game({ game, board, stale, hub }: { game: GameSnapshot; board: boolean; stale: boolean; hub: boolean }) {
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
            <h2>{hub ? "iPhone scollegato" : "PC scollegato"}</h2>
            <p>Questa è l'ultima posizione ricevuta</p>
          </section>
        )}
        {!view.warning && !stale && (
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
      <button onClick={() => setLook({ size: Math.max(60, look.size - 10) })} aria-label="Più piccolo">
        A−
      </button>
      <button onClick={() => setLook({ size: Math.min(150, look.size + 10) })} aria-label="Più grande">
        A+
      </button>
      {SIDES.map(([side, label]) => (
        <button key={side} className={look.side === side ? "on" : ""} onClick={() => setLook({ side })}>
          {label}
        </button>
      ))}
      <button className={look.board ? "on" : ""} onClick={() => setLook({ board: !look.board })}>
        Scacchiera
      </button>
      {!awake && <span>Lo schermo può spegnersi: allunga il tempo nelle impostazioni del telefono</span>}
    </nav>
  );
}
