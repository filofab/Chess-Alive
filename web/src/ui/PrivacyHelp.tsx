import { useEffect, useRef } from "react";

/** Where the games are kept and who can see them. Opened by the "?" on the home screen, and once at the first start. */
export function PrivacyHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open) dialog?.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="help"
      aria-labelledby="help-title"
      onClose={onClose}
      // A tap outside the text (on the backdrop) closes it too
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div>
        <h2 id="help-title">Le tue partite le vedi solo tu</h2>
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
            <b>Non c'è una copia di riserva.</b> Se elimini l'app o cambi telefono, le partite si perdono: quelle finite puoi
            conservarle dall'archivio con «Condividi PGN».
          </li>
        </ul>
        <button className="primary" onClick={onClose}>
          Ho capito
        </button>
        <p className="hint">Puoi rileggerlo quando vuoi con il pulsante «?».</p>
      </div>
    </dialog>
  );
}
