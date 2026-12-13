"use client";

import { useEffect, useState } from "react";
import type { Connection, Institution } from "./ports";
import { usePorts } from "./session";

export type ConnectionsData = {
  institutions: Institution[];
  connections: Connection[];
};

/** The signed-in User's Connections and the Institutions offered; null while they load. */
export function useConnections(): ConnectionsData | "failed" | null {
  const { connections } = usePorts();
  const [data, setData] = useState<ConnectionsData | "failed" | null>(null);

  useEffect(() => {
    Promise.all([connections.institutions(), connections.list()]).then(
      ([institutions, list]) =>
        setData(
          institutions.ok && list.ok
            ? { institutions: institutions.value, connections: list.value }
            : "failed",
        ),
    );
  }, [connections]);

  return data;
}
