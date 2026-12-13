import {
  type Connection,
  type ConnectionSettings,
  changeSettings,
  dailySyncTime,
  err,
  ok,
  type Result,
} from "@moneybackward/domain";
import type { Connections } from "./connections";
import type { CredentialsOwner } from "./credentials";
import type { SyncSchedules } from "./sync";

export type ChangeSettingsError =
  | "connectionNotFound"
  /** The User deleted it. */
  | "deleting"
  | "nameTooLong"
  | "invalidSyncTime";

/** Renames the User's Connection and sets when its schedule syncs it. Doing it again changes nothing. */
export async function changeConnectionSettings(
  deps: { connections: Connections; schedules: SyncSchedules },
  owner: CredentialsOwner,
  settings: ConnectionSettings,
): Promise<Result<Connection, ChangeSettingsError>> {
  const found = await deps.connections.find(owner.userId, owner.connectionId);
  if (!found) return err("connectionNotFound");
  const changed = changeSettings(found, settings);
  if (!changed.ok) return changed;
  const saved = await deps.connections.saveSettings(changed.value);
  if (saved === "gone") return err("connectionNotFound");
  if (saved === "deleting") return err("deleting");
  // A failure here fails the request with the settings saved; sending it again moves the schedule.
  await deps.schedules.reschedule(owner, dailySyncTime(changed.value));
  return ok(changed.value);
}
