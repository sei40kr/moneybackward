"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import type { Account, Connection } from "./ports";
import { usePorts } from "./session";

/** An Account with the Connection it was found under. */
export type Held = { account: Account; connection: Connection };

/** The User's Accounts, in the order of their Connections; null while they first load. */
type HeldState = Held[] | "failed" | null;

const HeldContext = createContext<HeldState>(null);

export const useHeld = () => useContext(HeldContext);

/**
 * Loads the signed-in User's Accounts for every page below it, once and again at each navigation,
 * so those a sync finds show up without a reload. The last answer stays while the next loads.
 */
export function HeldProvider({ children }: { children: ReactNode }) {
  const { accounts, connections } = usePorts();
  const pathname = usePathname();
  const [held, setHeld] = useState<HeldState>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname only triggers the reload.
  useEffect(() => {
    let current = true;
    Promise.all([accounts.list(), connections.list()]).then(([a, c]) => {
      if (!current) return;
      if (!a.ok || !c.ok) return setHeld("failed");
      setHeld(
        c.value.flatMap((connection) =>
          a.value
            .filter((account) => account.connectionId === connection.id)
            .map((account) => ({ account, connection })),
        ),
      );
    });
    return () => {
      current = false;
    };
  }, [accounts, connections, pathname]);

  return <HeldContext value={held}>{children}</HeldContext>;
}
