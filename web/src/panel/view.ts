// What the panel says in each situation (pure logic, tested).
import { moveSteps, moveText, pieceName } from "../game/notation";
import type { GameSnapshot } from "../game/types";

export interface PanelView {
  /** Small text above the title. */
  label: string | null;
  title: string;
  steps: string[];
  /** "act": something to do on the board now. */
  tone: "act" | "turn" | "quiet";
  warning: { title: string; lines: string[] } | null;
}

const side = (c: "white" | "black") => (c === "white" ? "Bianco" : "Nero");
const MAX_SQUARES = 4;

const wrongSquare = ({ square, seen, expected }: GameSnapshot["mismatch"][number]): string => {
  const piece = (letter: string | null) => pieceName(letter).toLowerCase();
  if (!expected) return `${square}: vedo ${piece(seen)}, deve essere vuota`;
  return seen ? `${square}: vedo ${piece(seen)}, ci va ${piece(expected)}` : `${square}: manca ${piece(expected)}`;
};

export const panelView = (s: GameSnapshot): PanelView => {
  const view = (title: string, over: Partial<PanelView> = {}): PanelView => ({ label: null, title, steps: [], tone: "quiet", warning: null, ...over });
  if (s.correcting) {
    return view("Inserisci la mossa giusta", { label: `Correzione di ${s.correcting.replacing}`, steps: ["Tocca le due case sul telefono"], tone: "act" });
  }
  if (s.phase === "over") {
    return view(s.result?.reason ?? "Partita finita", {
      label: "Fine della partita",
      steps: s.result ? [s.result.winner ? `Vince il ${side(s.result.winner)}` : "Patta"] : []
    });
  }
  const warning = s.doubt
    ? { title: "Controlla la tua mossa", lines: [`Ho capito: ${moveText(s.doubt.move)}`, `Ma ${s.doubt.reason}`, "Rispondi sul telefono"] }
    : s.mismatch.length > 0
      ? {
          title: "Controlla la scacchiera",
          lines: [
            ...s.mismatch.slice(0, MAX_SQUARES).map((d) => wrongSquare(d)),
            ...(s.mismatch.length > MAX_SQUARES ? [`…e altre ${s.mismatch.length - MAX_SQUARES}`] : [])
          ]
        }
      : null;
  if (s.pending) {
    const steps = moveSteps(s.pending);
    return view(moveText(s.pending), {
      label: "Mossa dell'avversario",
      steps: steps.length > 1 ? steps : [], // a single step only repeats the title
      tone: "act",
      warning
    });
  }
  if (s.phase === "opponentThinking") {
    return view(`${s.opponentName} sta pensando…`, { warning });
  }
  const check = s.checkSquare ? "Il re è sotto scacco" : null;
  return view(s.mode === "record" ? `Muove il ${side(s.turn)}` : "Tocca a te", { tone: "turn", steps: check ? [check] : [], warning });
};

/** How far to move something that goes from `low` to `high` so that it stays within 0..size (or covers it, if larger). */
export const backInside = (low: number, high: number, size: number): number => {
  const fits = high - low <= size;
  if (fits ? low < 0 : low > 0) return -low;
  if (fits ? high > size : high < size) return size - high;
  return 0;
};

/** The last moves, numbered: "12. Cf3 d5". */
export const lastMoves = (s: GameSnapshot, count = 3): string[] => {
  const blackStarts = s.startFen.split(" ")[1] === "b" ? 1 : 0;
  const plies = [...Array<string>(blackStarts).fill("…"), ...s.sans];
  const rows: string[] = [];
  for (let i = 0; i < plies.length; i += 2) rows.push(`${i / 2 + 1}. ${plies.slice(i, i + 2).join("  ")}`);
  return rows.slice(-count);
};
