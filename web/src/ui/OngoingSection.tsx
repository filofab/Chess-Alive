import { useState } from "react";
import { type Color, positionAfter } from "../chess/rules";
import type { LichessOngoing } from "../opponents/lichess";
import { putAside } from "../storage/games";
import { renameTracked } from "../storage/lichessGames";
import { deleteOngoing, listOngoing, type OngoingGame, renameOngoing } from "../storage/ongoing";
import { BoardDiagram } from "./BoardDiagram";
import { GameName } from "./GameName";
import type { GameSetup } from "./setup";
import type { Lichess } from "./useLichess";

const sideIt = (c: Color) => (c === "white" ? "Bianco" : "Nero");

/** "2 giorni", "5 ore"… */
const timeLeft = (seconds: number) => {
  const units: [number, string, string][] = [
    [86400, "giorno", "giorni"],
    [3600, "ora", "ore"],
    [60, "minuto", "minuti"]
  ];
  for (const [size, one, many] of units) {
    const n = Math.floor(seconds / size);
    if (n > 0) return `${n} ${n === 1 ? one : many}`;
  }
  return "meno di un minuto";
};

/** What asks the play screen to go on with a saved game. */
export const resumeSetup = (g: OngoingGame): GameSetup =>
  g.kind === "computer" ? { kind: "computer", level: g.level!, color: g.color!, resume: g } : { kind: "record", resume: g };

/** Games to go on with: those saved on this phone, most recent first, and those on Lichess. */
export function OngoingSection({ lichess, onStart }: { lichess: Lichess; onStart: (setup: GameSetup) => void }) {
  const [games, setGames] = useState<OngoingGame[]>(listOngoing);
  const [error, setError] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const reload = () => setGames(listOngoing());
  return (
    <section className="card">
      <h2>Partite in corso</h2>
      {lichess.notice && (
        <p className="message" role="status">
          {lichess.notice}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {games.length + lichess.games.length === 0 && (
        <p className="hint">Nessuna partita da riprendere. Ogni partita si salva da sola a ogni mossa: tocca «Salva ed esci» e la ritrovi qui.</p>
      )}
      {lichess.games.map((g) => (
        <LichessGame
          key={g.gameId}
          game={g}
          name={lichess.nameOf(g.gameId)}
          onRename={(name) => {
            renameTracked({ id: g.gameId, color: g.color, opponent: g.opponent }, name);
            redraw((n) => n + 1);
          }}
          onResume={() => lichess.resume(g.gameId)}
        />
      ))}
      {games.map((g) => {
        const pos = positionAfter(g.startFen, g.moves);
        const turn = g.kind === "computer" && pos.turn === g.color ? "tocca a te" : `muove il ${sideIt(pos.turn)}`;
        return (
          <div key={g.id} className="ongoing">
            <BoardDiagram fen={pos.fen()} orientation={g.color ?? "white"} />
            <div>
              <GameName
                name={g.name}
                fallback={g.kind === "computer" ? `Stockfish livello ${g.level}` : "Partita registrata"}
                onRename={(name) => {
                  renameOngoing(g.id, name);
                  reload();
                }}
              >
                {(renameButton) => (
                  <>
                    <span className="hint">
                      {g.kind === "computer" ? `${g.name ? `Stockfish livello ${g.level} · ` : ""}Giochi con il ${sideIt(g.color!)} · ` : ""}
                      mossa {Math.floor(g.moves.length / 2) + 1}, {turn}
                    </span>
                    <span className="hint">
                      {new Date(g.updatedAt).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                    <div className="buttons">
                      <button className="primary" onClick={() => onStart(resumeSetup(g))}>
                        Riprendi
                      </button>
                      {renameButton}
                      <button
                        onClick={() => {
                          try {
                            putAside(g);
                            setError(null);
                          } catch {
                            setError("Non riesco ad archiviare la partita: la memoria del browser è piena.");
                          }
                          reload();
                        }}
                      >
                        Archivia
                      </button>
                      <button
                        className="danger"
                        onClick={() => {
                          if (confirm("Eliminare questa partita in corso?")) {
                            deleteOngoing(g.id);
                            reload();
                          }
                        }}
                      >
                        Elimina
                      </button>
                    </div>
                  </>
                )}
              </GameName>
            </div>
          </div>
        );
      })}
    </section>
  );
}

function LichessGame({
  game: g,
  name,
  onRename,
  onResume
}: {
  game: LichessOngoing;
  name: string | undefined;
  onRename: (name: string) => void;
  onResume: () => void;
}) {
  return (
    <div className="ongoing">
      <BoardDiagram fen={g.fen} orientation={g.color} />
      <div>
        <GameName name={name} fallback={g.opponent} onRename={onRename}>
          {(renameButton) => (
            <>
              <span className="hint">
                Lichess · {name ? `${g.opponent} · ` : ""}Giochi con il {sideIt(g.color)}
              </span>
              <span className={g.isMyTurn ? "ok" : "hint"}>
                {g.isMyTurn ? "Tocca a te" : "Tocca all'avversario"}
                {g.isMyTurn && !g.clocked && g.secondsLeft !== null ? `, hai ancora ${timeLeft(g.secondsLeft)}` : ""}
              </span>
              {g.clocked && <span className="warn">L'orologio sta correndo</span>}
              <div className="buttons">
                <button className="primary" onClick={onResume}>
                  Riprendi
                </button>
                {renameButton}
              </div>
            </>
          )}
        </GameName>
      </div>
    </div>
  );
}
