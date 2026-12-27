import { useState } from "react";
import type { Pace } from "../opponents/lichess";
import type { Settings } from "../storage/settings";
import { ColorPicker } from "./ColorPicker";
import { FriendPicker } from "./FriendPicker";
import { LichessHeading } from "./LichessHeading";
import type { Lichess } from "./useLichess";

/** What Lichess accepts as days for each move. */
const DAYS = [1, 2, 3, 5, 7, 10, 14];

export function LichessSection({
  lichess,
  settings,
  set,
  onSettings
}: {
  lichess: Lichess;
  settings: Settings;
  set: (p: Partial<Settings>) => void;
  onSettings: () => void;
}) {
  const [aiLevel, setAiLevel] = useState(1);
  const { client, me, error, waiting } = lichess;
  if (!client) {
    return (
      <section className="card">
        <LichessHeading>Lichess (a distanza)</LichessHeading>
        <p className="hint">Per giocare online contro persone o contro il computer di Lichess serve un token personale.</p>
        <button onClick={onSettings}>Collega Lichess</button>
      </section>
    );
  }

  const byDays = settings.pace === "days";
  const pace: Pace = byDays ? { days: settings.days } : { limitSec: settings.minutes * 60, incrementSec: settings.increment };
  const color = settings.color;
  return (
    <section className="card">
      <LichessHeading>Lichess {me ? <small>· {me.username}</small> : null}</LichessHeading>
      {error && <p className="error">{error}</p>}
      {waiting ? (
        <div className="waiting">
          <p>{waiting}…</p>
          <button onClick={lichess.cancel}>Annulla</button>
        </div>
      ) : (
        me && (
          <>
            <div className="segmented">
              <button className={byDays ? "on" : ""} onClick={() => set({ pace: "days" })}>
                Senza fretta
              </button>
              <button className={byDays ? "" : "on"} onClick={() => set({ pace: "clock" })}>
                Con orologio
              </button>
            </div>
            {byDays ? (
              <>
                <label>
                  Tempo per ogni mossa
                  <select value={settings.days} onChange={(e) => set({ days: Number(e.target.value) })}>
                    {DAYS.map((d) => (
                      <option key={d} value={d}>
                        {d === 1 ? "1 giorno" : `${d} giorni`}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="hint">Puoi uscire e riprendere quando vuoi: basta fare ogni mossa entro questo tempo.</p>
              </>
            ) : (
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
                <p className="hint">Una partita con orologio non si può interrompere: il tempo corre anche se esci dall'app.</p>
              </>
            )}
            <ColorPicker value={color} onChange={(c) => set({ color: c })} />
            <div className="row">
              <label>
                Computer di Lichess
                <select value={aiLevel} onChange={(e) => setAiLevel(Number(e.target.value))}>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((l) => (
                    <option key={l} value={l}>
                      Livello {l}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => lichess.playAi(aiLevel, pace, color)}>Gioca</button>
            </div>
            <FriendPicker client={client} onChallenge={(name) => lichess.challenge(name, pace, color)} />
            {byDays ? (
              <p className="hint">Per giocare contro uno sconosciuto scegli «Con orologio».</p>
            ) : (
              <>
                <button onClick={() => lichess.seek(settings.minutes, settings.increment)}>Cerca un avversario</button>
                <p className="hint">
                  Cercare un avversario richiede almeno cadenza rapid (es. 10+5, 15+10). Le sfide agli amici e il computer accettano
                  anche il blitz.
                </p>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}
