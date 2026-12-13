import { createHash } from "node:crypto";
import {
  ConflictException,
  CreateScheduleCommand,
  DeleteScheduleCommand,
  ResourceNotFoundException,
  type SchedulerClient,
  UpdateScheduleCommand,
} from "@aws-sdk/client-scheduler";
import type { TimeOfDay } from "@moneybackward/domain";
import type { CredentialsOwner, SyncSchedules } from "@moneybackward/usecase";
import type { SyncEvent } from "../lambda/sync-event";

/**
 * A Connection's schedule name in its stage's group: the SHA-256 of its owner, which both IDs
 * name and the 64 characters a name may have hold in hex. Two UUIDs written out need 73.
 */
export const syncScheduleName = (owner: CredentialsOwner) =>
  createHash("sha256")
    .update(`${owner.userId}/${owner.connectionId}`)
    .digest("hex");

/** One EventBridge Scheduler schedule per Connection, invoking the sync Lambda. */
export class SchedulerSyncSchedules implements SyncSchedules {
  constructor(
    private readonly scheduler: SchedulerClient,
    private readonly target: {
      groupName: string;
      syncFunctionArn: string;
      /** The role the schedule invokes the sync Lambda with, and may do nothing else. */
      roleArn: string;
    },
  ) {}

  async schedule(owner: CredentialsOwner, at: TimeOfDay) {
    try {
      await this.scheduler.send(
        new CreateScheduleCommand(this.definition(owner, at)),
      );
    } catch (error) {
      // It exists, at the time the User chose last.
      if (!(error instanceof ConflictException)) throw error;
    }
  }

  async reschedule(owner: CredentialsOwner, at: TimeOfDay) {
    // An update replaces the whole definition, moving it to `at`.
    const definition = this.definition(owner, at);
    try {
      await this.scheduler.send(new UpdateScheduleCommand(definition));
    } catch (error) {
      if (!(error instanceof ResourceNotFoundException)) throw error;
      await this.schedule(owner, at);
    }
  }

  async unschedule(owner: CredentialsOwner) {
    try {
      await this.scheduler.send(
        new DeleteScheduleCommand({
          Name: syncScheduleName(owner),
          GroupName: this.target.groupName,
        }),
      );
    } catch (error) {
      if (!(error instanceof ResourceNotFoundException)) throw error;
    }
  }

  private definition(owner: CredentialsOwner, at: TimeOfDay) {
    const event: SyncEvent = {
      userId: owner.userId,
      connectionId: owner.connectionId,
      trigger: "scheduled",
    };
    return {
      Name: syncScheduleName(owner),
      GroupName: this.target.groupName,
      ScheduleExpression: `cron(${at.minute} ${at.hour} * * ? *)`,
      ScheduleExpressionTimezone: "Asia/Tokyo",
      FlexibleTimeWindow: { Mode: "OFF" as const },
      Target: {
        Arn: this.target.syncFunctionArn,
        RoleArn: this.target.roleArn,
        Input: JSON.stringify(event),
        // The next day's sync tries again, without signing in more often than once a day.
        RetryPolicy: { MaximumRetryAttempts: 0 },
      },
    };
  }
}
