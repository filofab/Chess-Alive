// The page the PC shows to connect the phones: a QR code for the iPhone, one for the phone with the glasses, and who is
// connected.
import qrcode from "qrcode-generator";
import { DEFAULT_ROOM } from "../../shared/protocol.ts";
import { lanAddresses } from "./cert.ts";

export const CONNECT_PATH = "/collega";

/** Networks inside the PC (virtual machines, VPN…), which phones don't see. */
const VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Tailscale|ZeroTier|VPN|Bluetooth|TAP|Loopback/i;

/** The PC's addresses, those a phone at home most likely reaches first. */
export const phoneAddresses = (all = lanAddresses()): string[] => {
  const rank = (a: { name: string; address: string }) => (VIRTUAL.test(a.name) ? 2 : a.address.startsWith("169.254.") ? 3 : /wi-?fi|wlan/i.test(a.name) ? 0 : 1);
  return [...all].sort((a, b) => rank(a) - rank(b)).map((a) => a.address);
};

const qr = (text: string): string => {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  return code.createSvgTag({ cellSize: 4, margin: 12, scalable: true });
};

export const connectPage = (httpsPort: number | null, wantedIp: string | null): string => {
  const addresses = phoneAddresses();
  const ip = wantedIp && addresses.includes(wantedIp) ? wantedIp : addresses[0];
  const others = addresses.filter((a) => a !== ip);
  const base = `https://${ip}:${httpsPort}`;
  const body =
    !ip || !httpsPort
      ? `<p class="warn">Il PC non è collegato a nessuna rete. Collegalo al Wi-Fi di casa e ricarica questa pagina.</p>`
      : `<p>I telefoni devono essere sullo <b>stesso Wi-Fi</b> del PC. Lascia aperta la finestra nera: è lei che li mette in contatto.</p>
<div class="cards">
  <section>
    <h2>1. iPhone</h2>
    <div class="qr">${qr(`${base}/`)}</div>
    <p id="phone" class="state">Non collegato</p>
    <p>Inquadra il codice con la fotocamera dell'iPhone e apri il link in Safari.</p>
    <p class="hint">Safari avvisa che la connessione non è privata, perché l'indirizzo è quello di questo PC: tocca <b>Mostra dettagli</b> e poi <b>visita questo sito web</b>.</p>
    <p class="hint">${base}/</p>
  </section>
  <section>
    <h2>2. Occhiali XREAL</h2>
    <div class="qr">${qr(`${base}/panel`)}</div>
    <p id="panel" class="state">Non collegati</p>
    <p>Inquadra il codice con il telefono Android collegato agli occhiali e apri il link in Chrome.</p>
    <p class="hint">Se Chrome avvisa che la connessione non è privata, tocca <b>Avanzate</b> e poi <b>Procedi</b>.</p>
    <p class="hint">${base}/panel</p>
    <p><a href="/panel" target="_blank">Occhiali collegati al PC? Apri qui il pannello</a> e sposta la finestra sullo schermo degli occhiali.</p>
  </section>
  <section>
    <h2>3. Gioca</h2>
    <p>Inizia una partita sull'iPhone: negli occhiali compaiono la mossa dell'avversario, la scacchiera e gli orologi.</p>
    <p id="game" class="state">Nessuna partita</p>
  </section>
</div>
${others.length ? `<p class="hint">I telefoni non aprono la pagina? Prova con un altro indirizzo del PC: ${others.map((a) => `<a href="?ip=${a}">${a}</a>`).join(" · ")}</p>` : ""}`;
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chess Alive · collega i telefoni</title>
<style>
  body { margin: 0; padding: 2rem; background: #111; color: #f2f2f2; font: 1rem/1.45 system-ui, "Segoe UI", sans-serif; }
  main { max-width: 1050px; margin: 0 auto; }
  h1, h2 { margin: 0 0 .6rem; } a { color: #2ee59d; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 1rem; margin: 1.2rem 0; }
  section { background: #1c1c1e; border-radius: 16px; padding: 1.2rem; }
  .qr { background: #fff; border-radius: 12px; overflow: hidden; } .qr svg { display: block; width: 100%; height: auto; }
  .hint { color: #a0a0a5; font-size: .9rem; overflow-wrap: anywhere; } .warn { color: #ffcc4d; }
  .state { color: #ffcc4d; font-weight: 700; } .state.ok { color: #2ee59d; }
</style>
</head>
<body><main>
<h1>Chess Alive negli occhiali XREAL</h1>
${body}
</main>
<script>
  const show = (id, ok, yes, no) => { const e = document.getElementById(id); if (e) { e.className = "state" + (ok ? " ok" : ""); e.textContent = ok ? yes : no; } };
  const update = async () => {
    try {
      const status = await (await fetch("/status")).json();
      const room = status.rooms.find((r) => r.name === ${JSON.stringify(DEFAULT_ROOM)});
      show("phone", room?.peers.source > 0, "Collegato ✓", "Non collegato");
      show("panel", room?.peers.panel > 0, "Collegati ✓", "Non collegati");
      show("game", room?.moves != null, "Partita in corso ✓", "Nessuna partita");
    } catch {
      for (const id of ["phone", "panel", "game"]) show(id, false, "", "Il programma sul PC è stato chiuso");
    }
  };
  update(); setInterval(update, 2000);
</script>
</body></html>`;
};
