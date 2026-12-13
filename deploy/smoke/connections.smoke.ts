import { createHash, randomUUID } from "node:crypto";
import {
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { IAMClient, SimulatePrincipalPolicyCommand } from "@aws-sdk/client-iam";
import { GetKeyPolicyCommand, KMSClient } from "@aws-sdk/client-kms";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import {
  CreateScheduleCommand,
  DeleteScheduleCommand,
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

const dynamodb = new DynamoDBClient({ region: REGION });
const scheduler = new SchedulerClient({ region: REGION });
let out: Outputs;
let user: SmokeUser;
let other: SmokeUser;
let userId: string;

const requestId = randomUUID();
/** The ID the server minted for the Connection the first test adds. */
let connectionId: string;
const credentials = {
  loginId: `smoke-${randomUUID()}`,
  password: randomUUID(),
};
const keys = () => ({
  connection: {
    PK: { S: `USER#${userId}` },
    SK: { S: `CONNECTION#${connectionId}` },
  },
  credentials: {
    PK: { S: `USER#${userId}` },
    SK: { S: `CREDENTIALS#${connectionId}` },
  },
  request: {
    PK: { S: `USER#${userId}` },
    SK: { S: `REQUEST#${requestId}` },
  },
});

/** The Connection's schedule, named as infrastructure's syncScheduleName names it. */
const schedule = () => ({
  GroupName: out.SyncScheduleGroup,
  Name: createHash("sha256").update(`${userId}/${connectionId}`).digest("hex"),
});

/** Calls the Screen API as the web app does, with the User's ID token. */
async function screenApi(
  as: SmokeUser,
  query: string,
  variables: object = {},
): Promise<{ data?: Record<string, unknown>; errors?: unknown[] }> {
  const { AuthenticationResult } = await signInAs(out, as);
  const token = AuthenticationResult?.IdToken as string;
  const response = await fetch(out.ScreenApiUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: token },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

const CONNECTION =
  "id institution name status { kind reason } lastSucceededAt nextSyncAt";
const ADD = `mutation ($input: AddConnectionInput!) { addConnection(input: $input) { ${CONNECTION} } }`;
const CONNECTIONS = `{ connections { ${CONNECTION} } }`;
const SYNC_NOW = `mutation ($id: ID!) { syncNow(connectionId: $id) { ${CONNECTION} } }`;
const add = () =>
  screenApi(user, ADD, {
    input: {
      requestId,
      institution: "demo",
      name: "",
      signInMethod: "loginId",
      credentials: Object.entries(credentials).map(([name, value]) => ({
        name,
        value,
      })),
    },
  });

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
  other = await prepareSmokeUser(out, out.SmokeOtherUserSecretArn);
  // The pool's username is the User's ID, which keys their partition.
  const { Username } = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: out.UserPoolId,
      Username: user.username,
    }),
  );
  userId = Username as string;
});

/** The Account, Balance and Transaction items the sync stored for the Connection. */
async function syncedKeys() {
  const query = async (prefix: string) => {
    const { Items } = await dynamodb.send(
      new QueryCommand({
        TableName: out.TableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": { S: `USER#${userId}` },
          ":sk": { S: prefix },
        },
      }),
    );
    return Items ?? [];
  };
  const accounts = (await query("ACCOUNT#")).filter(
    (item) => item.connectionId?.S === connectionId,
  );
  const ids = accounts.map((item) => item.SK?.S?.slice("ACCOUNT#".length));
  const owned = await Promise.all(
    ids.flatMap((id) => [query(`BALANCE#${id}#`), query(`TRANSACTION#${id}#`)]),
  );
  return [...accounts, ...owned.flat()].map(({ PK, SK }) => ({
    PK: PK as { S: string },
    SK: SK as { S: string },
  }));
}

afterAll(async () => {
  if (!userId) return;
  // Through the request, so the Connection goes even when the test that added it failed first.
  const { Item } = await dynamodb.send(
    new GetItemCommand({
      TableName: out.TableName,
      Key: keys().request,
      ConsistentRead: true,
    }),
  );
  connectionId = Item?.id?.S ?? "";
  if (!connectionId) return;
  await scheduler.send(new DeleteScheduleCommand(schedule())).catch((error) => {
    if (!(error instanceof ResourceNotFoundException)) throw error;
  });
  // The syncs have ended by now: the tests wait for them.
  for (const Key of [...Object.values(keys()), ...(await syncedKeys())]) {
    await dynamodb.send(
      new DeleteItemCommand({ TableName: out.TableName, Key }),
    );
  }
});

it("offers the demo Institution in dev", async () => {
  const { data } = await screenApi(
    user,
    "{ institutions { id name brandColor signInMethods { id label credentialFields { name label secret } } } }",
  );
  expect(data?.institutions).toContainEqual(
    expect.objectContaining({
      id: "demo",
      name: "デモ銀行",
      brandColor: "#0F766E",
    }),
  );
});

it("adds a demo Connection once, under an ID the server mints, however often it is sent, and lists it", async () => {
  const connection = {
    id: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}$/),
    institution: "demo",
    name: "デモ銀行",
    status: { kind: "healthy", reason: null },
    lastSucceededAt: null,
    nextSyncAt: expect.any(String),
  };
  const added = await add();
  expect(added).toEqual({ data: { addConnection: connection } });
  connectionId =
    (added.data?.addConnection as { id: string } | undefined)?.id ?? "";
  expect(connectionId).not.toBe(requestId);
  // Its first sync may have ended since, so the resend can return it synced.
  const { institution, name } = connection;
  const id = connectionId;
  expect(await add()).toMatchObject({
    data: { addConnection: { id, institution, name } },
  });

  const { data } = await screenApi(user, CONNECTIONS);
  const listed = ((data?.connections ?? []) as { id: string }[]).filter(
    (c) => c.id === connectionId,
  );
  expect(listed).toEqual([expect.objectContaining({ id, institution, name })]);
});

const ACCOUNTS =
  "{ accounts { id connectionId kind name balance { amount recordedAt } } }";
const TRANSACTIONS = `query ($accountId: ID!, $from: AWSDate!, $to: AWSDate!) {
  transactions(accountId: $accountId, from: $from, to: $to) {
    id status { kind postedOn } amount usedOn description
    revisions { amount usedOn description recordedAt }
  }
}`;
/** A day on the Japanese calendar, `days` before today. */
const jstDay = (days: number) =>
  new Date(Date.now() + (9 * 60 - days * 24 * 60) * 60_000)
    .toISOString()
    .slice(0, 10);
const TRANSACTION = `query ($connectionId: ID!, $accountId: ID!, $id: ID!) {
  transaction(connectionId: $connectionId, accountId: $accountId, id: $id) {
    id amount status { kind }
  }
}`;
let accountId: string;
let transactionId: string;

type Listed = {
  status?: unknown;
  lastSucceededAt?: string | null;
  nextSyncAt?: string | null;
};

/** The User's Connection as listed once `done` holds for it, or as last listed after `ms`. */
async function listedOnce(
  done: (listed: Listed) => boolean,
  ms = 90_000,
): Promise<Listed> {
  let listed: Listed = {};
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    const { data } = await screenApi(user, CONNECTIONS);
    listed =
      ((data?.connections ?? []) as (Listed & { id: string })[]).find(
        (c) => c.id === connectionId,
      ) ?? {};
    if (done(listed)) break;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return listed;
}
/** When the latest sync a test waited for succeeded. */
let lastSyncedAt: string;
const syncedAgain = (c: Listed) =>
  Boolean(c.lastSucceededAt) && c.lastSucceededAt !== lastSyncedAt;

it("syncs the demo Connection right after it is added", async () => {
  const synced = await listedOnce((c) => Boolean(c.lastSucceededAt));
  expect(synced).toMatchObject({
    status: { kind: "healthy", reason: null },
    lastSucceededAt: expect.any(String),
  });
  lastSyncedAt = synced.lastSucceededAt as string;
}, 120_000);

it("schedules the demo Connection's sync daily, at its next sync time on Japan time", async () => {
  const { nextSyncAt } = await listedOnce(() => true);
  // 06:MM on Japan time is 21:MM in UTC.
  const next = new Date(nextSyncAt as string);
  expect(next.getUTCHours()).toBe(21);
  const found = await scheduler.send(new GetScheduleCommand(schedule()));
  expect(found).toMatchObject({
    ScheduleExpression: `cron(${next.getUTCMinutes()} 6 * * ? *)`,
    ScheduleExpressionTimezone: "Asia/Tokyo",
    State: "ENABLED",
    FlexibleTimeWindow: { Mode: "OFF" },
    Target: {
      Arn: out.SyncFunctionArn,
      RoleArn: out.SyncSchedulerRoleArn,
      RetryPolicy: { MaximumRetryAttempts: 0 },
    },
  });
  expect(JSON.parse(found.Target?.Input ?? "")).toEqual({
    userId,
    connectionId,
    trigger: "scheduled",
  });
});

it("refuses another User syncNow of the first User's Connection", async () => {
  expect(await screenApi(other, SYNC_NOW, { id: connectionId })).toMatchObject({
    data: null,
    errors: [expect.objectContaining({ message: "connectionNotFound" })],
  });
});

it("syncs the demo Connection again when the User asks", async () => {
  const { data, errors } = await screenApi(user, SYNC_NOW, {
    id: connectionId,
  });
  expect(errors).toBeUndefined();
  expect(data?.syncNow).toMatchObject({ id: connectionId });
  const synced = await listedOnce(syncedAgain);
  expect(synced).toMatchObject({ status: { kind: "healthy", reason: null } });
  expect(synced.lastSucceededAt).not.toBe(lastSyncedAt);
  lastSyncedAt = synced.lastSucceededAt as string;
}, 120_000);

it("syncs the demo Connection when a schedule in the stage's group starts it", async () => {
  // A one-time copy of the daily schedule, due shortly: Scheduler assumes the real role, which its
  // trust policy allows only for this group, and invokes the sync as a scheduled run.
  const once = {
    GroupName: out.SyncScheduleGroup,
    Name: `smoke-${connectionId}`,
  };
  const due = new Date(Date.now() + 90_000).toISOString().slice(0, 19);
  await scheduler.send(
    new CreateScheduleCommand({
      ...once,
      ScheduleExpression: `at(${due})`,
      ScheduleExpressionTimezone: "UTC",
      FlexibleTimeWindow: { Mode: "OFF" },
      ActionAfterCompletion: "DELETE",
      Target: {
        Arn: out.SyncFunctionArn,
        RoleArn: out.SyncSchedulerRoleArn,
        Input: JSON.stringify({
          userId,
          connectionId,
          trigger: "scheduled",
        }),
        RetryPolicy: { MaximumRetryAttempts: 0 },
      },
    }),
  );
  try {
    const synced = await listedOnce(syncedAgain, 240_000);
    expect(synced).toMatchObject({ status: { kind: "healthy", reason: null } });
    expect(synced.lastSucceededAt).not.toBe(lastSyncedAt);
  } finally {
    await scheduler.send(new DeleteScheduleCommand(once)).catch((error) => {
      if (!(error instanceof ResourceNotFoundException)) throw error;
    });
  }
}, 300_000);

it("serves the demo Account with its Balance and Transactions", async () => {
  const { data } = await screenApi(user, ACCOUNTS);
  const accounts = (data?.accounts ?? []) as {
    id: string;
    connectionId: string;
  }[];
  const found = accounts.filter((a) => a.connectionId === connectionId);
  expect(found).toEqual([
    {
      id: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{26}$/),
      connectionId,
      kind: "bank",
      name: "普通預金",
      balance: { amount: 1_234_567, recordedAt: expect.any(String) },
    },
  ]);
  accountId = found[0]?.id as string;

  const transactions = await screenApi(user, TRANSACTIONS, {
    accountId,
    from: jstDay(45),
    to: jstDay(0),
  });
  const listed = (transactions.data?.transactions ?? []) as {
    id: string;
    usedOn: string;
    amount: number;
    description: string;
    status: { kind: string };
    revisions: unknown[];
  }[];
  expect(listed.map((t) => [t.amount, t.status.kind])).toEqual([
    [-648, "pending"],
    [-7_700, "posted"],
    [-15_000, "posted"],
    [-20_000, "posted"],
    [-48_210, "posted"],
    [285_000, "posted"],
    [-12_000, "posted"],
    [-12_000, "posted"],
  ]);
  // The demo reads the same contents at every sync, so each keeps the one Revision its first sync
  // recorded, which is its current contents.
  for (const { amount, usedOn, description, revisions } of listed) {
    expect(revisions).toEqual([
      { amount, usedOn, description, recordedAt: expect.any(String) },
    ]);
  }
  transactionId = listed[0]?.id as string;
});

const OFFSETS = `query ($accountId: ID!, $from: AWSDate!, $to: AWSDate!) {
  transactions(accountId: $accountId, from: $from, to: $to) {
    amount offset { cardAccountId month }
  }
}`;
const DELETE = `mutation ($id: ID!) { deleteConnection(connectionId: $id) }`;

/** Polls `read` every 3 seconds until `done` holds for what it gives, or `ms` pass. */
async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  ms = 120_000,
): Promise<T> {
  let value = await read();
  for (
    const deadline = Date.now() + ms;
    !done(value) && Date.now() < deadline;
  ) {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    value = await read();
  }
  return value;
}

it("offsets the bank's debit of a demo card's Statement once the card syncs, and no longer once it is deleted", async () => {
  const added = await screenApi(user, ADD, {
    input: {
      requestId: randomUUID(),
      institution: "demo",
      name: "",
      signInMethod: "loginId",
      credentials: [
        { name: "loginId", value: `card-${randomUUID()}` },
        { name: "password", value: randomUUID() },
      ],
    },
  });
  const card = (added.data?.addConnection as { id: string } | undefined)?.id;
  expect(card).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  const listed = async () => {
    const { data } = await screenApi(user, CONNECTIONS);
    return ((data?.connections ?? []) as (Listed & { id: string })[]).find(
      (c) => c.id === card,
    );
  };
  const offsets = async () => {
    const { data } = await screenApi(user, OFFSETS, {
      accountId,
      from: jstDay(45),
      to: jstDay(0),
    });
    return ((data?.transactions ?? []) as { amount: number; offset: unknown }[])
      .filter((t) => t.offset)
      .map((t) => [t.amount, t.offset]);
  };
  try {
    expect(
      await until(listed, (c) => Boolean(c?.lastSucceededAt)),
    ).toMatchObject({ status: { kind: "healthy", reason: null } });
    const { data } = await screenApi(user, ACCOUNTS);
    const paid = (
      (data?.accounts ?? []) as {
        id: string;
        connectionId: string;
        name: string;
      }[]
    ).find((a) => a.connectionId === card && a.name === "デモカード");
    // The demo's other debits are each one of two candidates, and stay unmatched.
    expect(await offsets()).toEqual([
      [
        -48_210,
        {
          cardAccountId: paid?.id,
          month: expect.stringMatching(/^\d{4}-\d{2}$/),
        },
      ],
    ]);
  } finally {
    // The deletion run matches again first, then deletes the card with its Statements.
    await screenApi(user, DELETE, { id: card });
  }
  expect(await until(listed, (c) => c === undefined)).toBeUndefined();
  expect(await offsets()).toEqual([]);
}, 300_000);

it("reads one of the demo Account's Transactions by its ID, through GSI1", async () => {
  const ids = { connectionId, accountId, id: transactionId };
  expect(await screenApi(user, TRANSACTION, ids)).toEqual({
    data: {
      transaction: {
        id: transactionId,
        amount: -648,
        status: { kind: "pending" },
      },
    },
  });
  // Not under another Account, nor for another User.
  expect(
    await screenApi(user, TRANSACTION, { ...ids, accountId: connectionId }),
  ).toEqual({ data: { transaction: null } });
  expect(await screenApi(other, TRANSACTION, ids)).toEqual({
    data: { transaction: null },
  });
});

it("shows another User none of the first User's Accounts or Transactions", async () => {
  const accounts = await screenApi(other, ACCOUNTS);
  expect(accounts.data?.accounts).toEqual(
    expect.not.arrayContaining([expect.objectContaining({ id: accountId })]),
  );
  const transactions = await screenApi(other, TRANSACTIONS, {
    accountId,
    from: jstDay(40),
    to: jstDay(0),
  });
  expect(transactions).toEqual({ data: { transactions: [] } });
});

it("starts the sync container image", async () => {
  const { FunctionError, Payload } = await new LambdaClient({
    region: REGION,
  }).send(
    new InvokeCommand({
      FunctionName: out.SyncFunction,
      // A Connection no one has: the run starts, finds nothing to sync and ends.
      Payload: JSON.stringify({
        userId,
        connectionId: "00000000000000000000000000",
        trigger: "manual",
      }),
    }),
  );
  expect(FunctionError).toBeUndefined();
  expect(new TextDecoder().decode(Payload)).toBe("null");
}, 120_000);

it("opens the browser a bank's Scraper drives, on a blank page", async () => {
  const { FunctionError, Payload } = await new LambdaClient({
    region: REGION,
  }).send(
    new InvokeCommand({
      FunctionName: out.SyncFunction,
      Payload: JSON.stringify({ probe: "browser" }),
    }),
  );
  expect(FunctionError).toBeUndefined();
  expect(JSON.parse(new TextDecoder().decode(Payload))).toEqual({
    opened: true,
  });
}, 120_000);

it("stores no Credential in plain text", async () => {
  const { Item } = await dynamodb.send(
    new GetItemCommand({ TableName: out.TableName, Key: keys().credentials }),
  );
  expect(Item?.ciphertext?.B).toBeDefined();
  const stored = Buffer.concat(
    Object.values(Item ?? {}).map((value) =>
      value.B ? Buffer.from(value.B) : Buffer.from(JSON.stringify(value)),
    ),
  );
  for (const value of Object.values(credentials)) {
    expect(stored.includes(value)).toBe(false);
  }
});

it("shows another User none of the first User's Connections", async () => {
  const { data } = await screenApi(other, CONNECTIONS);
  expect(data?.connections).toEqual(
    expect.not.arrayContaining([expect.objectContaining({ id: connectionId })]),
  );
});

it("lets only the sync generate MACs of Institutions' keys, and nobody check one", async () => {
  const { Policy } = await new KMSClient({ region: REGION }).send(
    new GetKeyPolicyCommand({ KeyId: out.InstitutionKeyMacKeyArn }),
  );
  type Statement = {
    Effect: string;
    Principal?: { AWS?: string | string[] } | string;
    Action: string | string[];
    Condition?: object;
  };
  const statements = (JSON.parse(Policy ?? "{}") as { Statement: Statement[] })
    .Statement;
  const everyone = ({ Principal }: Statement) =>
    Principal === "*" ||
    (typeof Principal === "object" && [Principal.AWS].flat().includes("*"));
  const denied = (action: string) =>
    statements
      .filter(
        (statement) =>
          statement.Effect === "Deny" &&
          everyone(statement) &&
          [statement.Action].flat().includes(action),
      )
      .map((statement) => statement.Condition);
  expect(denied("kms:GenerateMac")).toEqual([
    { ArnNotEquals: { "aws:PrincipalArn": out.SyncRoleArn } },
  ]);
  expect(denied("kms:VerifyMac")).toEqual([undefined]);
});

it("refuses the Screen API's role kms:Decrypt by the key policy's explicit deny", async () => {
  const { Policy } = await new KMSClient({ region: REGION }).send(
    new GetKeyPolicyCommand({ KeyId: out.CredentialsKeyArn }),
  );
  type Statement = {
    Effect: string;
    Principal?: { AWS?: string | string[] } | string;
    Action: string | string[];
    Condition?: object;
  };
  const statements = (JSON.parse(Policy ?? "{}") as { Statement: Statement[] })
    .Statement;
  const list = (value: string | string[] = []) => [value].flat();
  // A deny for every principal, and the Screen API's role not among any it exempts.
  const denies = statements.filter(
    (statement) =>
      statement.Effect === "Deny" &&
      list(statement.Action).includes("kms:Decrypt") &&
      (statement.Principal === "*" ||
        (typeof statement.Principal === "object" &&
          list(statement.Principal.AWS).includes("*"))) &&
      !JSON.stringify(statement.Condition ?? {}).includes(out.ScreenApiRoleArn),
  );
  expect(denies).not.toEqual([]);
  // Its one exemption is the sync's role.
  expect(denies.map((statement) => statement.Condition)).toContainEqual({
    ArnNotEquals: { "aws:PrincipalArn": out.SyncRoleArn },
  });

  // And IAM grants the role sealing, which is all it should do with the key.
  const { EvaluationResults } = await new IAMClient({ region: REGION }).send(
    new SimulatePrincipalPolicyCommand({
      PolicySourceArn: out.ScreenApiRoleArn,
      ActionNames: ["kms:GenerateDataKey"],
      ResourceArns: [out.CredentialsKeyArn],
    }),
  );
  expect(EvaluationResults?.[0]?.EvalDecision).toBe("allowed");
});

it("lets only the sync's role make a data key for a Remembered Device, by the key policy's explicit deny", async () => {
  const { Policy } = await new KMSClient({ region: REGION }).send(
    new GetKeyPolicyCommand({ KeyId: out.CredentialsKeyArn }),
  );
  type Statement = {
    Effect: string;
    Principal?: { AWS?: string | string[] } | string;
    Action: string | string[];
    Condition?: object;
  };
  const statements = (JSON.parse(Policy ?? "{}") as { Statement: Statement[] })
    .Statement;
  const list = (value: string | string[] = []) => [value].flat();
  const everyone = ({ Principal }: Statement) =>
    Principal === "*" ||
    (typeof Principal === "object" && list(Principal.AWS).includes("*"));
  // Every way to make a data key a Remembered Device's context would open with.
  const sealing = statements.filter(
    (statement) =>
      statement.Effect === "Deny" &&
      everyone(statement) &&
      ["kms:GenerateDataKey*", "kms:Encrypt", "kms:ReEncryptTo"].every(
        (action) => list(statement.Action).includes(action),
      ),
  );
  expect(sealing.map((statement) => statement.Condition)).toEqual([
    {
      ArnNotEquals: { "aws:PrincipalArn": out.SyncRoleArn },
      Null: { "kms:EncryptionContext:purpose": "false" },
    },
  ]);
  // Opening one is refused as opening Credentials is: by a deny on Decrypt under any context.
  expect(
    statements.filter(
      (statement) =>
        statement.Effect === "Deny" &&
        everyone(statement) &&
        list(statement.Action).includes("kms:Decrypt"),
    ),
  ).toMatchObject([
    { Condition: { ArnNotEquals: { "aws:PrincipalArn": out.SyncRoleArn } } },
  ]);
});

it("lets the Screen API's role create, move and delete schedules in its stage's group alone, passing the Scheduler's role to Scheduler alone", async () => {
  const iam = new IAMClient({ region: REGION });
  const decide = async (
    action: string,
    resource: string,
    passedTo = "scheduler.amazonaws.com",
  ) => {
    const { EvaluationResults } = await iam.send(
      new SimulatePrincipalPolicyCommand({
        PolicySourceArn: out.ScreenApiRoleArn,
        ActionNames: [action],
        ResourceArns: [resource],
        ContextEntries: [
          {
            ContextKeyName: "iam:PassedToService",
            ContextKeyType: "string",
            ContextKeyValues: [passedTo],
          },
        ],
      }),
    );
    return EvaluationResults?.[0]?.EvalDecision;
  };
  // The sync function's ARN names the region and account.
  const [, , , region, account] = out.SyncFunctionArn.split(":");
  const scheduleArn = (group: string) =>
    `arn:aws:scheduler:${region}:${account}:schedule/${group}/x`;
  expect(
    await decide(
      "scheduler:CreateSchedule",
      scheduleArn(out.SyncScheduleGroup),
    ),
  ).toBe("allowed");
  expect(
    await decide("scheduler:CreateSchedule", scheduleArn("MoneyBackward-prod")),
  ).not.toBe("allowed");
  for (const action of [
    "scheduler:UpdateSchedule",
    "scheduler:DeleteSchedule",
  ]) {
    expect(await decide(action, scheduleArn(out.SyncScheduleGroup))).toBe(
      "allowed",
    );
    expect(await decide(action, scheduleArn("MoneyBackward-prod"))).not.toBe(
      "allowed",
    );
  }
  expect(await decide("iam:PassRole", out.SyncSchedulerRoleArn)).toBe(
    "allowed",
  );
  expect(
    await decide(
      "iam:PassRole",
      out.SyncSchedulerRoleArn,
      "lambda.amazonaws.com",
    ),
  ).not.toBe("allowed");
  expect(await decide("iam:PassRole", out.SyncRoleArn)).not.toBe("allowed");
});
