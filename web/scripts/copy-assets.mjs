// Copies runtime files that must be served as-is (not bundled) into public/vendor:
// - Stockfish (lite, single-threaded: works in Safari without cross-origin isolation)
// - LiteRT.js runtime used by @chesscam/recorder (lets the recorder work offline and multi-threaded)
// - MediaPipe runtime for the hand signs (only the beta publishes it: see vite.config.ts)
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "vendor");

const copies = [
  ["node_modules/stockfish/bin/stockfish-19-lite-single.js", "stockfish/stockfish.js"],
  ["node_modules/stockfish/bin/stockfish-19-lite-single.wasm", "stockfish/stockfish.wasm"],
  // Stockfish is GPL-3.0: its licence goes with it (linked in the settings)
  ["node_modules/stockfish/Copying.txt", "stockfish/LICENSE.txt"],
  ["node_modules/@litertjs/core/wasm", "litert"],
  ["node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js", "mediapipe/vision_wasm_internal.js"],
  ["node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm", "mediapipe/vision_wasm_internal.wasm"],
  ["node_modules/@mediapipe/tasks-vision/LICENSE", "mediapipe/LICENSE.txt"],
  ["node_modules/@mediapipe/tasks-vision/NOTICE", "mediapipe/NOTICE.txt"]
];

for (const [from, to] of copies) {
  const src = join(root, from);
  const dest = join(out, to);
  if (!existsSync(src)) {
    console.error(`missing ${from}: run npm install`);
    process.exit(1);
  }
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
}
console.log("vendor assets copied to public/vendor");
