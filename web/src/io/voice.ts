// Spoken announcements (Web Speech API), in Italian.
import { moveSpeech } from "../game/notation";
import type { MoveOutput } from "./moveOutput";

let voice: SpeechSynthesisVoice | null = null;

const pickVoice = () => {
  const voices = speechSynthesis.getVoices();
  voice = voices.find((v) => v.lang === "it-IT" && v.localService) ?? voices.find((v) => v.lang.startsWith("it")) ?? null;
};

if (typeof speechSynthesis !== "undefined") {
  pickVoice();
  speechSynthesis.addEventListener?.("voiceschanged", pickVoice);
}

export const speak = (text: string) => {
  if (typeof speechSynthesis === "undefined" || !text) {
    return;
  }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "it-IT";
  if (voice) {
    u.voice = voice;
  }
  u.rate = 1;
  speechSynthesis.speak(u);
};

/** iOS only lets a page speak after a tap: call this from a button handler once. */
export const unlockSpeech = () => {
  if (typeof speechSynthesis === "undefined") {
    return;
  }
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  speechSynthesis.speak(u);
};

export const voiceOutput = (enabled: () => boolean): MoveOutput => ({
  opponentMoved: (m) => enabled() && speak(moveSpeech(m)),
  doubt: (s) => enabled() && s.doubt !== null && speak(`Controlla la tua mossa: ho capito ${moveSpeech(s.doubt.move)}`),
  // Only while the opponent's move is being copied: when it's the player's turn, a wrong square may just be a move the
  // camera missed, which the screen offers to enter by hand
  mismatch: (s) =>
    enabled() &&
    s.mismatch.length > 0 &&
    s.phase === "opponentToExecute" &&
    speak(`Controlla la scacchiera: ${s.mismatch.map((d) => d.square).join(", ")}`),
  gameOver: (r) => {
    if (!enabled()) {
      return;
    }
    const who = r.winner === null ? "" : r.winner === "white" ? ". Vince il Bianco" : ". Vince il Nero";
    speak(`${r.reason}${who}`);
  }
});
