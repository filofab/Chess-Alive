import { useCallback, useEffect, useRef, useState } from "react";
import { type Color, positionAfter } from "../chess/rules";
import { LEVELS } from "../opponents/stockfish";
import { LichessClient, type LichessGameStart } from "../opponents/lichess";
import { deleteOngoing, listOngoing, type OngoingGame } from "../storage/ongoing";
import { isInstalled, type OfflineState, prepareOffline, watchUpdates } from "../offline";
import type { Settings } from "../storage/settings";
import { BoardDiagram } from "./BoardDiagram";
import { LichessHeading } from "./LichessHeading";
import { PrivacyHelp } from "./PrivacyHelp";
import type { GameSetup } from "./setup";

interface Props {
  settings: Settings;
  setSettings: (s: Settings) => void;
  onStart: (setup: GameSetup) => void;
  onArchive: () => void;
  onSettings: () => void;
}

const pickColor = (c: Settings["color"]): Color => (c === "random" ? (Math.random() < 0.5 ? "white" : "black") : c);

/** Whether the app is saved on the phone (published version only). */
function OfflineSection() {
  const [state, setState] = useState<OfflineState>("preparing");
  const prepare = useCallback(() => {
    setState("preparing");
    void prepareOffline().then(setState);
  }, []);
  useEffect(prepare, [prepare]);
  if (state === "unsupported") return null;
  return (
    <section className="card">
      <h2>Senza internet</h2>
      {state === "preparing" && <p className="hint">Salvo l'app sul telefono (circa 35 MB, solo la prima volta). Lasciala aperta…</p>}
      {state === "ready" && <p className="ok">Pronta ✓ Contro il computer funziona anche senza internet.</p>}
      {state === "failed" && (
        <>
          <p className="warn">Non sono riuscito a salvare tutto: per ora serve internet.</p>
          <button onClick={prepare}>Riprova</button>
        </>
      )}
      {!isInstalled() && (
        <p className="hint">
          Per averla come app: in Safari tocca Condividi, poi «Aggiungi alla schermata Home». Fallo prima di giocare: le partite
          salvate in Safari non passano all'app installata.
        </p>
      )}
    </section>
  );
}

/** Saved games in progress, most recent first. */
function OngoingSection({ onStart }: Pick<Props, "onStart">) {
  const [games, setGames] = useState<OngoingGame[]>(listOngoing);
  const resume = (g: OngoingGame) =>
    onStart(
      g.kind === "computer" ? { kind: "computer", level: g.level!, color: g.color!, resume: g } : { kind: "record", resume: g }
    );
  return (
    <section className="card">
      <h2>Partite in corso</h2>
      {games.length === 0 && (
        <p className="hint">Nessuna partita da riprendere. Ogni partita si salva da sola a ogni mossa: tocca «Salva ed esci» e la ritrovi qui.</p>
      )}
      {games.map((g) => {
        const pos = positionAfter(g.startFen, g.moves);
        const turn = g.kind === "computer" && pos.turn === g.color ? "tocca a te" : `muove il ${pos.turn === "white" ? "Bianco" : "Nero"}`;
        return (
          <div key={g.id} className="ongoing">
            <BoardDiagram fen={pos.fen()} orientation={g.color ?? "white"} />
            <div>
              <strong>{g.kind === "computer" ? `Stockfish livello ${g.level}` : "Partita registrata"}</strong>
              <span className="hint">
                {g.kind === "computer" ? `Giochi con il ${g.color === "white" ? "Bianco" : "Nero"} · ` : ""}
                mossa {Math.floor(g.moves.length / 2) + 1}, {turn}
              </span>
              <span className="hint">
                {new Date(g.updatedAt).toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" })}
              </span>
              <div className="row">
                <button className="primary" onClick={() => resume(g)}>
                  Riprendi
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    if (confirm("Eliminare questa partita in corso?")) {
                      deleteOngoing(g.id);
                      setGames(listOngoing());
                    }
                  }}
                >
                  Elimina
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function Home({ settings, setSettings, onStart, onArchive, onSettings }: Props) {
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
  const [help, setHelp] = useState(!settings.privacySeen);
  const closeHelp = () => {
    setHelp(false);
    if (!settings.privacySeen) set({ privacySeen: true });
  };
  const [update, setUpdate] = useState<(() => void) | null>(null);
  useEffect(() => watchUpdates((apply) => setUpdate(() => apply)), []);
  return (
    <div className="page">
      <header className="title">
        <div>
          <h1>Chess Alive</h1>
          <p>Scacchiera vera, fotocamera e realtà aumentata</p>
        </div>
        <button className="help-button" onClick={() => setHelp(true)} aria-label="Chi vede le mie partite?">
          ?
        </button>
      </header>
      <PrivacyHelp open={help} onClose={closeHelp} />

      {update && (
        <section className="card">
          <h2>È pronta una versione nuova</h2>
          <button className="primary" onClick={update}>
            Aggiorna adesso
          </button>
        </section>
      )}

      <OngoingSection onStart={onStart} />

      <section className="card">
        <h2>Contro il computer</h2>
        <label>
          Livello
          <select value={settings.level} onChange={(e) => set({ level: Number(e.target.value) })}>
            {LEVELS.map((l, i) => (
              <option key={l.label} value={i + 1}>
                {i + 1} — {l.label}
              </option>
            ))}
          </select>
        </label>
        <ColorPicker value={settings.color} onChange={(color) => set({ color })} />
        <button className="primary" onClick={() => onStart({ kind: "computer", level: settings.level, color: pickColor(settings.color) })}>
          Gioca contro Stockfish
        </button>
      </section>

      <LichessSection settings={settings} set={set} onStart={onStart} onSettings={onSettings} />

      <section className="card">
        <h2>Solo registrazione</h2>
        <p className="hint">Due giocatori sulla stessa scacchiera: l'app registra la partita.</p>
        <button onClick={() => onStart({ kind: "record" })}>Registra una partita</button>
      </section>

      <OfflineSection />

      <nav className="row">
        <button onClick={onArchive}>Archivio partite</button>
        <button onClick={onSettings}>Impostazioni</button>
      </nav>
      <p className="hint version">Versione {__BUILD__}</p>
    </div>
  );
}

function ColorPicker({ value, onChange }: { value: Settings["color"]; onChange: (c: Settings["color"]) => void }) {
  return (
    <div className="segmented">
      {(
        [
          ["white", "Bianco"],
          ["random", "Casuale"],
          ["black", "Nero"]
        ] as const
      ).map(([c, label]) => (
        <button key={c} className={value === c ? "on" : ""} onClick={() => onChange(c)}>
          {label}
        </button>
      ))}
    </div>
  );
}

function LichessSection({
  settings,
  set,
  onStart,
  onSettings
}: {
  settings: Settings;
  set: (p: Partial<Settings>) => void;
  onStart: (s: GameSetup) => void;
  onSettings: () => void;
}) {
  const [me, setMe] = useState<{ id: string; username: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ongoing, setOngoing] = useState<LichessGameStart[]>([]);
  const [waiting, setWaiting] = useState<string | null>(null);
  const [friend, setFriend] = useState("");
  const [aiLevel, setAiLevel] = useState(1);
  const waitingRef = useRef<string | null>(null);
  const seekAbort = useRef<AbortController | null>(null);
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;
  const client = settings.lichessToken ? new LichessClient(settings.lichessToken) : null;
  const token = settings.lichessToken;

  useEffect(() => {
    if (!token) {
      return;
    }
    const c = new LichessClient(token);
    const abort = new AbortController();
    let account: { id: string; username: string } | null = null;
    c.account()
      .then((a) => {
        account = a;
        setMe(a);
        setError(null);
        return c.streamEvents((e) => {
          if (e.type === "gameStart") {
            const g = e.game as Record<string, unknown>;
            const start: LichessGameStart = {
              gameId: String(g.gameId ?? g.id),
              color: g.color as Color,
              opponent: String((g.opponent as Record<string, unknown>)?.username ?? "?"),
              speed: String(g.speed ?? ""),
              isMyTurn: Boolean(g.isMyTurn)
            };
            if (waitingRef.current && account) {
              waitingRef.current = null;
              seekAbort.current?.abort();
              onStartRef.current({ kind: "lichess", client: c, gameId: start.gameId, myId: account.id });
              return;
            }
            setOngoing((list) => [...list.filter((x) => x.gameId !== start.gameId), start]);
          } else if (e.type === "gameFinish") {
            const g = e.game as Record<string, unknown>;
            setOngoing((list) => list.filter((x) => x.gameId !== String(g.gameId ?? g.id)));
          } else if (e.type === "challengeDeclined") {
            setWaiting(null);
            waitingRef.current = null;
            setError("Sfida rifiutata");
          }
        }, abort.signal);
      })
      .catch((e: Error) => {
        if (!abort.signal.aborted) {
          setError(`Lichess: ${e.message}`);
        }
      });
    return () => {
      abort.abort();
      seekAbort.current?.abort();
    };
  }, [token]);

  if (!client) {
    return (
      <section className="card">
        <LichessHeading>Lichess (a distanza)</LichessHeading>
        <p className="hint">Per giocare online contro persone o contro il computer di Lichess serve un token personale.</p>
        <button onClick={onSettings}>Collega Lichess</button>
      </section>
    );
  }

  const wait = (what: string) => {
    waitingRef.current = what;
    setWaiting(what);
    setError(null);
  };
  const fail = (e: Error) => {
    waitingRef.current = null;
    setWaiting(null);
    setError(e.message);
  };
  const limitSec = settings.minutes * 60;
  const color = settings.color;

  return (
    <section className="card">
      <LichessHeading>Lichess {me ? <small>· {me.username}</small> : null}</LichessHeading>
      {error && <p className="error">{error}</p>}
      {waiting ? (
        <div className="waiting">
          <p>{waiting}…</p>
          <button
            onClick={() => {
              seekAbort.current?.abort();
              waitingRef.current = null;
              setWaiting(null);
            }}
          >
            Annulla
          </button>
        </div>
      ) : (
        me && (
          <>
            <div className="row">
              <label>
                Minuti
                <input type="number" min={1} max={180} value={settings.minutes} onChange={(e) => set({ minutes: Number(e.target.value) })} />
              </label>
              <label>
                Incremento
                <input type="number" min={0} max={60} value={settings.increment} onChange={(e) => set({ increment: Number(e.target.value) })} />
              </label>
            </div>
            <ColorPicker value={settings.color} onChange={(c) => set({ color: c })} />
            <div className="row">
              <label>
                AI Lichess
                <select value={aiLevel} onChange={(e) => setAiLevel(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((l) => (
                    <option key={l} value={l}>
                      Livello {l}
                    </option>
                  ))}
                </select>
              </label>
              <button
                onClick={() => {
                  wait("Creo la partita contro l'AI");
                  client
                    .challengeAi({ level: aiLevel, limitSec, incrementSec: settings.increment, color })
                    .then((gameId) => {
                      waitingRef.current = null;
                      onStart({ kind: "lichess", client, gameId, myId: me.id });
                    })
                    .catch(fail);
                }}
              >
                Gioca
              </button>
            </div>
            <div className="row">
              <input placeholder="Nome utente dell'amico" value={friend} onChange={(e) => setFriend(e.target.value)} />
              <button
                disabled={!friend.trim()}
                onClick={() => {
                  wait(`Sfida inviata a ${friend.trim()}, aspetto che accetti`);
                  client
                    .challengeUser({ username: friend.trim(), limitSec, incrementSec: settings.increment, color, rated: false })
                    .catch(fail);
                }}
              >
                Sfida
              </button>
            </div>
            <button
              onClick={() => {
                wait(`Cerco un avversario (${settings.minutes}+${settings.increment})`);
                seekAbort.current = new AbortController();
                client
                  .seek({ minutes: settings.minutes, increment: settings.increment, rated: false }, seekAbort.current.signal)
                  .catch((e: Error) => {
                    if (e.name !== "AbortError" && waitingRef.current) fail(e);
                  });
              }}
            >
              Cerca un avversario
            </button>
            <p className="hint">Cercare un avversario richiede almeno cadenza rapid (es. 10+5, 15+10). Le sfide dirette e l'AI accettano anche il blitz.</p>
            {ongoing.length > 0 && (
              <>
                <h3>Partite in corso</h3>
                {ongoing.map((g) => (
                  <button key={g.gameId} onClick={() => onStart({ kind: "lichess", client, gameId: g.gameId, myId: me.id })}>
                    Riprendi contro {g.opponent} ({g.color === "white" ? "Bianco" : "Nero"}
                    {g.isMyTurn ? ", tocca a te" : ""})
                  </button>
                ))}
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
