# Chess Alive

Gioca a scacchi su una scacchiera vera con la fotocamera del telefono. L'app:
- riconosce le tue mosse;
- mostra le mosse dell'avversario in realtà aumentata sulla scacchiera vera e le legge a voce;
- controlla che tu le abbia eseguite correttamente;
- registra la partita.

Avversari: Stockfish (sul telefono, anche offline), Lichess (un amico, un avversario a caso o il computer di Lichess), oppure solo registrazione di una partita tra due persone.

## Usarla sull'iPhone senza PC

L'app gira tutta sul telefono: riconoscimento, Stockfish, voce e partite salvate.

1. A ogni push su `main`, GitHub esegue i test e pubblica l'app su **https://filofab.github.io/Chess-Alive/** (`.github/workflows/pages.yml`). La prima volta va attivato in *Settings → Pages → Source: GitHub Actions*.
2. In alternativa: `cd web`, `npm install`, `npm run build`, e poi la cartella `web/dist` (circa 48 MB) su un sito statico HTTPS qualsiasi. HTTPS è obbligatorio per la fotocamera.
3. Sull'iPhone apri l'indirizzo in Safari, poi *Condividi → Aggiungi alla schermata Home*, e apri l'app dall'icona.
4. Aspetta che in fondo alla schermata compaia **Pronta ✓** (circa 35 MB, solo la prima volta). Da lì funziona anche senza internet; serve solo per Lichess.

Le partite salvate restano su quel telefono, e quelle di Safari sono separate da quelle dell'app installata. Le versioni nuove si installano da sole: valgono dopo aver chiuso e riaperto l'app.

## Usarla sull'iPhone dal PC (sviluppo)

1. Sul PC (stessa rete Wi-Fi dell'iPhone):

   ```
   cd web
   npm install
   npm run dev
   ```

2. Sull'iPhone apri in Safari l'indirizzo **Network** che compare, ad esempio `https://<IP del PC>:5173`. Il certificato è self-signed: tocca *Mostra dettagli → visita questo sito web* e consenti la fotocamera.
3. Orienta la scacchiera: il Bianco deve avere una casa **chiara** nell'angolo in basso a destra. Se è girata di 90° i pezzi vengono letti una casa più in là (l'app lo segnala).
4. Metti il telefono su un supporto, di lato o dalla tua parte, in alto e inclinato, con i 4 angoli della scacchiera inquadrati.
5. Scegli la partita e disponi i pezzi: la griglia sullo schermo deve combaciare con la scacchiera, senza case rosse. Poi tocca *Inizia la partita*.

### Durante la partita
- La mossa dell'avversario appare come una freccia verde sulla scacchiera.
- Il pezzo da togliere è segnato con una X rossa; nell'arrocco c'è una freccia blu per la torre.
- La esegui a mano e l'app si accorge da sola quando è fatta.
- Se qualcosa sulla scacchiera resta sbagliato, le case diventano rosse. Se invece sbaglia la fotocamera, *Elimina errori* esclude quelle case finché una mossa non le tocca.
- La fotocamera da usare si sceglie mentre prepari i pezzi, o durante la partita in *Fotocamera e allineamento AR*. L'app la ricorda.
- Con le frecce sotto la scacchiera virtuale, o toccando una mossa nell'elenco, rivedi le posizioni passate.
- La partita si salva a ogni mossa: la riprendi da *Partite in corso* nella schermata iniziale, dove puoi anche rinominarla o archiviarla (dall'archivio si riprende).
- Se il riconoscimento perde una mossa, con *Inserisci mossa a mano* tocchi le case direttamente sull'immagine.

### Lichess
- Crea un token personale con le spunte «Disputa partite a tavolino tramite API» (`board:play`, indispensabile) e «Leggi i giocatori seguiti» (`follow:read`, solo per l'elenco degli amici): il link in *Impostazioni* le attiva già. Il pulsante *?* accanto a Lichess spiega i passaggi.
- *Senza fretta* (da 1 a 14 giorni per mossa) si può uscire e riprendere quando si vuole; *Con orologio* il tempo corre anche fuori dall'app.
- Le partite finite mentre l'app è chiusa vanno in archivio alla prima apertura.
- Cercare un avversario a caso richiede cadenze rapid o più lente (es. 15+10); le sfide dirette e il computer di Lichess accettano anche il blitz.
- Contro persone l'app non mostra mai aiuti del motore.

## Hub sul PC (per gli occhiali XREAL)

Il hub riceve lo stato della partita dall'iPhone e lo inoltra ai display: il pannello negli occhiali e, più avanti, l'app Unity. Serve anche la web app, così l'iPhone ha pagina e WebSocket sulla stessa origine.

```
cd hub
npm install
npm run start:full   # compila la web app e avvia il hub
npm start            # solo il hub (usa l'ultima build di web/dist)
npm test
```

- `https://<PC>:8443` serve la web app, con `wss://<PC>:8443/ws` per l'iPhone.
- `ws://<PC>:8080/ws` è per i client senza HTTPS (Unity); `http://localhost:8080/status` mostra chi è collegato.
- Il certificato è self-signed e si rigenera da solo se cambiano gli indirizzi del PC. La prima volta, sul telefono, accetta l'avviso.
- In sviluppo (`npm run dev` in `web`), Vite inoltra `/ws` al hub sulla porta 8080: tieni acceso anche il hub.
- Il protocollo per i client è descritto in [shared/protocol.md](shared/protocol.md).

## Sviluppo

```
cd web
npm test          # test (regole, omografia AR, ciclo di gioco, lettura della scacchiera)
npm run dev:http  # HTTP semplice su http://localhost:5174 (la fotocamera funziona su localhost)
npm run build
```

- In *Impostazioni → File video* puoi provare l'app con un video registrato al posto della fotocamera.
- Senza fotocamera l'app ripiega sull'inserimento delle mosse dal diagramma 2D.

### Struttura

```
web/src/
  chess/rules.ts        mosse, case, SAN/UCI (sulle regole di @chesscam/recorder)
  game/session.ts       il ciclo di gioco (logica pura, testata): tua mossa -> avversario -> esecuzione a mano
  game/notation.ts      mosse in italiano, per lo schermo e la voce
  vision/vision.ts      fotocamera + riconoscitore ChessCam (play mode), angoli della scacchiera per la AR
  vision/boardRead.ts   probabilità per casa -> scacchiera, differenze rispetto alla posizione attesa
  ar/homography.ts      corrispondenza piano della scacchiera <-> immagine
  ar/overlay.ts         disegno AR (frecce, evidenziazioni, catture, arrocco, case sbagliate)
  vision/cameras.ts     elenco, nomi e apertura delle fotocamere del telefono
  vision/boardColours.ts  controlla che la scacchiera non sia girata di 90°
  storage/              impostazioni, archivio, partite in corso (localStorage)
  offline.ts            prepara l'uso senza internet (service worker: sw.template.js, generato da vite.config.ts)
  opponents/            Stockfish (worker WASM) e Lichess Board API
  io/                   voce, e MoveOutput: dove si annunciano le mosse (in futuro: hub XREAL, scacchiera robotica)
  ui/                   schermate
```

### Crediti e licenze

- Riconoscimento delle mosse: [@chesscam/recorder](https://github.com/Pbatch/ChessCamRecorder) (MIT) e il suo modello `chesscam-mobilenetv4` (MIT), scaricato da Hugging Face al primo uso.
- [Stockfish](https://github.com/nmrugg/stockfish.js) (GPL-3.0): se un giorno distribuirai l'app, il suo codice sorgente dovrà essere disponibile secondo la GPL.

## Tappe

1. **Solo iPhone** — questa cartella. Fatto: riconoscimento, AR sul telefono, Stockfish, Lichess, voce, archivio, partite da riprendere, uso senza PC.
2. **Occhiali XREAL, pannello fluttuante** — un hub Node sul PC inoltra lo stato della partita (fatto: `hub/`, relay su `/ws`). Una pagina `/panel` (sfondo nero, trasparente negli occhiali) gira sul Galaxy S22 o sul PC collegati agli XREAL One Pro.
3. **XREAL, AR ancorata sulla scacchiera vera** — app Unity con XREAL SDK 3.x sul S22 + XREAL Eye (6DoF). Prima si verifica che il S22 funzioni (non è nella lista dei telefoni testati), poi si allinea la scacchiera a mano.
4. **Allineamento automatico** con la camera XREAL Eye e marker ArUco.
5. In futuro: scacchiera che muove i pezzi con i magneti (tramite `MoveOutput`, via Wi-Fi).
