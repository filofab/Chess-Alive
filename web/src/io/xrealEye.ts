// Turns on the XREAL Eye, the camera of the One Pro glasses, as an ordinary webcam of the PC. XREAL only does it on
// Android; here the browser itself sends the glasses the same request (WebHID: Edge and Chrome on a computer).
//
// Unofficial. The message format was worked out by others: HaloneXR/halone and KiwiQuest/xreal-server (xreal-eye-rgb, MIT).
// The same channel also carries firmware updates, so this file can only build two messages: "which USB functions are
// on?" and "turn the two cameras on (or off)". Nothing else is ever sent.
import { crc32 } from "./crc32";

const VENDOR = 0x3318;
/** One Pro. Other models use other numbers, and some disconnect when asked: they are left alone. */
const PRODUCT = 0x0436;

const FRAME_BYTES = 1024;
const HEADER_BYTES = 22;
/** Bytes counted by the length field besides the payload. */
const COUNTED = 17;
const READ_USB = 0x00d2;
const WRITE_USB = 0x00d3;
/** Where each function's two bits are in the word (reading: 1 on, 2 off; writing: 0 leave as it is, 1 on, 2 off). */
const COLOUR = 12;
const GREY = 14;
const APPLY = 16;

/** The word that turns the two cameras on or off and leaves everything else as it is. */
export const cameraWord = (on: boolean): number => {
  const v = on ? 1 : 2;
  return (v << COLOUR) | (v << GREY) | (1 << APPLY);
};

const frame = (command: number, request: number, payload: Uint8Array): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(FRAME_BYTES);
  const view = new DataView(bytes.buffer);
  const length = COUNTED + payload.length;
  bytes[0] = 0xfd;
  view.setUint16(5, length, true);
  view.setUint32(7, request, true);
  view.setUint16(15, command, true);
  bytes.set(payload, HEADER_BYTES);
  view.setUint32(1, crc32(bytes.subarray(5, 5 + length)), true);
  return bytes;
};

export const readFrame = (request: number) => frame(READ_USB, request, new Uint8Array());

export const cameraFrame = (request: number, on: boolean) => {
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, cameraWord(on), true);
  return frame(WRITE_USB, request, payload);
};

export interface Reply {
  command: number;
  request: number;
  /** 0 = done. */
  status: number;
  payload: Uint8Array;
}

/** Reads an answer of the glasses; null if it isn't one, or is damaged. */
export const parseReply = (data: Uint8Array): Reply | null => {
  const start = data.indexOf(0xfd);
  if (start < 0 || data.length - start <= HEADER_BYTES) return null;
  const bytes = data.subarray(start);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = 5 + view.getUint16(5, true);
  if (end <= HEADER_BYTES || end > bytes.length || view.getUint32(1, true) !== crc32(bytes.subarray(5, end))) return null;
  return {
    command: view.getUint16(15, true),
    request: view.getUint32(7, true),
    status: bytes[HEADER_BYTES],
    payload: bytes.slice(HEADER_BYTES + 1, end)
  };
};

/** Whether the colour camera is on, from the word the glasses answer with. */
export const colourOn = (word: number): boolean => ((word >> COLOUR) & 3) === 1;

/** Whether this browser can talk to the glasses. */
export const canTurnOnEye = (): boolean => typeof navigator !== "undefined" && "hid" in navigator && window.isSecureContext;

const REPLY_MS = 2000;

/** Sends one message and waits for its answer. */
const ask = (device: HIDDevice, bytes: Uint8Array<ArrayBuffer>, command: number, request: number): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const done = (then: () => void) => {
      clearTimeout(timer);
      device.removeEventListener("inputreport", onReport);
      then();
    };
    const onReport = (e: HIDInputReportEvent) => {
      const reply = parseReply(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
      if (reply?.command !== command || reply.request !== request) return;
      done(() => (reply.status === 0 ? resolve(reply.payload) : reject(new Error(`gli occhiali hanno rifiutato la richiesta (${reply.status})`))));
    };
    const timer = setTimeout(() => done(() => reject(new Error("gli occhiali non rispondono"))), REPLY_MS);
    device.addEventListener("inputreport", onReport);
    device.sendReport(0, bytes).catch((e) => done(() => reject(e)));
  });

const word = (payload: Uint8Array) => new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, true);

/** The interface that takes messages: the one whose reports are as long as a frame. */
const takesFrames = (d: HIDDevice): boolean =>
  d.collections.some((c) => c.outputReports?.some((r) => (r.items ?? []).reduce((n, i) => n + (i.reportSize ?? 0) * (i.reportCount ?? 0), 0) >= FRAME_BYTES * 8));

/** The glasses' message channel. Asks the player to pick the glasses the first time (must follow a click). */
const channel = async (): Promise<HIDDevice> => {
  const ours = (d: HIDDevice) => d.vendorId === VENDOR && d.productId === PRODUCT;
  let devices = (await navigator.hid.getDevices()).filter(ours);
  if (devices.length === 0) {
    devices = (await navigator.hid.requestDevice({ filters: [{ vendorId: VENDOR, productId: PRODUCT }] })).filter(ours);
  }
  const device = devices.find(takesFrames) ?? devices[0];
  if (!device) throw new Error("non hai scelto gli occhiali nella finestra del browser");
  if (!device.opened) await device.open();
  return device;
};

let requests = Date.now() & 0xffff;

/**
 * Turns the Eye on or off. The glasses then disconnect and connect again by themselves (the picture goes off for a few
 * seconds). Returns false if there was nothing to change.
 */
export const switchEye = async (on: boolean): Promise<boolean> => {
  const device = await channel();
  try {
    const now = word(await ask(device, readFrame(++requests), READ_USB, requests));
    if (colourOn(now) === on) return false;
    await ask(device, cameraFrame(++requests, on), WRITE_USB, requests).catch((e) => {
      // They may disconnect before answering: whether it worked shows from the camera appearing
      if (device.opened) throw e;
    });
    return true;
  } finally {
    await device.close().catch(() => undefined);
  }
};
