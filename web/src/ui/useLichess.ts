import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Color } from "../chess/rules";
import { type LichessChallenge, LichessClient, LichessError, type LichessOngoing, type Pace, receivedChallenge } from "../opponents/lichess";
import { archiveFinished, listTracked } from "../storage/lichessGames";
import type { GameSetup } from "./setup";

/** Something the player is waiting for: a friend's answer to a challenge with a clock, or an opponent. */
interface Wait {
  abort: AbortController;
  /** The challenge, whose id is also that of the game. */
  id?: string;
}

const explain = (e: Error) => (e instanceof LichessError ? `Lichess: ${e.message}` : "Lichess non è raggiungibile: serve internet.");

export type Lichess = ReturnType<typeof useLichess>;

/** The Lichess account while the home screen is open: games in progress, challenges, news. */
export function useLichess(token: string, onStart: (setup: GameSetup) => void) {
  const client = useMemo(() => (token ? new LichessClient(token) : null), [token]);
  const [me, setMe] = useState<{ id: string; username: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [games, setGames] = useState<LichessOngoing[]>([]);
  const [challenges, setChallenges] = useState<LichessChallenge[]>([]);
  /** The received challenge being accepted or declined. */
  const [answering, setAnswering] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  /** Raised to connect again. */
  const [round, setRound] = useState(0);
  const meRef = useRef(me);
  const gamesRef = useRef(games);
  const waitRef = useRef<Wait | null>(null);
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;

  const dropChallenge = (id: string) => setChallenges((list) => list.filter((c) => c.id !== id));

  const begin = useCallback(
    (gameId: string) => {
      const wait = waitRef.current;
      waitRef.current = null;
      setWaiting(null);
      wait?.abort.abort();
      // Opening another game: nobody must accept a challenge we no longer wait for
      if (wait?.id && wait.id !== gameId) void client?.cancelChallenge(wait.id).catch(() => undefined);
      if (client && meRef.current) onStartRef.current({ kind: "lichess", client, gameId, myId: meRef.current.id });
    },
    [client]
  );

  const cancel = useCallback(() => {
    const wait = waitRef.current;
    waitRef.current = null;
    setWaiting(null);
    wait?.abort.abort();
    if (wait?.id) void client?.cancelChallenge(wait.id).catch(() => undefined);
  }, [client]);

  useEffect(() => {
    setMe(null);
    setError(null);
    setNotice(null);
    setGames([]);
    setChallenges([]);
    meRef.current = null;
    gamesRef.current = [];
    return cancel; // leaving the home screen gives up waiting
  }, [cancel]);

  useEffect(() => {
    if (!client) return;
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      const list = await client.playing();
      if (abort.signal.aborted) return;
      gamesRef.current = list;
      setGames(list);
      const ended = await archiveFinished(
        client,
        list.map((g) => g.gameId)
      );
      if (ended.length > 0 && !abort.signal.aborted) {
        setNotice(ended.map((g) => `Partita finita: ${g.name ?? `${g.white} – ${g.black}`}, ${g.result} (${g.reason}). È nell'archivio.`).join(" "));
      }
    };
    const connect = async () => {
      const account = await client.account();
      if (abort.signal.aborted) return;
      meRef.current = account;
      setMe(account);
      await refresh();
      if (abort.signal.aborted) return;
      setError(null);
      setChallenges([]); // Lichess sends again those still open
      await client.streamEvents((e) => {
        const game = e.game as Record<string, unknown> | undefined;
        const id = String(game?.gameId ?? game?.id);
        if (e.type === "gameStart") {
          // Lichess also announces the games already going on when we connect
          if (gamesRef.current.some((g) => g.gameId === id)) return;
          const wait = waitRef.current;
          if (wait && (!wait.id || wait.id === id)) begin(id);
          else void refresh().catch(() => undefined);
        } else if (e.type === "gameFinish") {
          void refresh().catch(() => undefined);
        } else if (e.type === "challenge") {
          const received = receivedChallenge(e, account.id);
          if (received) setChallenges((list) => [...list.filter((c) => c.id !== received.id), received]);
        } else if (e.type === "challengeCanceled" || e.type === "challengeDeclined") {
          const received = receivedChallenge(e, account.id);
          if (received) {
            dropChallenge(received.id);
          } else if (e.type === "challengeDeclined") {
            const friend = ((e.challenge as Record<string, unknown>)?.destUser as Record<string, unknown>)?.name;
            setNotice(`${friend ?? "Il tuo avversario"} ha rifiutato la sfida.`);
          }
        }
      }, abort.signal);
    };
    connect()
      .catch((e: Error) => {
        if (abort.signal.aborted) return;
        setError(explain(e));
        if (e instanceof LichessError && e.status < 500 && e.status !== 429) return "refused";
      })
      .then((outcome) => {
        // The stream ended (server restart, network): connect again
        if (!abort.signal.aborted && outcome !== "refused") retry = setTimeout(() => setRound((r) => r + 1), 10000);
      });
    // Phones cut connections in the background
    const onVisible = () => document.visibilityState === "visible" && setRound((r) => r + 1);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      abort.abort();
      clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client, round, begin]);

  const start = (what: string): Wait => {
    const wait: Wait = { abort: new AbortController() };
    waitRef.current = wait;
    setWaiting(what);
    setError(null);
    setNotice(null);
    return wait;
  };
  const giveUp = (wait: Wait, message: string) => {
    if (waitRef.current !== wait) return; // cancelled or started meanwhile
    waitRef.current = null;
    setWaiting(null);
    setError(message);
  };

  const playAi = (level: number, pace: Pace, color: Color | "random") => {
    if (!client) return;
    const wait = start("Creo la partita contro il computer");
    client
      .challengeAi({ level, pace, color })
      .then((id) => waitRef.current === wait && begin(id))
      .catch((e: Error) => giveUp(wait, explain(e)));
  };

  const challenge = (username: string, pace: Pace, color: Color | "random") => {
    if (!client) return;
    if ("days" in pace) {
      setError(null);
      setNotice(null);
      client
        .challengeByDays({ username, days: pace.days, color })
        .then(() => setNotice(`Sfida inviata a ${username}. Quando accetta, la partita compare in «Partite in corso», anche se intanto chiudi l'app.`))
        .catch((e: Error) => setError(explain(e)));
      return;
    }
    const wait = start(`Sfida inviata a ${username}, aspetto che accetti`);
    client
      .challengeLive({ username, ...pace, color }, wait.abort.signal, (id) => {
        wait.id = id;
      })
      .then((answer) => {
        if (answer === "accepted" && wait.id && waitRef.current === wait) begin(wait.id);
        else giveUp(wait, answer === "declined" ? `${username} ha rifiutato la sfida.` : `La sfida a ${username} è scaduta.`);
      })
      .catch((e: Error) => giveUp(wait, explain(e)));
  };

  const seek = (minutes: number, increment: number) => {
    if (!client) return;
    const wait = start(`Cerco un avversario (${minutes}+${increment})`);
    client.seek({ minutes, increment, rated: false }, wait.abort.signal).catch((e: Error) => giveUp(wait, explain(e)));
  };

  /** Accepts or declines a received challenge. Accepting opens the game. */
  const answer = (challenge: LichessChallenge, accept: boolean) => {
    if (!client || answering) return;
    setAnswering(challenge.id);
    setError(null);
    const reason = challenge.obstacle === "variant" ? "variant" : challenge.obstacle === "speed" ? "tooFast" : "generic";
    (accept ? client.acceptChallenge(challenge.id) : client.declineChallenge(challenge.id, reason))
      .then(() => {
        dropChallenge(challenge.id);
        if (accept) begin(challenge.id);
      })
      .catch((e: Error) => {
        if (e instanceof LichessError && e.status === 404) {
          dropChallenge(challenge.id);
          if (accept) setNotice(`La sfida di ${challenge.from} non c'è più: è scaduta o è stata ritirata.`);
        } else {
          setError(explain(e));
        }
      })
      .finally(() => setAnswering(null));
  };

  const resume = (gameId: string) => begin(gameId);
  const nameOf = (gameId: string) => listTracked().find((g) => g.id === gameId)?.name;

  return { client, me, error, notice, games, challenges, answering, answer, waiting, cancel, playAi, challenge, seek, resume, nameOf };
}
