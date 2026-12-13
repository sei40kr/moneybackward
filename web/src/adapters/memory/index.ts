import type { Ports } from "../../ports";
import { createMemoryAccounts } from "./accounts";
import { createMemoryAuth } from "./auth";
import { createMemoryConnections } from "./connections";
import { createMemoryNotifications } from "./notifications";
import { createMemorySessions } from "./sessions";
import { demoUser, seed } from "./seed";

export function createMemoryPorts(): Ports {
  return {
    auth: createMemoryAuth(seed),
    connections: createMemoryConnections(seed),
    accounts: createMemoryAccounts(seed),
    sessions: createMemorySessions(seed),
    notifications: createMemoryNotifications(seed),
    demoUser,
  };
}
