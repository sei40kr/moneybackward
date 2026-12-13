import {
  type ConnectionStatus,
  connectionId as parseConnectionId,
} from "@moneybackward/domain";
import type { SyncEvent } from "@moneybackward/infrastructure";
import {
  type CredentialsOwner,
  type SyncDeps,
  type SyncTrigger,
  syncConnection,
} from "@moneybackward/usecase";
import type { Context } from "aws-lambda";

/**
 * Time kept back from Lambda's limit to record a sync that ran out of time. Of Lambda's 15
 * minutes, the run then has 14:30, which holds a Challenge's 10-minute answer window and the 2
 * minutes usecase keeps after it, when the Challenge comes within the first 2:30.
 */
const STOP_BEFORE_TIMEOUT_MS = 30_000;

const isId = (value: unknown): value is string =>
  typeof value === "string" && value !== "" && !value.includes("#");

const TRIGGERS: readonly unknown[] = [
  "scheduled",
  "manual",
] satisfies SyncTrigger[];
const isTrigger = (value: unknown): value is SyncTrigger =>
  TRIGGERS.includes(value);

/**
 * Syncs the Connection the event names, sent by user-api or by the Connection's schedule. Returns
 * the status it ends in, "busy" when another sync of it is running, or null when it no longer
 * exists. Any other failure is recorded on the Connection and thrown, so Lambda logs it.
 */
export async function handleSync(
  event: unknown,
  context: Pick<Context, "awsRequestId" | "getRemainingTimeInMillis">,
  deps: SyncDeps,
): Promise<ConnectionStatus | "busy" | null> {
  const { userId, connectionId, trigger } = (event ?? {}) as Partial<SyncEvent>;
  const parsed =
    typeof connectionId === "string"
      ? parseConnectionId(connectionId)
      : undefined;
  if (!isId(userId) || !parsed?.ok) {
    throw new Error("The event names no Connection");
  }
  if (!isTrigger(trigger)) throw new Error("The event names no trigger");
  const deadline = new Date(
    deps.now().getTime() +
      context.getRemainingTimeInMillis() -
      STOP_BEFORE_TIMEOUT_MS,
  );
  const connection = await syncConnection(
    deps,
    { userId, connectionId: parsed.value } as CredentialsOwner,
    { id: context.awsRequestId, deadline, trigger },
  );
  if (connection === "busy") return connection;
  return connection?.status ?? null;
}
