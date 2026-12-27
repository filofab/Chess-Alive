// Moves described in Italian, for the screen and for speech.
import type { MoveInfo, Role } from "../chess/rules";

export const ROLE_IT: Record<Role, string> = {
  pawn: "Pedone",
  knight: "Cavallo",
  bishop: "Alfiere",
  rook: "Torre",
  queen: "Donna",
  king: "Re"
};

// Letters spelled the way an Italian voice should say them
const LETTER_SPOKEN: Record<string, string> = {
  a: "a",
  b: "bi",
  c: "ci",
  d: "di",
  e: "e",
  f: "effe",
  g: "gi",
  h: "acca"
};

const spokenSquare = (sq: string) => `${LETTER_SPOKEN[sq[0]]} ${sq[1]}`;

const describe = (m: MoveInfo, sq: (s: string) => string): string => {
  let text: string;
  if (m.castle) {
    text = m.castle.side === "king" ? "Arrocco corto" : "Arrocco lungo";
  } else {
    const who = ROLE_IT[m.piece.role];
    if (m.captured) {
      const what = ROLE_IT[m.captured.piece.role].toLowerCase();
      text = m.enPassant
        ? `${who} da ${sq(m.from)} prende ${what} en passant in ${sq(m.to)}`
        : `${who} da ${sq(m.from)} prende ${what} in ${sq(m.to)}`;
    } else {
      text = `${who} da ${sq(m.from)} a ${sq(m.to)}`;
    }
    if (m.promotion) {
      text += `, promuove a ${ROLE_IT[m.promotion]}`;
    }
  }
  if (m.mate) {
    text += ", scacco matto";
  } else if (m.check) {
    text += ", scacco";
  }
  return text;
};

/** "Cavallo da g8 a f6, scacco" */
export const moveText = (m: MoveInfo): string => describe(m, (s) => s);

/** Same, with squares spelled for a speech synthesiser ("effe 6"). */
export const moveSpeech = (m: MoveInfo): string => describe(m, spokenSquare);

/** Step-by-step instructions for executing the move by hand. */
export const moveSteps = (m: MoveInfo): string[] => {
  const steps: string[] = [];
  if (m.captured) {
    steps.push(`Togli ${ROLE_IT[m.captured.piece.role].toLowerCase()} da ${m.captured.square}`);
  }
  steps.push(`Sposta ${ROLE_IT[m.piece.role].toLowerCase()} da ${m.from} a ${m.to}`);
  if (m.castle) {
    steps.push(`Sposta la torre da ${m.castle.rookFrom} a ${m.castle.rookTo}`);
  }
  if (m.promotion) {
    steps.push(`Sostituisci il pedone in ${m.to} con: ${ROLE_IT[m.promotion].toLowerCase()}`);
  }
  return steps;
};

/** "Donna nera" for a FEN letter, "vuota" for an empty square. */
export const pieceName = (letter: string | null): string => {
  if (!letter) return "vuota";
  const role = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" }[letter.toLowerCase()] as keyof typeof ROLE_IT;
  const ending = role === "queen" || role === "rook" ? "a" : "o"; // donna nera, torre bianca
  return `${ROLE_IT[role]} ${letter === letter.toUpperCase() ? "bianc" : "ner"}${ending}`;
};

/** "14:05" */
export const formatClock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
};
