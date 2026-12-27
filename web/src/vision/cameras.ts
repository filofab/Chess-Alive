// The phone's cameras: opening one, listing them, and naming them in plain words.

export interface CameraChoice {
  id: string;
  /** As the browser names it. Kept because some browsers change the ids from one visit to the next. */
  label: string;
}

const REAR = { facingMode: { ideal: "environment" } };

const request = (which: MediaTrackConstraints): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, ...which }
  });

export const stopStream = (stream: MediaStream | null): void => stream?.getTracks().forEach((t) => t.stop());

/** Id of the camera a stream comes from. */
export const activeCamera = (stream: MediaStream | null): string | null =>
  stream?.getVideoTracks()[0]?.getSettings().deviceId ?? null;

const isFront = (label: string) => /front|anterior|frontal|facetime/i.test(label);

/** The cameras, rear ones first. Browsers give their names only once a camera has been allowed. */
export const listCameras = async (): Promise<CameraChoice[]> => {
  const devices = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
  return devices
    .filter((d) => d.kind === "videoinput" && d.deviceId && d.label)
    .map((d) => ({ id: d.deviceId, label: d.label }))
    .sort((a, b) => Number(isFront(a.label)) - Number(isFront(b.label)));
};

/** Name to show: the iPhone's own lenses in plain words (English or Italian labels), anything else as it is. */
export const cameraName = (label: string): string => {
  if (isFront(label)) return "Anteriore (selfie)";
  if (/dual|triple|doppia|tripla/i.test(label)) return `Automatica (${label})`; // several lenses, the phone picks
  if (/ultra/i.test(label)) return "Ultra-grandangolo (0,5×)";
  if (/tele/i.test(label)) return "Teleobiettivo (zoom)";
  if (/^(back camera|fotocamera posteriore)$/i.test(label.trim())) return "Principale (1×)";
  return label;
};

/** Opens the chosen camera, or the rear one the phone prefers if there is no choice or it is not there any more. */
export const openCamera = async (preferred: CameraChoice | null = null): Promise<MediaStream> => {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Questo browser non dà accesso alla fotocamera (serve HTTPS).");
  }
  if (preferred) {
    try {
      return await request({ deviceId: { exact: preferred.id } });
    } catch (e) {
      if ((e as Error).name === "NotAllowedError") throw e;
    }
  }
  const stream = await request(REAR);
  const same = preferred && (await listCameras()).find((c) => c.label === preferred.label);
  if (!same || same.id === activeCamera(stream)) {
    return stream;
  }
  stopStream(stream); // phones use one camera at a time
  return request({ deviceId: { exact: same.id } }).catch(() => request(REAR));
};
