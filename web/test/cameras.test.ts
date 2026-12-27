import { afterEach, describe, expect, it, vi } from "vitest";
import { cameraName, listCameras, openCamera } from "../src/vision/cameras";

describe("cameraName", () => {
  it.each([
    ["Back Camera", "Principale (1×)"],
    ["Fotocamera posteriore", "Principale (1×)"],
    ["Back Ultra Wide Camera", "Ultra-grandangolo (0,5×)"],
    ["Fotocamera posteriore con ultra-grandangolo", "Ultra-grandangolo (0,5×)"],
    ["Back Telephoto Camera", "Teleobiettivo (zoom)"],
    ["Back Dual Wide Camera", "Automatica (Back Dual Wide Camera)"],
    ["Front Camera", "Anteriore (selfie)"],
    ["Fotocamera anteriore", "Anteriore (selfie)"],
    ["Logitech C920", "Logitech C920"]
  ])("%s -> %s", (label, name) => expect(cameraName(label)).toBe(name));
});

describe("openCamera", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A phone with these cameras (id -> label); asking for the rear one gives the first. */
  const phone = (cameras: Record<string, string>) => {
    const opened: string[] = [];
    const stream = (id: string) => ({
      getTracks: () => [{ stop: () => opened.push(`stop ${id}`) }],
      getVideoTracks: () => [{ getSettings: () => ({ deviceId: id }) }]
    });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        enumerateDevices: async () => Object.entries(cameras).map(([deviceId, label]) => ({ kind: "videoinput", deviceId, label })),
        getUserMedia: async ({ video }: { video: { deviceId?: { exact: string } } }) => {
          const id = video.deviceId?.exact ?? Object.keys(cameras)[0];
          if (!cameras[id]) throw Object.assign(new Error("gone"), { name: "OverconstrainedError" });
          opened.push(id);
          return stream(id);
        }
      }
    });
    return opened;
  };

  it("opens the chosen camera", async () => {
    const opened = phone({ a: "Back Camera", b: "Back Ultra Wide Camera" });
    await openCamera({ id: "b", label: "Back Ultra Wide Camera" });
    expect(opened).toEqual(["b"]);
  });

  it("finds it by name when the ids have changed", async () => {
    const opened = phone({ x1: "Back Camera", x2: "Back Ultra Wide Camera" });
    await openCamera({ id: "b", label: "Back Ultra Wide Camera" });
    expect(opened).toEqual(["x1", "stop x1", "x2"]);
  });

  it("falls back to the rear camera when the choice is not there", async () => {
    const opened = phone({ a: "Back Camera" });
    await openCamera({ id: "b", label: "Back Ultra Wide Camera" });
    expect(opened).toEqual(["a"]);
  });

  it("lists the front camera last", async () => {
    phone({ f: "Front Camera", a: "Back Camera" });
    expect((await listCameras()).map((c) => c.id)).toEqual(["a", "f"]);
  });
});
