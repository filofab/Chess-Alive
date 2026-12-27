import { HelpDialog } from "./HelpDialog";

/** Where the games are kept and who can see them. Opened by the "?" on the home screen, and once at the first start. */
export function PrivacyHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <HelpDialog title="Le tue partite le vedi solo tu" open={open} onClose={onClose}>
      <ul>
        <li>
          <b>Restano su questo telefono.</b> Chi apre lo stesso link trova l'app vuota e salva le proprie partite sul suo.
        </li>
        <li>
          <b>Le immagini della fotocamera</b> vengono analizzate qui: non sono inviate né salvate.
        </li>
        <li>
          <b>Escono solo se lo decidi tu:</b> con «Condividi PGN», con «Analizza su Lichess» o giocando su Lichess, dove le
          partite sono visibili sul loro sito.
        </li>
        <li>
          <b>Gli aggiornamenti non le toccano:</b> cambia solo l'app, partite e impostazioni restano.
        </li>
        <li>
          <b>Non c'è una copia di riserva.</b> Le partite si perdono se elimini l'app, cancelli i dati del browser o cambi
          telefono: quelle finite puoi conservarle dall'archivio con «Condividi PGN».
        </li>
      </ul>
    </HelpDialog>
  );
}
