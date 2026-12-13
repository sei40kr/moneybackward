import type { Ports } from "../../ports";
import { createScreenApiAccounts } from "../screen-api/accounts";
import { createScreenApiConnections } from "../screen-api/connections";
import { createBrowserNotifications } from "../screen-api/notifications";
import { screenApiSubscribe } from "../screen-api/realtime";
import { createScreenApiSessions } from "../screen-api/sessions";
import {
  createCognitoAuth,
  createCognitoClient,
  idTokenOf,
  screenApiOf,
} from "./auth";
import { loadConfig } from "./config";

export async function createCognitoPorts(): Promise<Ports> {
  const config = await loadConfig();
  const client = createCognitoClient(config);
  const call = screenApiOf(config, client);
  return {
    auth: createCognitoAuth(config, client, call),
    connections: createScreenApiConnections(
      call,
      screenApiSubscribe(config.screenApiUrl, idTokenOf(client)),
    ),
    accounts: createScreenApiAccounts(call),
    sessions: createScreenApiSessions(call),
    notifications: createBrowserNotifications(call),
  };
}
