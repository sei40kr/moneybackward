import { useEffect, useState } from "react";
import type { ThisDevice } from "./ports";
import { usePorts } from "./session";

/** Email notifications and this device's Web Push, and turning each on or off. */
export function useNotifications() {
  const { notifications: port } = usePorts();
  // Null while loading, or when it could not be loaded.
  const [email, setEmailOn] = useState<boolean | null>(null);
  const [device, setDevice] = useState<ThisDevice | null>(null);
  const [failed, setFailed] = useState<"email" | "device" | null>(null);
  const [pending, setPending] = useState<"email" | "device" | null>(null);

  useEffect(() => {
    port.email().then((result) => {
      if (result.ok) setEmailOn(result.value);
      else setFailed("email");
    });
    // Reads only; the browser asks the User nothing until they turn it on.
    port.thisDevice().then(setDevice);
  }, [port]);

  async function setEmail(on: boolean) {
    setPending("email");
    const result = await port.setEmail(on).finally(() => setPending(null));
    setFailed(result.ok ? null : "email");
    if (result.ok) setEmailOn(result.value);
  }

  // Called from the switch's click: turning it on asks the browser's permission.
  async function setThisDevice(on: boolean) {
    setPending("device");
    const result = await port.setThisDevice(on).finally(() => setPending(null));
    if (result.ok) {
      setDevice(result.value);
      setFailed(null);
    } else if (result.error === "blocked") {
      setDevice("blocked");
    } else {
      setFailed("device");
    }
  }

  return { email, device, failed, pending, setEmail, setThisDevice };
}
