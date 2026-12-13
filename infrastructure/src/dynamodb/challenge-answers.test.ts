import { GetCommand } from "@aws-sdk/lib-dynamodb";
import {
  type ChallengeId,
  type ConnectionId,
  newChallenge,
  type UserId,
} from "@moneybackward/domain";
import { expect, it } from "vitest";
import { DynamoDbChallengeAnswers } from "./challenge-answers";
import { localTable } from "./local";

const table = localTable();
const answers = new DynamoDbChallengeAnswers(table.db, table.name);
const owner = { userId: "u1" as UserId, connectionId: "c1" as ConnectionId };
const challenge = (id: string) =>
  newChallenge(
    id as ChallengeId,
    { kind: "oneTimePassword", hint: undefined },
    new Date("2026-03-01T00:00:00.000Z"),
    new Date("2026-03-01T00:14:00.000Z"),
  );
const stored = async (id: string) =>
  (
    await table.db.send(
      new GetCommand({
        TableName: table.name,
        Key: { PK: "USER#u1", SK: `ANSWER#c1#${id}` },
      }),
    )
  ).Item;

it("hands the answer to the sync once, and keeps it no longer", async () => {
  const ch = challenge("ch1");
  expect(await answers.take(owner, ch.id)).toBeUndefined();
  expect(
    await answers.give(owner, ch, { kind: "answered", text: "123456" }),
  ).toBe(true);
  expect(await answers.take(owner, ch.id)).toEqual({
    kind: "answered",
    text: "123456",
  });
  expect(await answers.take(owner, ch.id)).toBeUndefined();
  expect(await stored("ch1")).toEqual({
    PK: "USER#u1",
    SK: "ANSWER#c1#ch1",
    deleteAfter: Date.parse("2026-03-01T00:10:00.000Z") / 1000,
  });
});

it("refuses a second answer, before and after the sync takes the first", async () => {
  const ch = challenge("ch2");
  await answers.give(owner, ch, { kind: "answered", text: "123456" });
  expect(await answers.give(owner, ch, { kind: "skipped" })).toBe(false);
  expect(await answers.take(owner, ch.id)).toEqual({
    kind: "answered",
    text: "123456",
  });
  expect(
    await answers.give(owner, ch, { kind: "answered", text: "654321" }),
  ).toBe(false);
  expect(await answers.take(owner, ch.id)).toBeUndefined();
});

it("hands over a skip", async () => {
  const ch = challenge("ch3");
  await answers.give(owner, ch, { kind: "skipped" });
  expect(await answers.take(owner, ch.id)).toEqual({ kind: "skipped" });
});

it("hands over an approval", async () => {
  const ch = challenge("ch5");
  await answers.give(owner, ch, { kind: "approved" });
  expect(await answers.take(owner, ch.id)).toEqual({ kind: "approved" });
});

it("keeps each Challenge's answer apart", async () => {
  await answers.give(owner, challenge("ch4"), {
    kind: "answered",
    text: "1111",
  });
  expect(await answers.take(owner, "ch5" as ChallengeId)).toBeUndefined();
  const other = { ...owner, userId: "u2" as UserId };
  expect(await answers.take(other, "ch4" as ChallengeId)).toBeUndefined();
});

it("forgets every answer of one Connection, and none of another", async () => {
  const other = { ...owner, connectionId: "c10" as ConnectionId };
  for (const id of ["f1", "f2"]) {
    await answers.give(owner, challenge(id), { kind: "skipped" });
  }
  await answers.give(other, challenge("f3"), { kind: "skipped" });
  await answers.forget(owner);
  expect(await stored("f1")).toBeUndefined();
  expect(await stored("f2")).toBeUndefined();
  expect(await answers.take(other, "f3" as ChallengeId)).toEqual({
    kind: "skipped",
  });
});
