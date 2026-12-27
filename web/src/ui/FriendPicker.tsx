import { useEffect, useState } from "react";
import { type LichessClient, LichessError, type LichessPlayer } from "../opponents/lichess";

const MIN_TERM = 3; // what Lichess needs to suggest names

/** Friends (the players followed on Lichess), those connected first, and suggestions while typing any other name. */
export function FriendPicker({ client, onChallenge }: { client: LichessClient; onChallenge: (username: string) => void }) {
  const [friends, setFriends] = useState<LichessPlayer[] | null>(null);
  const [problem, setProblem] = useState<"permission" | "network" | null>(null);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<LichessPlayer[]>([]);
  const wanted = term.trim().toLowerCase();

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setInterval> | undefined;
    (async () => {
      const list = await client.following(abort.signal);
      const update = async () => {
        const online = await client.online(
          list.map((f) => f.id),
          abort.signal
        );
        setFriends(
          list
            .map((f) => ({ ...f, online: online.has(f.id) }))
            .sort((a, b) => Number(b.online) - Number(a.online) || b.seenAt - a.seenAt)
        );
      };
      setProblem(null);
      setFriends(list);
      if (list.length === 0) return;
      await update().catch(() => undefined);
      if (!abort.signal.aborted) timer = setInterval(() => void update().catch(() => undefined), 30000);
    })().catch((e: Error) => {
      if (!abort.signal.aborted) setProblem(e instanceof LichessError && e.status === 403 ? "permission" : "network");
    });
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [client]);

  useEffect(() => {
    setFound([]);
    if (wanted.length < MIN_TERM) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      client
        .searchPlayers(wanted, abort.signal)
        .then(setFound)
        .catch(() => undefined);
    }, 300);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [client, wanted]);

  const mine = (friends ?? []).filter((f) => f.name.toLowerCase().includes(wanted));
  const others = found.filter((f) => !mine.some((m) => m.id === f.id));
  const row = (f: LichessPlayer) => (
    <li key={f.id}>
      <span className={f.online ? "online" : ""}>
        {f.name}
        {f.online && <small> · connesso</small>}
      </span>
      <button className="small" onClick={() => onChallenge(f.name)} aria-label={`Sfida ${f.name}`}>
        Sfida
      </button>
    </li>
  );
  return (
    <div className="friends">
      <h3>Sfida un amico</h3>
      <input
        type="text"
        placeholder="Cerca per nome (bastano 3 lettere)"
        aria-label="Cerca un giocatore"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
      />
      {mine.length > 0 && <ul>{mine.map(row)}</ul>}
      {others.length > 0 && (
        <>
          <p className="hint">Altri giocatori</p>
          <ul>{others.map(row)}</ul>
        </>
      )}
      {!friends && !problem && <p className="hint">Carico i tuoi amici…</p>}
      {friends?.length === 0 && (
        <p className="hint">Qui compaiono i giocatori che segui su Lichess: per aggiungere un amico, apri il suo profilo e tocca «Segui».</p>
      )}
      {problem === "permission" && (
        <p className="hint">
          Per vedere qui i tuoi amici serve un token con anche la spunta «Leggi i giocatori seguiti»: tocca «?» qui sopra per
          rifarlo.
        </p>
      )}
      <p className="hint">Le sfide che ricevi compaiono in cima a questa schermata, mentre l'app è aperta.</p>
      {problem === "network" && <p className="hint">Non riesco a caricare i tuoi amici.</p>}
    </div>
  );
}
