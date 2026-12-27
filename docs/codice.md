# Il codice

| Cartella | Contenuto |
|---|---|
| `web/` | l'app per il telefono (Vite, React, TypeScript) |
| `hub/` | il server che inoltra la partita agli occhiali (Node) |
| `shared/` | i tipi e i messaggi comuni; il protocollo è in [protocol.md](../shared/protocol.md) |

## App (`web/`)

```
npm install
npm test
npm run dev        # HTTPS sulla rete locale, porta 5173: il certificato è self-signed
npm run dev:http   # http://localhost:5174, dove la fotocamera funziona senza certificato
npm run build
```

`test/savedData.test.ts` contiene i dati salvati dalla 1.0.0: ogni versione deve continuare a leggerli, perché un aggiornamento non faccia perdere le partite.

In *Impostazioni → File video* un video registrato prende il posto della fotocamera; senza fotocamera le mosse si inseriscono dal diagramma.

```
web/src/
  chess/rules.ts          mosse, case, SAN/UCI (sulle regole di @chesscam/recorder)
  game/session.ts         il ciclo di gioco: tua mossa -> avversario -> esecuzione a mano
  game/notation.ts        mosse in italiano, per lo schermo e la voce
  game/gestures.ts        i gesti: da mani a comandi
  vision/vision.ts        fotocamera e riconoscitore, angoli della scacchiera per la AR
  vision/boardRead.ts     lettura della scacchiera e differenze rispetto alla posizione attesa
  vision/boardColours.ts  controlla che la scacchiera non sia girata di 90°
  vision/cameras.ts       elenco, nomi e apertura delle fotocamere
  vision/hands.ts         le mani viste dagli occhiali (MediaPipe), per i gesti
  ar/                     corrispondenza scacchiera <-> immagine e disegno AR
  opponents/              Stockfish (worker WASM) e Lichess Board API
  storage/                impostazioni, partite in corso, archivio (localStorage)
  io/                     voce, invio agli occhiali (glasses.ts), e MoveOutput: dove si annunciano le mosse
  panel/                  il pannello per gli occhiali: una pagina a sé (panel.html), solo nella beta
  channel.ts              versione stabile o beta: ognuna ha nomi propri per ciò che salva
  offline.ts              uso senza internet (service worker: sw.template.js, completato da vite.config.ts)
  ui/                     schermate
```

## Occhiali collegati al PC

Tutto avviene nel browser (Edge o Chrome), senza hub:

- `io/xrealEye.ts` accende la Eye con WebHID. Può costruire solo due messaggi: leggere le funzioni USB e accendere o spegnere le due fotocamere. Sullo stesso canale passano gli aggiornamenti del firmware, quindi non va esteso.
- `io/glassesScreen.ts` apre `panel.html#pc` sullo schermo degli occhiali; `io/pcPanel.ts` gli passa la partita con un BroadcastChannel.
- La fotocamera si muove con la testa: `Vision.moving` segue la scacchiera da vicino, e `inferMoves` in `session.ts` ricava la mossa dalla posizione quando il riconoscitore non l'ha vista fare.

## Hub (`hub/`)

Riceve lo stato della partita dal telefono e lo inoltra ai display. Su Windows si avvia con `Occhiali XREAL.cmd`, che apre anche la pagina con i codici QR.

```
npm install
npm test
npm run start:full   # compila l'app (beta) e avvia il hub
npm start            # solo il hub, con l'ultima app compilata
```

- `http://localhost:8080/collega` mostra i codici QR per i telefoni e chi è collegato.
- `https://<PC>:8443` serve l'app per l'iPhone, `https://<PC>:8443/panel` il pannello (certificato self-signed).
- `ws://<PC>:8080/ws` è per i client senza HTTPS; `http://localhost:8080/status` mostra chi è collegato.
- Con `npm run dev` in `web/`, `/ws`, `/source` e `/status` vengono inoltrati al hub sulla porta 8080.
