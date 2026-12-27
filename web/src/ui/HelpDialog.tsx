import { type ReactNode, useEffect, useId, useRef } from "react";

/** An explanation in a pop-up: closes with its button, with Esc or with a tap outside. */
export function HelpDialog({
  title,
  open,
  onClose,
  footnote = "Puoi rileggerlo quando vuoi con il pulsante «?».",
  children
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  /** Under the closing button: how to open it again. */
  footnote?: string | null;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) {
      dialog.showModal();
      dialog.focus(); // or the browser focuses the first link, scrolling past the beginning of the text
      dialog.scrollTop = 0;
    }
    if (!open) dialog?.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="help"
      tabIndex={-1}
      aria-labelledby={titleId}
      onClose={onClose}
      // A tap outside the text (on the backdrop) closes it too
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div>
        <h2 id={titleId}>{title}</h2>
        {children}
        <button className="primary" onClick={onClose}>
          Ho capito
        </button>
        {footnote && <p className="hint">{footnote}</p>}
      </div>
    </dialog>
  );
}
