import { useCallback, useEffect, useState } from "react";

import {
  allowMicrophones,
  chooseMicrophone,
  chosenMicrophone,
  listMicrophones,
} from "@/voice/microphones";

/**
 * The microphones there are, once the browser may tell, and the chosen one.
 * With `asks` the browser asks for that right away, unless it was allowed before.
 */
export function useMicrophones({ asks = false } = {}) {
  const [chosen, setChosen] = useState(chosenMicrophone);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [isBlocked, setIsBlocked] = useState(false);

  const allow = useCallback(async () => {
    try {
      await allowMicrophones();
      setMicrophones(await listMicrophones());
      setIsBlocked(false);
    } catch {
      setIsBlocked(true);
    }
  }, []);

  useEffect(() => {
    const { mediaDevices } = navigator;
    // Browsers have none on a page without HTTPS.
    if (!mediaDevices) return setIsBlocked(asks);
    const list = async () => {
      const found = await listMicrophones();
      setMicrophones(found);
      return found.length > 0;
    };
    void list().then((isAllowed) => {
      if (asks && !isAllowed) void allow();
    });
    mediaDevices.addEventListener("devicechange", list);
    return () => mediaDevices.removeEventListener("devicechange", list);
  }, [allow, asks]);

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
