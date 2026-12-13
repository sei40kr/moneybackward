import {
  ConflictException,
  type CreateScheduleCommand,
  ResourceNotFoundException,
  type SchedulerClient,
} from "@aws-sdk/client-scheduler";
import type { ConnectionId, UserId } from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { SchedulerSyncSchedules, syncScheduleName } from "./sync-schedules";

const owner = {
  userId: "11111111-2222-3333-4444-555555555555" as UserId,
  connectionId: "0b7c2a1e-9d4f-4c3a-8e6b-2f1a0c9d8e7f" as ConnectionId,
};
const target = {
  groupName: "MoneyBackward-dev",
  syncFunctionArn: "arn:aws:lambda:ap-northeast-1:123456789012:function:sync",
  roleArn: "arn:aws:iam::123456789012:role/scheduler",
};

/** Answers each CreateSchedule as `answer` says, and keeps what it was sent. */
function scheduler(answer: () => Promise<unknown> = async () => ({})) {
  const sent: CreateScheduleCommand["input"][] = [];
  const client = {
    send: async (command: CreateScheduleCommand) => {
      sent.push(command.input);
      return answer();
    },
  } as unknown as SchedulerClient;
  return { sent, schedules: new SchedulerSyncSchedules(client, target) };
}

describe("SchedulerSyncSchedules", () => {
  it("creates a daily schedule on Japan time that starts a scheduled sync once", async () => {
    const { sent, schedules } = scheduler();
    await schedules.schedule(owner, { hour: 6, minute: 7 });
    expect(sent).toEqual([
      {
        Name: syncScheduleName(owner),
        GroupName: "MoneyBackward-dev",
        ScheduleExpression: "cron(7 6 * * ? *)",
        ScheduleExpressionTimezone: "Asia/Tokyo",
        FlexibleTimeWindow: { Mode: "OFF" },
        Target: {
          Arn: target.syncFunctionArn,
          RoleArn: target.roleArn,
          Input: expect.any(String),
          RetryPolicy: { MaximumRetryAttempts: 0 },
        },
      },
    ]);
    expect(JSON.parse(sent[0]?.Target?.Input ?? "")).toEqual({
      ...owner,
      trigger: "scheduled",
    });
  });

  it("names the schedule after the Connection and its User, within Scheduler's limit", () => {
    const name = syncScheduleName(owner);
    expect(name).toMatch(/^[0-9a-f]{64}$/);
    expect(syncScheduleName(owner)).toBe(name);
    expect(syncScheduleName({ ...owner, userId: "other" as UserId })).not.toBe(
      name,
    );
  });

  it("keeps an existing schedule at its time when asked to make sure there is one", async () => {
    const { sent, schedules } = scheduler(async () => {
      throw new ConflictException({
        Message: "exists",
        message: "exists",
        $metadata: {},
      });
    });
    await expect(
      schedules.schedule(owner, { hour: 6, minute: 7 }),
    ).resolves.toBeUndefined();
    expect(sent).toHaveLength(1);
  });

  it("moves the schedule to the new time, as it would create it", async () => {
    const commands: string[] = [];
    const sent: CreateScheduleCommand["input"][] = [];
    const client = {
      send: async (command: CreateScheduleCommand) => {
        commands.push(command.constructor.name);
        sent.push(command.input);
        return {};
      },
    } as unknown as SchedulerClient;
    const schedules = new SchedulerSyncSchedules(client, target);
    await schedules.reschedule(owner, { hour: 21, minute: 0 });
    await schedules.schedule(owner, { hour: 21, minute: 0 });
    expect(commands).toEqual([
      "UpdateScheduleCommand",
      "CreateScheduleCommand",
    ]);
    expect(sent[0]).toEqual(sent[1]);
    expect(sent[0]?.ScheduleExpression).toBe("cron(0 21 * * ? *)");
  });

  it("creates the schedule it is asked to move when there is none", async () => {
    const commands: string[] = [];
    const client = {
      send: async (command: CreateScheduleCommand) => {
        commands.push(command.constructor.name);
        if (commands.length === 1) {
          throw new ResourceNotFoundException({
            Message: "gone",
            message: "gone",
            $metadata: {},
          });
        }
        return {};
      },
    } as unknown as SchedulerClient;
    await new SchedulerSyncSchedules(client, target).reschedule(owner, {
      hour: 21,
      minute: 0,
    });
    expect(commands).toEqual([
      "UpdateScheduleCommand",
      "CreateScheduleCommand",
    ]);
  });

  it("deletes the Connection's schedule, and succeeds when it is gone", async () => {
    const { sent, schedules } = scheduler();
    await schedules.unschedule(owner);
    expect(sent).toEqual([
      { Name: syncScheduleName(owner), GroupName: "MoneyBackward-dev" },
    ]);
    const gone = scheduler(async () => {
      throw new ResourceNotFoundException({
        Message: "gone",
        message: "gone",
        $metadata: {},
      });
    });
    await expect(gone.schedules.unschedule(owner)).resolves.toBeUndefined();
  });

  it("fails on any other error", async () => {
    const { schedules } = scheduler(async () => {
      throw new Error("AccessDenied");
    });
    await expect(
      schedules.schedule(owner, { hour: 6, minute: 7 }),
    ).rejects.toThrow("AccessDenied");
  });
});
