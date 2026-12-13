import { createHash, randomUUID } from "node:crypto";
import {
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { IAMClient, SimulatePrincipalPolicyCommand } from "@aws-sdk/client-iam";
import {
  GetFunctionEventInvokeConfigCommand,
  LambdaClient,
} from "@aws-sdk/client-lambda";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import {
  GetScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
} from "@aws-sdk/client-scheduler";
import { afterAll, beforeAll, expect, it } from "vitest";
import { REGION } from "../lib/region";
import {
  cognito,
  devOutputs,
  type Outputs,
  prepareSmokeUser,
  type SmokeUser,
  signInAs,
} from "./stack";

// On dev: a Connection's settings move its schedule, and deleting it removes its schedule at once
// and, in the background, everything under it, its CAPTCHA image included.

const dynamodb = new DynamoDBClient({ region: REGION });
const scheduler = new SchedulerClient({ region: REGION });
let out: Outputs;
let user: SmokeUser;
let userId: string;
let connectionId = "";
const requestId = randomUUID();

async function screenApi(
  query: string,
  variables: object = {},
): Promise<{ data?: Record<string, unknown>; errors?: unknown[] }> {
  const { AuthenticationResult } = await signInAs(out, user);
  const response = await fetch(out.ScreenApiUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: AuthenticationResult?.IdToken as string,
    },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

type Listed = {
  id: string;
  name: string;
  status: { kind: string };
  lastSucceededAt: string | null;
  syncing: boolean;
};
const CONNECTIONS =
  "{ connections { id name status { kind } lastSucceededAt syncing } }";

async function listed(): Promise<Listed | undefined> {
  const { data } = await screenApi(CONNECTIONS);
  return ((data?.connections ?? []) as Listed[]).find(
    (c) => c.id === connectionId,
  );
}

async function listedOnce(done: (c: Listed | undefined) => boolean) {
  let found: Listed | undefined;
  for (const deadline = Date.now() + 120_000; Date.now() < deadline;) {
    found = await listed();
    if (done(found)) break;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return found;
}

const scheduleName = () => ({
  GroupName: out.SyncScheduleGroup,
  Name: createHash("sha256").update(`${userId}/${connectionId}`).digest("hex"),
});

/** The keys of the items in the User's partition, of the table, under `prefix`. */
async function keysUnder(table: string, prefix: string) {
  const { Items = [] } = await dynamodb.send(
    new QueryCommand({
      TableName: table,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: {
        ":pk": { S: `USER#${userId}` },
        ":sk": { S: prefix },
      },
    }),
  );
  return Items;
}

const images = async () =>
  (
    await new S3Client({ region: REGION }).send(
      new ListObjectsV2Command({
        Bucket: out.ChallengeImagesBucket,
        Prefix: `${userId}/${connectionId}/`,
      }),
    )
  ).KeyCount ?? 0;

const DELETE = `mutation ($id: ID!) { deleteConnection(connectionId: $id) }`;
const SETTINGS = `mutation ($input: ConnectionSettingsInput!) {
  changeConnectionSettings(input: $input) { id name syncTime { hour minute } }
}`;

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
  const { Username } = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: out.UserPoolId,
      Username: user.username,
    }),
  );
  userId = Username as string;
});

// Cleans up through deleteConnection itself, so a failed test leaves no more than it would.
afterAll(async () => {
  if (connectionId) await screenApi(DELETE, { id: connectionId });
}, 120_000);

it("syncs a demo Connection through a CAPTCHA, storing its image and answer", async () => {
  const { data } = await screenApi(
    `mutation ($input: AddConnectionInput!) { addConnection(input: $input) { id } }`,
    {
      input: {
        requestId,
        institution: "demo",
        name: "",
        // The demo shows a CAPTCHA for a login ID starting "captcha".
        signInMethod: "loginId",
        credentials: [
          { name: "loginId", value: `captcha-${randomUUID()}` },
          { name: "password", value: randomUUID() },
        ],
      },
    },
  );
  connectionId = (data?.addConnection as { id: string } | undefined)?.id ?? "";
  await listedOnce((c) => c?.status.kind === "awaitingChallenge");
  // DEMO_CAPTCHA_TEXT in infrastructure's demo scraper.
  const { errors } = await screenApi(
    `mutation ($id: ID!) { answerChallenge(connectionId: $id, answer: "Mk7pQ") { id } }`,
    { id: connectionId },
  );
  expect(errors).toBeUndefined();
  const synced = await listedOnce((c) => !!c?.lastSucceededAt && !c.syncing);
  expect(synced?.status.kind).toBe("healthy");
  expect(await images()).toBe(1);
  expect(
    await keysUnder(out.ChallengeAnswersTable, `ANSWER#${connectionId}#`),
  ).toHaveLength(1);
}, 240_000);

it("renames the Connection and moves its schedule to the time chosen, then back", async () => {
  const chosen = await screenApi(SETTINGS, {
    input: {
      connectionId,
      name: "smoke 設定",
      syncTime: { hour: 21, minute: 30 },
    },
  });
  expect(chosen.data?.changeConnectionSettings).toEqual({
    id: connectionId,
    name: "smoke 設定",
    syncTime: { hour: 21, minute: 30 },
  });
  expect(
    (await scheduler.send(new GetScheduleCommand(scheduleName())))
      .ScheduleExpression,
  ).toBe("cron(30 21 * * ? *)");

  await screenApi(SETTINGS, {
    input: { connectionId, name: "", syncTime: null },
  });
  expect((await listed())?.name).toBe("デモ銀行");
  expect(
    (await scheduler.send(new GetScheduleCommand(scheduleName())))
      .ScheduleExpression,
  ).toMatch(/^cron\(\d+ 6 \* \* \? \*\)$/);
});

it("deletes the Connection with everything under it, and its schedule, answers and images", async () => {
  const accounts = (await keysUnder(out.TableName, "ACCOUNT#")).filter(
    (item) => item.connectionId?.S === connectionId,
  );
  expect(accounts).toHaveLength(1);
  const accountId = accounts[0]?.SK?.S?.slice("ACCOUNT#".length);

  const { data, errors } = await screenApi(DELETE, { id: connectionId });
  expect(errors).toBeUndefined();
  expect(data?.deleteConnection).toBe(connectionId);

  // The schedule goes at once; the rest with the run in the background.
  await expect(
    scheduler.send(new GetScheduleCommand(scheduleName())),
  ).rejects.toBeInstanceOf(ResourceNotFoundException);
  const meanwhile = await screenApi(SETTINGS, {
    input: { connectionId, name: "", syncTime: { hour: 21, minute: 0 } },
  });
  // Refused while it is deleting, or not found once the run deleted it.
  expect(meanwhile.errors).toEqual([
    expect.objectContaining({
      message: expect.stringMatching(/^(deleting|connectionNotFound)$/),
    }),
  ]);
  expect((await listedOnce((c) => c === undefined))?.status).toBeUndefined();

  for (const sk of [
    `CONNECTION#${connectionId}`,
    `CREDENTIALS#${connectionId}`,
    `REQUEST#${requestId}`,
    `ACCOUNT#${accountId}`,
  ]) {
    const { Item } = await dynamodb.send(
      new GetItemCommand({
        TableName: out.TableName,
        Key: { PK: { S: `USER#${userId}` }, SK: { S: sk } },
        ConsistentRead: true,
      }),
    );
    expect(Item).toBeUndefined();
  }
  expect(await keysUnder(out.TableName, `BALANCE#${accountId}#`)).toEqual([]);
  expect(await keysUnder(out.TableName, `TRANSACTION#${accountId}#`)).toEqual(
    [],
  );
  expect(
    await keysUnder(out.ChallengeAnswersTable, `ANSWER#${connectionId}#`),
  ).toEqual([]);
  expect(await images()).toBe(0);
  await expect(
    scheduler.send(new GetScheduleCommand(scheduleName())),
  ).rejects.toBeInstanceOf(ResourceNotFoundException);

  // Deleting it again finds nothing left, and succeeds.
  expect((await screenApi(DELETE, { id: connectionId })).data).toEqual({
    deleteConnection: connectionId,
  });
}, 180_000);

it("retries a failed run twice, then sends it to the function that saves the deletion failed", async () => {
  const { MaximumRetryAttempts, DestinationConfig } = await new LambdaClient({
    region: REGION,
  }).send(
    new GetFunctionEventInvokeConfigCommand({
      FunctionName: out.DeletionFunction,
    }),
  );
  expect(MaximumRetryAttempts).toBe(2);
  expect(DestinationConfig?.OnFailure?.Destination).toMatch(
    new RegExp(`:function:${out.DeletionGaveUpFunction}$`),
  );
});

it("lets the deletion's role query answers for their keys alone, and the Screen API's none", async () => {
  const decide = async (role: string, select: string, attributes: string[]) => {
    const { EvaluationResults } = await new IAMClient({ region: REGION }).send(
      new SimulatePrincipalPolicyCommand({
        PolicySourceArn: role,
        ActionNames: ["dynamodb:Query"],
        ResourceArns: [
          `arn:aws:dynamodb:${REGION}:${out.SyncFunctionArn.split(":")[4]}:table/${out.ChallengeAnswersTable}`,
        ],
        ContextEntries: [
          {
            ContextKeyName: "dynamodb:Select",
            ContextKeyType: "string",
            ContextKeyValues: [select],
          },
          {
            ContextKeyName: "dynamodb:Attributes",
            ContextKeyType: "stringList",
            ContextKeyValues: attributes,
          },
        ],
      }),
    );
    return EvaluationResults?.[0]?.EvalDecision;
  };
  const deletion = out.DeletionRoleArn;
  expect(await decide(deletion, "SPECIFIC_ATTRIBUTES", ["PK", "SK"])).toBe(
    "allowed",
  );
  expect(
    await decide(deletion, "SPECIFIC_ATTRIBUTES", ["PK", "SK", "answer"]),
  ).not.toBe("allowed");
  expect(await decide(deletion, "ALL_ATTRIBUTES", ["PK", "SK"])).not.toBe(
    "allowed",
  );
  expect(
    await decide(out.ScreenApiRoleArn, "SPECIFIC_ATTRIBUTES", ["PK", "SK"]),
  ).not.toBe("allowed");
});
