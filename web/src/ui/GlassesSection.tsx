import { useSyncExternalStore } from "react";
import { BETA } from "../channel";
import { glasses } from "../io/glasses";
import { canTurnOnEye } from "../io/xrealEye";
import type { Settings } from "../storage/settings";
import { PcGlasses } from "./PcGlasses";

export const useGlasses = () => useSyncExternalStore(glasses.subscribe, glasses.status);

/** Whether the game will show in the XREAL glasses. */
export function GlassesSection({ settings, set }: { settings: Settings; set: (patch: Partial<Settings>) => void }) {
  const { hub, connected, displays } = useGlasses();
  if (!hub && !BETA && !import.meta.env.DEV) return null;
  if (!hub && canTurnOnEye()) return <PcGlasses settings={settings} set={set} />;
  return (
    <section className="card">
      <h2>
        Occhiali XREAL <span className="beta">beta</span>
      </h2>
      {!hub ? (
        <p className="hint">Per vedere la partita negli occhiali avvia «Occhiali XREAL» sul PC e inquadra il codice per l'iPhone che compare.</p>
      ) : !connected ? (
        <p className="warn">Il PC non risponde: controlla che «Occhiali XREAL» sia ancora aperto e che il telefono sia sullo stesso Wi-Fi.</p>
      ) : displays === 0 ? (
        <p>PC collegato ✓ Ora apri il pannello negli occhiali con il secondo codice.</p>
      ) : (
        <p className="ok">Occhiali collegati ✓ Inizia una partita: compare lì da sola.</p>
      )}
    </section>
  );
}
