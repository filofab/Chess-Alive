import { useState } from "react";
import { parsePgn, uciToSans } from "../chess/rules";
import { LichessClient } from "../opponents/lichess";
import { deleteGame, listGames, type SavedGame } from "../storage/games";
import type { Settings } from "../storage/settings";
import { GameReplay } from "./GameHistory";

export function Archive({ settings, onBack }: { settings: Settings; onBack: () => void }) {
  const [games, setGames] = useState<SavedGame[]>(listGames);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const share = async (g: SavedGame) => {
    if (navigator.share) {
      await navigator.share({ title: `${g.white} - ${g.black}`, text: g.pgn }).catch(() => undefined);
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
      {games.length === 0 && <p className="hint">Nessuna partita salvata. Le partite finite vengono salvate qui.</p>}
      {games.map((g) => (
        <section key={g.id} className="card">
          <div className="row spread" onClick={() => setOpen(open === g.id ? null : g.id)}>
            <div>
              <strong>
                {g.white} – {g.black}
              </strong>{" "}
              <span className="result">{g.result}</span>
              <div className="hint">
                {new Date(g.date).toLocaleString("it-IT")} · {g.moves} semimosse · {g.reason}
              </div>
            </div>
          </div>
          {open === g.id && (
            <>
              <Replay game={g} />
              <div className="row">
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
