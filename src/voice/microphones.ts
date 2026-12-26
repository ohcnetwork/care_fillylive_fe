import { CallFailed } from "@/voice/medispeak";

/**
 * The chosen one's name, because browsers can give a microphone another id.
 * In this browser only: another computer has other microphones.
 */
const STORAGE_KEY = "care_fillylive_microphone";

/** Chrome lists the default ones a second time under these ids. */
const ALIASES = ["", "default", "communications"];

export const chosenMicrophone = () => localStorage.getItem(STORAGE_KEY) ?? "";

export const chooseMicrophone = (name: string) =>
  localStorage.setItem(STORAGE_KEY, name);

/** Empty until the browser may use a microphone. */
export async function listMicrophones() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(
    ({ kind, deviceId }) =>
      kind === "audioinput" && !ALIASES.includes(deviceId),
  );
}

/** Makes the browser ask, which it only does for a recording. */
export async function allowMicrophones() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
}

/** undefined for the default, also when the chosen one is not plugged in. */
async function chosenMicrophoneId() {
  const chosen = chosenMicrophone();
  if (!chosen) return undefined;
  const microphones = await listMicrophones();
  return microphones.find(({ label }) => label === chosen)?.deviceId;
}

/** The clinician's own choice, or the browser's. */
export async function openMicrophone() {
  const audio = {
    deviceId: await chosenMicrophoneId(),
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  return navigator.mediaDevices.getUserMedia({ audio }).catch(() => {
    throw new CallFailed("microphone");
  });
}
