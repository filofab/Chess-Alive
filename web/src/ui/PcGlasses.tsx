import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { fillScreen, openPanel, ownsPanel } from "../io/glassesScreen";
import { pcPanel } from "../io/pcPanel";
import { switchEye } from "../io/xrealEye";
import type { Settings } from "../storage/settings";
import { findGlassesCamera, isGlassesCamera } from "../vision/cameras";
import { HelpDialog } from "./HelpDialog";

export const usePanelOpen = () => useSyncExternalStore(pcPanel.subscribe, pcPanel.isOpen);

type Eye = "off" | "turningOn" | "on";

/** The glasses take a few seconds to come back as a camera. */
const APPEAR_MS = 20_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const reasonOf = (e: unknown): string =>
  (e as Error).name === "NotAllowedError" ? "il browser non ha il permesso di usare la fotocamera" : (e as Error).message;

/** Playing with the XREAL glasses plugged into this computer: their camera watches the board, they show the game. */
export function PcGlasses({ settings, set }: { settings: Settings; set: (patch: Partial<Settings>) => void }) {
  const [eye, setEye] = useState<Eye>("off");
  const [error, setError] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const panelOpen = usePanelOpen();

  useEffect(() => {
    const look = () =>
      void findGlassesCamera(false).then((camera) => setEye((now) => (camera ? "on" : now === "turningOn" ? now : "off")));
    look();
    navigator.mediaDevices?.addEventListener("devicechange", look);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", look);
  }, []);

  const turnOn = async () => {
    setError(null);
    setEye("turningOn");
    try {
      await switchEye(true);
      let camera = null;
      for (const end = Date.now() + APPEAR_MS; !camera && Date.now() < end; await wait(500)) {
        camera = await findGlassesCamera(true);
      }
      if (!camera) throw new Error("la fotocamera non è comparsa. Stacca e riattacca il cavo degli occhiali, poi riprova");
      set({ camera, videoSource: "camera", manualCorners: null });
      setEye("on");
    } catch (e) {
      setError(`Non riesco ad accendere la fotocamera: ${reasonOf(e)}.`);
      setEye("off");
    }
  };

  const turnOff = async () => {
    setError(null);
    try {
      await switchEye(false);
      setEye("off");
      if (settings.camera && isGlassesCamera(settings.camera.label)) set({ camera: null });
    } catch (e) {
      setError(`Non riesco a spegnere la fotocamera: ${reasonOf(e)}.`);
    }
  };

  const choose = useCallback(async () => {
    const camera = await findGlassesCamera(true).catch(() => null);
    if (camera) set({ camera, videoSource: "camera", manualCorners: null });
  }, [set]);

  const open = async () => {
    const where = await openPanel();
    setNote(
      where === "glasses"
        ? null
        : where === "blocked"
          ? "Il browser ha bloccato la finestra: consenti i popup per questa pagina e riprova."
          : "Non ho trovato lo schermo degli occhiali: premi Windows+P, scegli «Estendi» e riprova. Oppure trascina lì la finestra del pannello."
    );
  };

  const chosen = settings.camera !== null && isGlassesCamera(settings.camera.label);
  return (
    <section className="card">
      <div className="title">
        <h2>
          Occhiali XREAL <span className="beta">beta</span>
        </h2>
        <button className="help-button" onClick={() => setHelp(true)} aria-label="Come gioco con gli occhiali?">
          ?
        </button>
      </div>
      <p className="hint">One Pro con la fotocamera Eye, collegati a questo PC: gli occhiali guardano la scacchiera e mostrano la partita.</p>

      {eye === "on" ? (
        <>
          <p className="ok">1. Fotocamera degli occhiali accesa ✓</p>
          {!chosen && <button onClick={() => void choose()}>Usala per giocare</button>}
        </>
      ) : (
        <button className="primary" disabled={eye === "turningOn"} onClick={() => void turnOn()}>
          {eye === "turningOn" ? "Aspetto gli occhiali: lo schermo può spegnersi per qualche secondo…" : "1. Accendi la fotocamera degli occhiali"}
        </button>
      )}
      {error && <p className="error">{error}</p>}

      {panelOpen ? <p className="ok">2. Pannello aperto ✓</p> : <button onClick={() => void open()}>2. Apri il pannello negli occhiali</button>}
      {panelOpen && ownsPanel() && <button onClick={fillScreen}>Pannello a schermo intero</button>}
      {note && !panelOpen && <p className="warn">{note}</p>}
      {note && panelOpen && <p className="hint">{note}</p>}

      <label className="check">
        <input type="checkbox" checked={settings.gestures} onChange={(e) => set({ gestures: e.target.checked })} />
        Comandi con la mano
      </label>
      {eye === "on" && panelOpen && <p>3. Scegli una partita qui sotto.</p>}
      {eye === "on" && (
        <button className="small" onClick={() => void turnOff()}>
          Spegni la fotocamera degli occhiali
        </button>
      )}

      <HelpDialog title="Giocare con gli occhiali XREAL" open={help} onClose={() => setHelp(false)}>
        <p>
          Servono gli XREAL <b>One Pro</b> con la <b>Eye</b>, un PC Windows con una presa USB-C che trasmette il video, e Edge o
          Chrome. Il telefono non serve.
        </p>
        <h3>Come si fa</h3>
        <ol>
          <li>Collega gli occhiali al PC, premi Windows+P e scegli «Estendi».</li>
          <li>
            Tocca «Accendi la fotocamera», scegli gli occhiali nella finestra del browser e consenti la fotocamera. Il loro
            schermo può spegnersi per qualche secondo.
          </li>
          <li>Tocca «Apri il pannello» e lascia che il browser veda gli schermi, poi tocca «Pannello a schermo intero». Il nero negli occhiali è trasparente.</li>
          <li>Inizia una partita e guarda la scacchiera: devono vedersi i 4 angoli.</li>
        </ol>
        <p>Tieni questa finestra aperta sullo schermo del PC. Dopo ogni mossa guarda la scacchiera per un paio di secondi.</p>
        <h3>Con la mano, lontano dalla scacchiera</h3>
        <ul>
          <li>
            <b>Pollice e indice uniti</b> e fermi un attimo: prendi il pannello e lo sposti. Riaprili per lasciarlo.
          </li>
          <li>
            <b>Lo stesso con due mani:</b> allontanale per ingrandirlo, avvicinale per rimpicciolirlo.
          </li>
          <li>
            <b>Pollice in su</b> per un secondo: inizi la partita, o confermi che hai eseguito la mossa dell'avversario.
          </li>
        </ul>
        <h3>Non è una funzione ufficiale di XREAL</h3>
        <p>
          XREAL non prevede la Eye come fotocamera del PC. L'app chiede agli occhiali solo di accenderla e non cambia altro; la
          spegni con il pulsante in basso. Il metodo è stato provato da altri con un One Pro: un aggiornamento degli occhiali
          potrebbe farlo smettere di funzionare.
        </p>
        <p>Le immagini vengono analizzate su questo PC: non sono inviate né salvate.</p>
      </HelpDialog>
    </section>
  );
}
