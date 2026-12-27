# Protocollo del hub (v1)

Il contratto tra l'iPhone, il hub sul PC e i display (pannello negli occhiali, app Unity). Le definizioni esatte sono in [protocol.ts](protocol.ts) e [game.ts](game.ts).

## Connessione

- **WebSocket** su `/ws`, messaggi JSON in testo (niente binario), massimo 256 KB.
- `wss://<PC>:8443/ws` per l'iPhone e i browser: stessa origine della web app servita dal hub, quindi un solo certificato da accettare.
- `ws://<PC>:8080/ws` per i client che non si fidano del certificato self-signed (l'app Unity). In sviluppo Vite inoltra `/ws` qui.
- `POST /source?id=<casuale>&name=iPhone` è la strada usata dall'iPhone, perché Safari può rifiutare i WebSocket con un certificato self-signed. Il corpo è JSON (`Content-Type: application/json`): `state`, `idle` o `ping`. La risposta è `{ "peers": …, "hasState": true }`; con `hasState: false` il hub non ha la partita (è stato riavviato) e va rimandata. Chi tace per 10 secondi risulta scollegato.
- `GET /status` restituisce in JSON le stanze, chi è collegato e il numero di mosse.

## Ruoli e stanze

| Ruolo | Chi | Può inviare `state` |
|---|---|---|
| `source` | la web app sull'iPhone, unica autorità sulla partita | sì |
| `panel` | la pagina pannello negli occhiali o sul PC | no |
| `ar` | l'app Unity sul Galaxy S22 | no |

- Una **stanza** raggruppa una partita: lettere, cifre, `-`, `_`, al massimo 32 caratteri. La stanza predefinita è `casa`.
- Il hub ricorda l'**ultimo stato** di ogni stanza.

## Flusso

1. Il client apre il WebSocket e manda subito `hello`, entro 10 secondi; altrimenti il hub chiude con codice `4000`.
   In alternativa può mettere tutto nell'URL: `/ws?role=ar&room=casa&name=S22`.
2. Il hub risponde `welcome`. A un display manda poi subito l'ultimo `state`, oppure `noState` se non c'è ancora una partita.
3. La `source` manda `state` a ogni cambiamento. Il hub lo numera (`seq`) e lo inoltra a tutti gli altri nella stanza, non al mittente.
4. Quando qualcuno entra o esce, il hub manda `peers` a tutta la stanza: un display sa così se l'iPhone è collegato (`source: 0` = no).

### Client → hub

```json
{ "type": "hello", "role": "ar", "room": "casa", "name": "XREAL S22", "version": 1 }
{ "type": "state", "snapshot": { …GameSnapshot… } }
{ "type": "idle" }
{ "type": "requestState" }
{ "type": "ping", "t": 12345 }
```

### Hub → client

```json
{ "type": "welcome", "room": "casa", "role": "ar", "version": 1, "peers": { "source": 1, "panel": 0, "ar": 1 }, "at": 1798312211572 }
{ "type": "state", "snapshot": { …GameSnapshot… }, "seq": 7, "at": 1798312211572 }
{ "type": "noState" }
{ "type": "peers", "peers": { "source": 0, "panel": 1, "ar": 1 } }
{ "type": "pong", "t": 12345, "at": 1798312211572 }
{ "type": "error", "message": "only the source can send state" }
```

`idle` lo manda la `source` quando il giocatore lascia la partita: i display ricevono `noState`.

Un messaggio sbagliato riceve `error` ma la connessione resta aperta. Il hub manda un ping WebSocket ogni 15 secondi e chiude chi non risponde.

## GameSnapshot (i campi utili a un display)

| Campo | Significato |
|---|---|
| `phase` | `waitingUser` (tocca al giocatore), `opponentThinking`, `opponentToExecute` (copiare la mossa dell'avversario sulla scacchiera), `over` |
| `pending` | la mossa dell'avversario da eseguire a mano, o `null` (vedi MoveInfo) |
| `lastMove` | l'ultima mossa giocata |
| `mismatch` | case che restano sbagliate: `{ square, expected, seen }`, dove `expected`/`seen` sono lettere FEN (`"N"`, `"p"`) o `null` per vuota |
| `checkSquare` | casa del re sotto scacco, o `null` |
| `doubt` | mossa del giocatore che la fotocamera forse ha letto male: `{ move, reason, canCorrect }`, o `null`. Da mostrare come avviso |
| `correcting` | il giocatore sta correggendo una mossa: `{ fen, replacing }` (posizione prima della mossa, SAN sostituita), o `null`. In quel momento nascondere frecce e mossa da eseguire |
| `fen`, `moves` (UCI), `sans`, `turn`, `startFen` | la partita |
| `clocks` | `{ white, black }` in ms rimasti, `running` (colore o `null`) e `at` = `Date.now()` della lettura: l'iPhone li aggiorna a ogni invio, quindi un display può contare dal momento `at` del messaggio `state`, corretto con la differenza tra il proprio orologio e quello del hub (`at` di `welcome`) |
| `result` | `{ winner: "white" \| "black" \| null, reason }` a partita finita |
| `userColor`, `opponentName`, `mode` | chi gioca cosa; `mode` è `computer`, `lichess` o `record` |
| `evalCp` | valutazione del motore, **solo** contro il computer: mai nelle partite contro persone |

**MoveInfo** contiene:
- `from`, `to` (es. `"g8"`, `"f6"`), `uci`, `san`;
- `piece: { role, color }`;
- `captured?: { square, piece }`: la casa del pezzo da togliere, diversa da `to` nell'en passant;
- `castle?: { side, rookFrom, rookTo }`, `promotion?`;
- `check`, `mate`, `color`.

Coordinate per la AR: la casa `"e4"` sta in colonna `e` = 4 (da a = 0) e traversa 4. Nel piano della scacchiera, con a1 nell'angolo (0, 0) e h8 in (8, 8), il suo centro è (4,5 ; 3,5).
