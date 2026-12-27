import type { LichessChallenge } from "../opponents/lichess";
import type { Lichess } from "./useLichess";

const describe = ({ pace, color, rated }: LichessChallenge): string => {
  const time = !pace
    ? "Senza limite di tempo"
    : "days" in pace
      ? `Senza fretta, ${pace.days === 1 ? "1 giorno" : `${pace.days} giorni`} per mossa`
      : `Con orologio, ${pace.limitSec % 60 === 0 ? pace.limitSec / 60 : (pace.limitSec / 60).toLocaleString("it-IT")}+${pace.incrementSec}`;
  const side = color ? `giochi con il ${color === "white" ? "Bianco" : "Nero"}` : "colore a caso";
  return `${time} · ${side} · ${rated ? "vale per il punteggio" : "amichevole"}`;
};

const OBSTACLE = {
  variant: "È una variante degli scacchi che qui non si può giocare.",
  speed: "È troppo veloce per una scacchiera vera."
};

/** Challenges received on Lichess, to accept or decline. Nothing is shown when there are none. */
export function ChallengesSection({ lichess }: { lichess: Lichess }) {
  const { challenges, answering, answer } = lichess;
  if (challenges.length === 0) return null;
  return (
    <section className="card challenges" role="status">
      <h2>{challenges.length === 1 ? "Hai ricevuto una sfida" : `Hai ricevuto ${challenges.length} sfide`}</h2>
      {challenges.map((c) => (
        <div key={c.id} className="challenge">
          <strong className="game-name">{c.from}</strong>
          <span className="hint">{describe(c)}</span>
          {c.obstacle && <span className="warn">{OBSTACLE[c.obstacle]}</span>}
          <div className="buttons">
            {!c.obstacle && (
              <button className="primary" disabled={answering !== null} onClick={() => answer(c, true)}>
                {answering === c.id ? "Un momento…" : "Accetta e gioca"}
              </button>
            )}
            <button disabled={answering !== null} onClick={() => answer(c, false)}>
              Rifiuta
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
