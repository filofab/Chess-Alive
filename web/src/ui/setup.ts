import type { Color } from "../chess/rules";
import type { LichessClient } from "../opponents/lichess";
import type { OngoingGame } from "../storage/ongoing";

/** What the home screen asks the play screen to start. */
export type GameSetup =
  | { kind: "computer"; level: number; color: Color; resume?: OngoingGame }
  | { kind: "record"; resume?: OngoingGame }
  | { kind: "lichess"; client: LichessClient; gameId: string; myId: string };
