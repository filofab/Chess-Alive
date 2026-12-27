import { useState } from "react";
import { isInstalled } from "../offline";
import { HelpDialog } from "./HelpDialog";

type Phone = "iphone" | "android";

/** Invites to put the app on the Home Screen, with the steps for iPhone and Android. Hidden once it is there. */
export function InstallSection() {
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState<Phone>(() => (/Android/i.test(navigator.userAgent) ? "android" : "iphone"));
  if (!import.meta.env.PROD || isInstalled()) return null;
  return (
    <section className="card">
      <h2>Mettila nella schermata Home</h2>
      <p className="hint">Si apre come un'app, a tutto schermo. Fallo prima di giocare, così le partite sono già al posto giusto.</p>
      <button onClick={() => setOpen(true)}>Mostrami come si fa</button>
      <HelpDialog title="Aggiungila alla schermata Home" open={open} onClose={() => setOpen(false)} footnote={null}>
        <div className="segmented">
          <button className={phone === "iphone" ? "on" : ""} aria-pressed={phone === "iphone"} onClick={() => setPhone("iphone")}>
            iPhone
          </button>
          <button className={phone === "android" ? "on" : ""} aria-pressed={phone === "android"} onClick={() => setPhone("android")}>
            Android
          </button>
        </div>
        {phone === "iphone" ? <IphoneSteps /> : <AndroidSteps />}
      </HelpDialog>
    </section>
  );
}

/** Labels as in Apple's guide: support.apple.com/it-it/guide/iphone/iphea86e5236/ios */
const IphoneSteps = () => (
  <>
    <ol>
      <li>
        Apri questa pagina in <b>Safari</b>. Se la vedi dentro un'altra app, ad esempio Instagram, aprila prima in Safari.
      </li>
      <li>
        Tocca i <b>tre puntini</b>, poi <b>Condividi</b>. Se vedi già il pulsante Condividi (un quadrato con la freccia in su),
        tocca quello.
      </li>
      <li>
        Scorri l'elenco e tocca <b>Aggiungi alla schermata Home</b>. Se non c'è, tocca «Modifica azioni» in fondo e aggiungila.
      </li>
      <li>
        Attiva <b>Apri come app web</b>, se compare, e tocca <b>Aggiungi</b>.
      </li>
      <li>
        Apri l'app dalla nuova icona e lasciala aperta finché leggi <b>Pronta ✓</b>.
      </li>
    </ol>
    <p>
      <b>Hai già giocato in Safari?</b> Quelle partite restano in Safari e non passano all'app. Quelle finite puoi conservarle
      dall'archivio con «Condividi PGN».
    </p>
    <p>
      <b>Perché conviene:</b> Safari può cancellare le partite di una pagina che non usi per 7 giorni. All'app nella schermata
      Home non succede.
    </p>
  </>
);

/** Labels as in Google's guide: support.google.com/chrome/answer/9658361 (older versions of Chrome use other names) */
const AndroidSteps = () => (
  <>
    <ol>
      <li>
        Apri questa pagina in <b>Chrome</b>. Se la vedi in un altro browser o dentro un'altra app, aprila prima in Chrome.
      </li>
      <li>
        Tocca i <b>tre puntini</b> a destra dell'indirizzo.
      </li>
      <li>
        Tocca <b>Installa e crea scorciatoia</b>. In alcune versioni si chiama «Aggiungi a schermata Home» o «Installa app».
      </li>
      <li>
        Tocca <b>Installa</b> e conferma.
      </li>
      <li>
        Apri l'app dalla nuova icona e lasciala aperta finché leggi <b>Pronta ✓</b>.
      </li>
    </ol>
    <p>
      <b>Hai già giocato in Chrome?</b> Ritrovi le stesse partite nell'app: usano la stessa memoria. Per questo, se cancelli i
      dati dei siti da Chrome, si cancellano anche quelle dell'app.
    </p>
    <p>
      <b>Su Android l'app non è ancora stata provata</b> su un telefono vero: qualcosa potrebbe non funzionare.
    </p>
  </>
);
