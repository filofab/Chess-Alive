// Looking back through a game on the virtual board: arrows under it, or a tap on a move in the list.
import { useEffect, useMemo, useRef, useState } from "react";
import { type Color, describeMove, type MoveInfo, positionAfter } from "../chess/rules";
import { BoardDiagram } from "./BoardDiagram";

export interface History {
  /** How many moves are played in the position shown. */
  ply: number;
  /** Whether an earlier position than the current one is shown. */
  past: boolean;
  total: number;
  fen: string;
  lastMove: MoveInfo | null;
  go: (ply: number) => void;
}

/** The position being looked at. A new move (or a corrected one) always brings back the current position. */
export const useHistory = (startFen: string, moves: string[]): History => {
  const game = moves.join(" ");
  const [view, setView] = useState<{ game: string; ply: number } | null>(null);
  const total = moves.length;
  const ply = view && view.game === game ? view.ply : total;
  const shown = useMemo(() => {
    const played = game ? game.split(" ").slice(0, ply) : [];
    return {
      fen: positionAfter(startFen, played).fen(),
      lastMove: ply > 0 ? describeMove(positionAfter(startFen, played.slice(0, -1)), played[ply - 1]) : null
    };
  }, [startFen, game, ply]);
  return {
    ply,
    past: ply < total,
    total,
    ...shown,
    go: (p) => setView({ game, ply: Math.min(Math.max(p, 0), total) })
  };
};

export function HistoryNav({ history }: { history: History }) {
  const { ply, total, go } = history;
  if (total === 0) return null;
  return (
    <div className="history-nav" role="group" aria-label="Cronologia delle mosse">
      <button onClick={() => go(0)} disabled={ply === 0} aria-label="Inizio della partita">
        ⏮&#xFE0E;
      </button>
      <button onClick={() => go(ply - 1)} disabled={ply === 0} aria-label="Mossa precedente">
        ◀&#xFE0E;
      </button>
      <span>
        {ply} / {total}
      </span>
      <button onClick={() => go(ply + 1)} disabled={ply === total} aria-label="Mossa successiva">
        ▶&#xFE0E;
      </button>
      <button onClick={() => go(total)} disabled={ply === total} aria-label="Posizione attuale">
        ⏭&#xFE0E;
      </button>
    </div>
  );
}

export function MoveList({ sans, startsWhite, history }: { sans: string[]; startsWhite: boolean; history: History }) {
  const ref = useRef<HTMLDivElement>(null);
  const { ply, go } = history;
  useEffect(() => {
    // Only the list scrolls, not the page
    const list = ref.current;
    const row = list?.querySelector<HTMLElement>("[aria-current]");
    if (list && row) {
      list.scrollTo({ top: row.offsetTop - list.offsetTop - list.clientHeight / 2 });
    } else {
      list?.scrollTo({ top: 0 });
    }
  }, [ply, sans.length]);
  const offset = startsWhite ? 0 : 1;
  const cell = (i: number) => {
    const n = i - offset; // index of the move in the game
    if (n < 0) return <span>…</span>;
    if (n >= sans.length) return <span />;
    return (
      <button className="move" aria-current={ply === n + 1 ? "true" : undefined} onClick={() => go(n + 1)}>
        {sans[n]}
      </button>
    );
  };
  return (
    <div className="moves" ref={ref}>
      {Array.from({ length: Math.ceil((sans.length + offset) / 2) }, (_, row) => (
        <div key={row} className="move-row">
          <span className="n">{row + 1}.</span>
          {cell(row * 2)}
          {cell(row * 2 + 1)}
        </div>
      ))}
    </div>
  );
}

/** A finished game to look through (archive). */
export function GameReplay({ startFen, moves, sans, orientation }: { startFen: string; moves: string[]; sans: string[]; orientation: Color }) {
  const history = useHistory(startFen, moves);
  return (
    <div className="replay">
      <BoardDiagram fen={history.fen} orientation={orientation} lastMove={history.lastMove} />
      <HistoryNav history={history} />
      <MoveList sans={sans} startsWhite={startFen.split(" ")[1] !== "b"} history={history} />
    </div>
  );
}
