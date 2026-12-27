// The phone's cameras (or the computer's, and the XREAL glasses'): opening one, listing them, and naming them in plain words.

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

/** The Eye of the XREAL glasses, on a computer: browsers add the maker's and model's numbers to a USB camera's name. */
export const isGlassesCamera = (label: string): boolean => /\(3318:0436\)|xreal|^uvc camera 1$/i.test(label);

/** The Eye shows up as two cameras with one name: the small grey one only helps the glasses find their way. */
const isGreyEye = (d: MediaDeviceInfo): boolean => {
  if (!isGlassesCamera(d.label) || !("getCapabilities" in d)) return false;
  const width = (d as InputDeviceInfo).getCapabilities().width?.max;
  return width !== undefined && width < 1000;
};

const isFront = (label: string) => /front|anterior|frontal|facetime/i.test(label);

/** The cameras, rear ones first. Browsers give their names only once a camera has been allowed. */
export const listCameras = async (): Promise<CameraChoice[]> => {
  const devices = (await navigator.mediaDevices?.enumerateDevices?.().catch(() => [])) ?? [];
  return devices
    .filter((d) => d.kind === "videoinput" && d.deviceId && d.label && !isGreyEye(d))
    .map((d) => ({ id: d.deviceId, label: d.label }))
    .sort((a, b) => Number(isFront(a.label)) - Number(isFront(b.label)));
};

/** Name to show: the iPhone's own lenses in plain words (English or Italian labels), anything else as it is. */
export const cameraName = (label: string): string => {
  if (isGlassesCamera(label)) return "Occhiali XREAL (Eye)";
  if (isFront(label)) return "Anteriore (selfie)";
  if (/dual|triple|doppia|tripla/i.test(label)) return `Automatica (${label})`; // several lenses, the phone picks
  if (/ultra/i.test(label)) return "Ultra-grandangolo (0,5×)";
  if (/tele/i.test(label)) return "Teleobiettivo (zoom)";
  if (/^(back camera|fotocamera posteriore)$/i.test(label.trim())) return "Principale (1×)";
  return label;
};

/** The Eye, once it has been turned on; null if it isn't there. `ask`: may ask the player to allow the cameras. */
export const findGlassesCamera = async (ask: boolean): Promise<CameraChoice | null> => {
  const find = async () => (await listCameras()).find((c) => isGlassesCamera(c.label)) ?? null;
  const found = await find();
  if (found || !ask) return found;
  const named = (await navigator.mediaDevices.enumerateDevices()).some((d) => d.kind === "videoinput" && d.label);
  if (named) return null;
  stopStream(await navigator.mediaDevices.getUserMedia({ video: true })); // names are secret until a camera is allowed
  return find();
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
