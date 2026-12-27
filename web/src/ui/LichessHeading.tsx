import { type ReactNode, useState } from "react";
import { TOKEN_URL, TOKENS_URL } from "../opponents/lichess";
import { HelpDialog } from "./HelpDialog";

/** Title of a Lichess section, with a "?" that explains how to get the token and which box to tick. */
export function LichessHeading({ children }: { children: ReactNode }) {
  const [help, setHelp] = useState(false);
  return (
    <>
      <div className="title">
        <h2>{children}</h2>
        <button className="help-button" onClick={() => setHelp(true)} aria-label="Come collego Lichess?">
          ?
        </button>
      </div>
      <HelpDialog title="Come collegare Lichess" open={help} onClose={() => setHelp(false)}>
        <p>
          Serve un <b>token</b>: un codice che permette all'app di giocare con il tuo account Lichess senza conoscere la tua
          password.
        </p>
        {/* Labels as on Lichess's own page (translation/dest/oauthScope/it-IT.xml) */}
        <h3>L'unica spunta indispensabile</h3>
        <p className="scope on">
          <span aria-hidden="true">✓</span>
          <span>
            Disputa partite a tavolino tramite API <code>board:play</code>
          </span>
        </p>
        <p>
          Da sola basta per tutto: il computer di Lichess, le sfide a un amico, la ricerca di un avversario e l'analisi delle
          partite.
        </p>
        <h3>Da lasciare vuote: tutte le altre</h3>
        <p>
          Non servono e darebbero al token più poteri sul tuo account. Nemmeno queste, che sembrano utili:
        </p>
        <p className="scope">
          <span aria-hidden="true" />
          <span>
            Invia, accetta e rifiuta le sfide <code>challenge:write</code>
          </span>
        </p>
        <p className="scope">
          <span aria-hidden="true" />
          <span>
            Disputa partite tramite bot API <code>bot:play</code> (solo per gli account bot)
          </span>
        </p>
        <h3>Come si fa</h3>
        <ol>
          <li>
            Apri la{" "}
            <a href={TOKEN_URL} target="_blank" rel="noreferrer">
              pagina del token
            </a>{" "}
            e accedi a Lichess. La spunta giusta e il nome «Chess Alive» sono già inseriti.
          </li>
          <li>Controlla che ci sia solo quella spunta e tocca «Crea» in fondo.</li>
          <li>
            Copia subito il codice che inizia con <code>lip_</code>: Lichess lo mostra una volta sola.
          </li>
          <li>Incollalo nelle Impostazioni di Chess Alive, alla voce Lichess, e tocca «Salva e verifica».</li>
        </ol>
        <p>
          <b>Trattalo come una password:</b> non darlo a nessuno. L'app lo salva solo su questo telefono e lo usa solo con
          Lichess. Puoi eliminarlo quando vuoi dall'
          <a href={TOKENS_URL} target="_blank" rel="noreferrer">
            elenco dei tuoi token
          </a>
          .
        </p>
      </HelpDialog>
    </>
  );
}
