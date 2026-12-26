import { useEffect, useState } from "react";

import {
  allowMicrophones,
  chooseMicrophone,
  chosenMicrophone,
  listMicrophones,
} from "@/voice/microphones";

/** The microphones there are, once the browser may tell, and the chosen one. */
export function useMicrophones() {
  const [chosen, setChosen] = useState(chosenMicrophone);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [isBlocked, setIsBlocked] = useState(false);

  useEffect(() => {
    const { mediaDevices } = navigator;
    // Browsers have none on a page without HTTPS.
    if (!mediaDevices) return;
    const list = async () => setMicrophones(await listMicrophones());
    void list();
    mediaDevices.addEventListener("devicechange", list);
    return () => mediaDevices.removeEventListener("devicechange", list);
  }, []);

  const allow = async () => {
    try {
      await allowMicrophones();
      setMicrophones(await listMicrophones());
      setIsBlocked(false);
    } catch {
      setIsBlocked(true);
    }
  };
  const choose = (name: string) => {
    chooseMicrophone(name);
    setChosen(name);
  };
  const isThere = microphones.some(({ label }) => label === chosen);
  return {
    names: microphones.map(({ label }) => label),
    /** Empty for this computer's default. */
    chosen: isThere ? chosen : "",
    choose,
    allow,
    isBlocked,
  };
}
