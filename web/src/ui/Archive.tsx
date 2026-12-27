import { useState } from "react";
import { parsePgn, uciToSans } from "../chess/rules";
import { LichessClient } from "../opponents/lichess";
import { deleteGame, listGames, renameGame, type SavedGame, takeBack } from "../storage/games";
import type { Settings } from "../storage/settings";
import { GameReplay } from "./GameHistory";
import { GameName } from "./GameName";
import { resumeSetup } from "./OngoingSection";
import type { GameSetup } from "./setup";

export function Archive({
  settings,
  onStart,
  onBack
}: {
  settings: Settings;
  onStart: (setup: GameSetup) => void;
  onBack: () => void;
}) {
  const [games, setGames] = useState<SavedGame[]>(listGames);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const share = async (g: SavedGame) => {
    if (navigator.share) {
      await navigator.share({ title: g.name ?? `${g.white} - ${g.black}`, text: g.pgn }).catch(() => undefined);
    } else {
      await navigator.clipboard.writeText(g.pgn);
      setNote("PGN copiato negli appunti");
    }
  };

  const analyse = async (g: SavedGame) => {
    try {
      const url = await new LichessClient(settings.lichessToken).importPgn(g.pgn);
      window.open(url, "_blank");
    } catch (e) {
      setNote(`Lichess: ${(e as Error).message}`);
    }
  };

  return (
    <div className="page">
      <header className="row spread">
        <button className="small" onClick={onBack}>
          ← Indietro
        </button>
        <h1>Archivio</h1>
      </header>
      {note && <p className="message">{note}</p>}
      {games.length === 0 && <p className="hint">Nessuna partita salvata. Qui trovi le partite finite e quelle che metti da parte con «Archivia».</p>}
      {games.map((g) => (
        <section key={g.id} className="card">
          <div className="row spread" onClick={() => setOpen(open === g.id ? null : g.id)}>
            <div>
              <strong className="game-name">{g.name ?? `${g.white} – ${g.black}`}</strong>{" "}
              <span className="result">{g.resume ? "Da finire" : g.result}</span>
              <div className="hint">
                {g.name ? `${g.white} – ${g.black} · ` : ""}
                {new Date(g.date).toLocaleString("it-IT")} · {g.moves} semimosse{g.resume ? "" : ` · ${g.reason}`}
              </div>
            </div>
          </div>
          {open === g.id && (
            <>
              <Replay game={g} />
              <GameName
                name={g.name}
                fallback={`${g.white} – ${g.black}`}
                onRename={(name) => {
                  renameGame(g.id, name);
                  setGames(listGames());
                }}
              >
                {(renameButton) => (
                  <div className="buttons">
                    {g.resume && (
                      <button
                        className="primary"
                        onClick={() => {
                          const game = takeBack(g);
                          if (game) onStart(resumeSetup(game));
                          else setNote("Non riesco a riprendere la partita: la memoria del browser è piena.");
                        }}
                      >
                        Riprendi
                      </button>
                    )}
                    {renameButton}
                    <button onClick={() => void share(g)}>Condividi PGN</button>
                    <button onClick={() => void analyse(g)}>Analizza su Lichess</button>
                    <button
                      className="danger"
                      onClick={() => {
                        if (confirm("Eliminare questa partita?")) {
                          deleteGame(g.id);
                          setGames(listGames());
                        }
                      }}
                    >
                      Elimina
                    </button>
                  </div>
                )}
              </GameName>
            </>
          )}
        </section>
      ))}
    </div>
  );
}

/** The game on the virtual board, or its text if it can't be replayed. */
function Replay({ game }: { game: SavedGame }) {
  const parsed = parsePgn(game.pgn);
  if (!parsed) {
    return <pre className="pgn">{game.pgn}</pre>;
  }
  return <GameReplay {...parsed} sans={uciToSans(parsed.startFen, parsed.moves)} orientation={game.black === "Tu" ? "black" : "white"} />;
}
