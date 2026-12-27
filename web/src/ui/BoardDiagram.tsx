import { Position } from "@chesscam/recorder";
import { boardLetters, type Color, type MoveInfo } from "../chess/rules";

// The filled glyphs for both sides (coloured by CSS), with U+FE0E so no browser draws them as emoji
const SHAPE: Record<string, string> = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
const glyph = (letter: string) => `${SHAPE[letter.toLowerCase()]}\uFE0E`;

interface Props {
  fen: string;
  orientation: Color;
  pending?: MoveInfo | null;
  lastMove?: MoveInfo | null;
  marked?: string[];
  selected?: string | null;
  checkSquare?: string | null;
  onSquareClick?: (square: string) => void;
}

/** A small 2D board: the position, the opponent's move to copy, wrong squares. Clickable for manual moves. */
export function BoardDiagram({ fen, orientation, pending, lastMove, marked = [], selected, checkSquare, onSquareClick }: Props) {
  const letters = boardLetters(Position.fromFen(fen));
  const files = orientation === "white" ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const ranks = orientation === "white" ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];
  const xy = (sq: string): [number, number] => {
    const f = "abcdefgh".indexOf(sq[0]);
    const r = Number(sq[1]) - 1;
    return [files.indexOf(f) + 0.5, ranks.indexOf(r) + 0.5];
  };
  const highlight = (sq: string): string | null => {
    if (marked.includes(sq)) return "rgba(255,60,60,0.75)";
    if (sq === selected) return "rgba(80,180,255,0.7)";
    if (pending && (sq === pending.from || sq === pending.to)) return "rgba(46,229,157,0.7)";
    if (sq === checkSquare) return "rgba(255,40,40,0.6)";
    if (!pending && lastMove && (sq === lastMove.from || sq === lastMove.to)) return "rgba(255,214,10,0.5)";
    return null;
  };
  const arrow = pending ? [xy(pending.from), xy(pending.to)] : null;
  return (
    <svg className="diagram" viewBox="0 0 8 8" role="img" aria-label="Scacchiera">
      {ranks.map((r, row) =>
        files.map((f, col) => {
          const sq = `${"abcdefgh"[f]}${r + 1}`;
          const light = (f + r) % 2 === 1;
          const hl = highlight(sq);
          const piece = letters[r * 8 + f];
          return (
            <g key={sq} onClick={onSquareClick ? () => onSquareClick(sq) : undefined} style={{ cursor: onSquareClick ? "pointer" : undefined }}>
              <rect x={col} y={row} width={1} height={1} fill={light ? "#f0d9b5" : "#b58863"} />
              {hl && <rect x={col} y={row} width={1} height={1} fill={hl} />}
              {piece && (
                <text x={col + 0.5} y={row + 0.56} fontSize={0.82} textAnchor="middle" dominantBaseline="middle" className={piece === piece.toUpperCase() ? "pw" : "pb"}>
                  {glyph(piece)}
                </text>
              )}
              {col === 0 && (
                <text x={0.06} y={row + 0.2} fontSize={0.18} className="coord">
                  {r + 1}
                </text>
              )}
              {row === 7 && (
                <text x={col + 0.84} y={7.95} fontSize={0.18} className="coord">
                  {"abcdefgh"[f]}
                </text>
              )}
            </g>
          );
        })
      )}
      {arrow && (
        <line
          x1={arrow[0][0]}
          y1={arrow[0][1]}
          x2={arrow[1][0]}
          y2={arrow[1][1]}
          stroke="rgba(20,160,100,0.9)"
          strokeWidth={0.15}
          strokeLinecap="round"
          markerEnd="url(#head)"
          pointerEvents="none"
        />
      )}
      <defs>
        <marker id="head" viewBox="0 0 4 4" refX={2} refY={2} markerWidth={2.4} markerHeight={2.4} orient="auto">
          <path d="M0,0 L4,2 L0,4 z" fill="rgba(20,160,100,0.9)" />
        </marker>
      </defs>
    </svg>
  );
}
