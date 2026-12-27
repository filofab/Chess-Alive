// A self-signed certificate for the hub's HTTPS, valid for localhost and the PC's LAN addresses. Phones accept it
// after a warning; it's regenerated when the PC's addresses change or it gets close to expiring.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { generate } from "selfsigned";

export interface Cert {
  key: string;
  cert: string;
}

/** The PC's IPv4 addresses (Wi-Fi, Ethernet, VPN), without loopback. */
export const lanAddresses = (): { name: string; address: string }[] =>
  Object.entries(networkInterfaces()).flatMap(([name, infos]) =>
    (infos ?? []).filter((i) => i.family === "IPv4" && !i.internal).map((i) => ({ name, address: i.address }))
  );

const DAY = 24 * 60 * 60 * 1000;

export const loadOrCreateCert = async (dir: string): Promise<Cert> => {
  const ips = ["127.0.0.1", ...lanAddresses().map((a) => a.address)].sort();
  const metaFile = join(dir, "meta.json");
  const keyFile = join(dir, "key.pem");
  const certFile = join(dir, "cert.pem");
  if (existsSync(metaFile) && existsSync(keyFile) && existsSync(certFile)) {
    try {
      const meta = JSON.parse(readFileSync(metaFile, "utf8")) as { ips: string[]; notAfter: number };
      const sameIps = JSON.stringify(meta.ips) === JSON.stringify(ips);
      if (sameIps && meta.notAfter - Date.now() > 30 * DAY) {
        return { key: readFileSync(keyFile, "utf8"), cert: readFileSync(certFile, "utf8") };
      }
    } catch {
      // regenerate
    }
  }
  const notBefore = new Date(Date.now() - DAY);
  // Apple refuses server certificates valid for more than 398 days
  const notAfter = new Date(Date.now() + 397 * DAY);
  const pems = await generate([{ name: "commonName", value: "Chess Alive hub" }], {
    keySize: 2048,
    algorithm: "sha256",
    notBeforeDate: notBefore,
    notAfterDate: notAfter,
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
      { name: "extKeyUsage", serverAuth: true },
      {
        name: "subjectAltName",
        altNames: [{ type: 2, value: "localhost" }, ...ips.map((ip) => ({ type: 7 as const, ip }))]
      }
    ]
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(keyFile, pems.private);
  writeFileSync(certFile, pems.cert);
  writeFileSync(metaFile, JSON.stringify({ ips, notAfter: notAfter.getTime() }, null, 2));
  return { key: pems.private, cert: pems.cert };
};
