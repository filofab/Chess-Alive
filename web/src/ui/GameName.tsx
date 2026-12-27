import { type ReactNode, useState } from "react";

/** The title of a game, which the player can change. `children` receives the button that starts the change. */
export function GameName({
  name,
  fallback,
  onRename,
  children
}: {
  name: string | undefined;
  /** What to call the game when it has no name. */
  fallback: string;
  /** With an empty text, the name is removed. */
  onRename: (name: string) => void;
  children: (renameButton: ReactNode) => ReactNode;
}) {
  const [text, setText] = useState<string | null>(null);
  if (text !== null) {
    return (
      <form
        className="rename"
        onSubmit={(e) => {
          e.preventDefault();
          onRename(text);
          setText(null);
        }}
      >
        <input
          autoFocus
          type="text"
          maxLength={60}
          aria-label="Nome della partita"
          placeholder={fallback}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="row">
          <button type="button" onClick={() => setText(null)}>
            Annulla
          </button>
          <button className="primary">Salva</button>
        </div>
      </form>
    );
  }
  return (
    <>
      <strong className="game-name">{name ?? fallback}</strong>
      {children(
        <button type="button" onClick={() => setText(name ?? "")}>
          Rinomina
        </button>
      )}
    </>
  );
}
