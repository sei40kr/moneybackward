import type { SyncTrigger } from "@moneybackward/usecase";

/** What the sync Lambda is invoked with, by the User's request or by the Connection's schedule. */
export type SyncEvent = {
  userId: string;
  connectionId: string;
  trigger: SyncTrigger;
};
