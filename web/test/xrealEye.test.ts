import { describe, expect, it } from "vitest";
import { cameraFrame, cameraWord, colourOn, parseReply, readFrame } from "../src/io/xrealEye";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const bytes = (h: string) => new Uint8Array(Buffer.from(h, "hex"));

// The expected texts were made with a separate program (Python, zlib), following the published format
describe("messages for the glasses", () => {
  it("are the published ones, padded to 1024 bytes", () => {
    expect(readFrame(7)).toHaveLength(1024);
    expect(hex(readFrame(7).slice(0, 22))).toBe("fdf5be45fe11000700000000000000d2000000000000");
    expect(hex(cameraFrame(8, true).slice(0, 26))).toBe("fd8cdc786d15000800000000000000d300000000000000500100");
    expect(hex(cameraFrame(9, false).slice(0, 26))).toBe("fd042f5e0f15000900000000000000d300000000000000a00100");
    expect(cameraFrame(8, true).slice(26).every((b) => b === 0)).toBe(true);
  });

  it("touch only the two cameras", () => {
    const allowed = (3 << 12) | (3 << 14) | (3 << 16);
    for (const on of [true, false]) expect(cameraWord(on) & ~allowed).toBe(0);
  });
});

describe("answers of the glasses", () => {
  const good = "fd23891a1116000700000000000000d20000000000000055900200";
  it("are read, also with something before them", () => {
    const reply = parseReply(bytes(`00${good}000000`));
    expect(reply).toMatchObject({ command: 0xd2, request: 7, status: 0 });
    const word = new DataView(reply!.payload.buffer).getUint32(0, true);
    expect(word).toBe(0x00029055);
    expect(colourOn(word)).toBe(true);
    expect(colourOn(0x0002a055)).toBe(false);
  });

  it("are refused when damaged or cut", () => {
    expect(parseReply(bytes(good.replace("5590", "5591")))).toBeNull();
    expect(parseReply(bytes(good.slice(0, 40)))).toBeNull();
    expect(parseReply(new Uint8Array(64))).toBeNull();
  });
});
