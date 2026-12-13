"use client";

import { Text } from "@chakra-ui/react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import type { Ports, SignedIn } from "./ports";
import { AuthCard } from "./ui/AuthCard";

type SessionState = {
  session: SignedIn | null;
  setSession: (session: SignedIn | null) => void;
};

const PortsContext = createContext<Ports | null>(null);
const SessionContext = createContext<SessionState | null>(null);

function need<T>(value: T | null): T {
  if (value === null) throw new Error("Missing <PortsProvider>");
  return value;
}

export const usePorts = () => need(useContext(PortsContext));
export const useSession = () => need(useContext(SessionContext));

/**
 * Picked by NEXT_PUBLIC_PORTS, which only the `dev` script and the e2e tests' build set. That build
 * exports to out-e2e/, never out/ (next.config.ts), and a deploy uploads only out/, so a deployed
 * app can never run on the in-memory ports.
 */
async function createPorts(): Promise<Ports> {
  if (process.env.NEXT_PUBLIC_PORTS === "memory") {
    const { createMemoryPorts } = await import("./adapters/memory");
    return createMemoryPorts();
  }
  const { createCognitoPorts } = await import("./adapters/cognito");
  return createCognitoPorts();
}

export function PortsProvider({ children }: { children: ReactNode }) {
  const [ports, setPorts] = useState<Ports | "failed" | null>(null);
  const [session, setSession] = useState<SignedIn | null>(null);

  useEffect(() => {
    createPorts()
      .then(async (p) => {
        setSession(await p.auth.currentSession());
        setPorts(p);
      })
      .catch(() => setPorts("failed"));
  }, []);

  if (ports === "failed") {
    return (
      <AuthCard title="読み込めませんでした">
        <Text fontSize="sm" lineHeight="1.7">
          時間をおいて、このページを再読み込みしてください。
        </Text>
      </AuthCard>
    );
  }
  if (!ports) return null;
  return (
    <PortsContext value={ports}>
      <SessionContext value={{ session, setSession }}>
        {children}
      </SessionContext>
    </PortsContext>
  );
}
