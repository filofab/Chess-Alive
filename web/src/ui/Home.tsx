import { useCallback, useEffect, useState } from "react";
import { BETA } from "../channel";
import type { Color } from "../chess/rules";
import { LEVELS } from "../opponents/stockfish";
import { type OfflineState, prepareOffline, watchUpdates } from "../offline";
import type { Settings } from "../storage/settings";
import { ChallengesSection } from "./ChallengesSection";
import { ColorPicker } from "./ColorPicker";
import { GlassesSection, useGlasses } from "./GlassesSection";
import { canTurnOnEye } from "../io/xrealEye";
import { InstallSection } from "./InstallSection";
import { LichessSection } from "./LichessSection";
import { OngoingSection } from "./OngoingSection";
import { PrivacyHelp } from "./PrivacyHelp";
import type { GameSetup } from "./setup";
import { useLichess } from "./useLichess";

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
    </section>
  );
}

export function Home({ settings, setSettings, onStart, onArchive, onSettings }: Props) {
  const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
  const onHub = useGlasses().hub; // served by the PC: nothing to prepare for use without it
  const onPc = BETA && !onHub && canTurnOnEye(); // where the glasses can be used without a phone: they come first
  const glassesSection = <GlassesSection settings={settings} set={set} />;
  const lichess = useLichess(settings.lichessToken, onStart);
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
          <h1>
            Chess Alive {BETA && <span className="beta">beta</span>}
          </h1>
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
          <p className="hint">Le tue partite e le impostazioni restano.</p>
          <button className="primary" onClick={update}>
            Aggiorna adesso
          </button>
        </section>
      )}

      {!onHub && !onPc && <InstallSection />}
      {onPc && glassesSection}
      <ChallengesSection lichess={lichess} />
      <OngoingSection lichess={lichess} onStart={onStart} />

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

      <LichessSection lichess={lichess} settings={settings} set={set} onSettings={onSettings} />

      <section className="card">
        <h2>Solo registrazione</h2>
        <p className="hint">Due giocatori sulla stessa scacchiera: l'app registra la partita.</p>
        <button onClick={() => onStart({ kind: "record" })}>Registra una partita</button>
      </section>

      {!onPc && glassesSection}
      {!onHub && <OfflineSection />}

      <nav className="row">
        <button onClick={onArchive}>Archivio partite</button>
        <button onClick={onSettings}>Impostazioni</button>
      </nav>
      <p className="hint version">
        Versione {BETA ? "beta del " : ""}
        {__BUILD__}
      </p>
    </div>
  );
}
