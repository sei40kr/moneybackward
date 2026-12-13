import { useCallback, useEffect, useState } from "react";
import type { OpenSession, Result } from "./ports";
import { usePorts } from "./session";

/** The signed-in User's Sessions, and logging them out; each change lists what is left. */
export function useSessions() {
  const { sessions: port } = usePorts();
  const [sessions, setSessions] = useState<OpenSession[] | null>(null);
  const [failed, setFailed] = useState<"list" | "logOut" | null>(null);
  // One change at a time: the buttons wait while one is in flight.
  const [pending, setPending] = useState(false);

  useEffect(() => {
    port.list().then((result) => {
      if (result.ok) setSessions(result.value);
      else setFailed("list");
    });
  }, [port]);

  const apply = useCallback(
    async (change: () => Promise<Result<OpenSession[], "failed">>) => {
      setPending(true);
      const result = await change().finally(() => setPending(false));
      if (result.ok) {
        setSessions(result.value);
        setFailed(null);
      } else {
        setFailed("logOut");
      }
    },
    [],
  );

  return {
    sessions,
    failed,
    pending,
    logOut: (id: string) => apply(() => port.logOut(id)),
    logOutOthers: () => apply(() => port.logOutOthers()),
  };
}
