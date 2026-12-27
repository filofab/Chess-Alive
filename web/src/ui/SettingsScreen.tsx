import { useState } from "react";
import { FRIENDS_SCOPE, LichessClient, PLAY_SCOPE, TOKEN_URL } from "../opponents/lichess";
import type { Settings } from "../storage/settings";
import { LichessHeading } from "./LichessHeading";

export function SettingsScreen({
  settings,
  setSettings,
  onBack
}: {
  settings: Settings;
  setSettings: (s: Settings) => void;
  onBack: () => void;
}) {
  const [token, setToken] = useState(settings.lichessToken);
  const [check, setCheck] = useState<string | null>(null);
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });

  const saveToken = async () => {
    const t = token.trim();
    if (!t) {
      set({ lichessToken: "" });
      setCheck("Token rimosso");
      return;
    }
    try {
      const client = new LichessClient(t);
      const me = await client.account();
      // If Lichess doesn't say what the token may do, accept it: playing will tell
      const scopes = await client.scopes().catch(() => null);
      if (scopes && !scopes.includes(PLAY_SCOPE)) {
        setCheck(
          `Il token è valido ma non permette di giocare: manca la spunta «Disputa partite a tavolino tramite API» (${PLAY_SCOPE}). Creane uno nuovo con quella.`
        );
        return;
      }
      set({ lichessToken: t });
      setCheck(
        `Collegato come ${me.username} ✓${
          scopes && !scopes.includes(FRIENDS_SCOPE) ? " Per l'elenco dei tuoi amici serve anche la spunta «Leggi i giocatori seguiti»." : ""
        }`
      );
    } catch (e) {
      setCheck(`Token non valido: ${(e as Error).message}`);
    }
  };

  return (
    <div className="page">
      <header className="row spread">
        <button className="small" onClick={onBack}>
          ← Indietro
        </button>
        <h1>Impostazioni</h1>
      </header>

      <section className="card">
        <LichessHeading>Lichess</LichessHeading>
        <p className="hint">
          <a href={TOKEN_URL} target="_blank" rel="noreferrer">
            Crea il token su lichess.org
          </a>{" "}
          con le spunte «Disputa partite a tavolino tramite API» (<code>board:play</code>, indispensabile) e «Leggi i giocatori
          seguiti» (<code>follow:read</code>, per l'elenco degli amici), poi incollalo qui. Resta salvato solo su questo
          dispositivo.
        </p>
        <input type="password" placeholder="lip_…" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <button onClick={() => void saveToken()}>Salva e verifica</button>
        {check && <p className="message">{check}</p>}
      </section>

      <section className="card">
        <h2>Durante la partita</h2>
        <label className="check">
          <input type="checkbox" checked={settings.voice} onChange={(e) => set({ voice: e.target.checked })} />
          Annuncia a voce le mosse dell'avversario
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.showGrid} onChange={(e) => set({ showGrid: e.target.checked })} />
          Mostra la griglia AR sulla scacchiera
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.showEval} onChange={(e) => set({ showEval: e.target.checked })} />
          Mostra la valutazione del motore (solo contro il computer)
        </label>
        <p className="hint">Nelle partite contro persone su Lichess l'app non mostra mai aiuti del motore.</p>
      </section>

      <section className="card">
        <h2>Immagine della scacchiera</h2>
        <div className="segmented">
          <button className={settings.videoSource === "camera" ? "on" : ""} onClick={() => set({ videoSource: "camera" })}>
            Fotocamera
          </button>
          <button className={settings.videoSource === "file" ? "on" : ""} onClick={() => set({ videoSource: "file" })}>
            File video (prova)
          </button>
        </div>
        <p className="hint">Con «File video» puoi provare l'app con un video registrato di una partita.</p>
        {settings.manualCorners && (
          <button onClick={() => set({ manualCorners: null })}>Cancella la calibrazione manuale degli angoli</button>
        )}
      </section>

      <section className="card">
        <h2>Crediti e licenze</h2>
        <p className="hint">
          Stockfish 19 (<a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noreferrer">codice sorgente</a>,{" "}
          <a href="./vendor/stockfish/LICENSE.txt" target="_blank" rel="noreferrer">
            GPL-3.0
          </a>
          ) · Riconoscimento{" "}
          <a href="https://github.com/Pbatch/ChessCamRecorder" target="_blank" rel="noreferrer">
            ChessCam Recorder
          </a>{" "}
          (MIT) · LiteRT.js e MediaPipe di Google (Apache-2.0)
        </p>
      </section>
    </div>
  );
}
