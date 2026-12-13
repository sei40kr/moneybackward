import { createHash, randomUUID } from "node:crypto";
import {
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import {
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

// Story 8 on dev: a Connection whose Credentials the demo rejects pauses, and new Credentials,
// sealed with KMS, resume it and sync it at once, which keeps its Remembered Device sealed.

const dynamodb = new DynamoDBClient({ region: REGION });
const scheduler = new SchedulerClient({ region: REGION });
let out: Outputs;
let user: SmokeUser;
let userId: string;
let connectionId = "";

const addRequest = randomUUID();
const updateRequest = randomUUID();
/** The demo rejects a login ID starting with "reject" (infrastructure's DEMO_REJECTED_LOGIN_ID). */
const rejected = { loginId: `reject-${randomUUID()}`, password: randomUUID() };
const accepted = { loginId: `smoke-${randomUUID()}`, password: randomUUID() };
const fields = (credentials: Record<string, string>) =>
  Object.entries(credentials).map(([name, value]) => ({ name, value }));
const key = (sk: string) => ({
  PK: { S: `USER#${userId}` },
  SK: { S: sk },
});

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

const CONNECTION =
  "id status { kind reason } lastSucceededAt nextSyncAt syncing";
type Listed = {
  status?: { kind: string; reason: string | null };
  lastSucceededAt?: string | null;
  nextSyncAt?: string | null;
};

async function listedOnce(done: (listed: Listed) => boolean, ms = 90_000) {
  let listed: Listed = {};
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    const { data } = await screenApi(`{ connections { ${CONNECTION} } }`);
    listed =
      ((data?.connections ?? []) as (Listed & { id: string })[]).find(
        (c) => c.id === connectionId,
      ) ?? {};
    if (done(listed)) break;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return listed;
}

const sealedItem = async () =>
  (
    await dynamodb.send(
      new GetItemCommand({
        TableName: out.TableName,
        Key: key(`CREDENTIALS#${connectionId}`),
        ConsistentRead: true,
      }),
    )
  ).Item;

const UPDATE = `mutation ($input: UpdateCredentialsInput!) { updateCredentials(input: $input) { ${CONNECTION} } }`;
const update = () =>
  screenApi(UPDATE, {
    input: {
      requestId: updateRequest,
      connectionId,
      signInMethod: "loginId",
      credentials: fields(accepted),
    },
  });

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

afterAll(async () => {
  if (!connectionId) return;
  await scheduler
    .send(
      new DeleteScheduleCommand({
        GroupName: out.SyncScheduleGroup,
        Name: createHash("sha256")
          .update(`${userId}/${connectionId}`)
          .digest("hex"),
      }),
    )
    .catch((error) => {
      if (!(error instanceof ResourceNotFoundException)) throw error;
    });
  const owned = async (prefix: string) =>
    (
      await dynamodb.send(
        new QueryCommand({
          TableName: out.TableName,
          KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
          ExpressionAttributeValues: {
            ":pk": { S: `USER#${userId}` },
            ":sk": { S: prefix },
          },
        }),
      )
    ).Items ?? [];
  const accounts = (await owned("ACCOUNT#")).filter(
    (item) => item.connectionId?.S === connectionId,
  );
  const records = await Promise.all(
    accounts.flatMap((item) => {
      const id = item.SK?.S?.slice("ACCOUNT#".length);
      return [owned(`BALANCE#${id}#`), owned(`TRANSACTION#${id}#`)];
    }),
  );
  for (const Key of [
    key(`CONNECTION#${connectionId}`),
    key(`CREDENTIALS#${connectionId}`),
    key(`REQUEST#${addRequest}`),
    key(`REQUEST#${updateRequest}`),
    ...[...accounts, ...records.flat()].map(({ PK, SK }) => ({
      PK: PK as { S: string },
      SK: SK as { S: string },
    })),
  ]) {
    await dynamodb.send(
      new DeleteItemCommand({ TableName: out.TableName, Key }),
    );
  }
}, 120_000);

it("pauses a Connection whose Credentials the Institution rejects", async () => {
  const { data } = await screenApi(
    `mutation ($input: AddConnectionInput!) { addConnection(input: $input) { id } }`,
    {
      input: {
        requestId: addRequest,
        institution: "demo",
        name: "",
        signInMethod: "loginId",
        credentials: fields(rejected),
      },
    },
  );
  connectionId = (data?.addConnection as { id: string } | undefined)?.id ?? "";
  const paused = await listedOnce((c) => c.status?.kind === "paused");
  expect(paused).toMatchObject({
    status: { kind: "paused", reason: "credentialsRejected" },
    lastSucceededAt: null,
    nextSyncAt: null,
  });
}, 120_000);

it("keeps the schedule, whose runs sign in nowhere while it is paused", async () => {
  // The schedule stays; the sync it starts sees the pause and ends at once.
  await scheduler.send(
    new GetScheduleCommand({
      GroupName: out.SyncScheduleGroup,
      Name: createHash("sha256")
        .update(`${userId}/${connectionId}`)
        .digest("hex"),
    }),
  );
  const { FunctionError, Payload } = await new LambdaClient({
    region: REGION,
  }).send(
    new InvokeCommand({
      FunctionName: out.SyncFunction,
      Payload: JSON.stringify({ userId, connectionId, trigger: "scheduled" }),
    }),
  );
  expect(FunctionError).toBeUndefined();
  // The status the run ends in.
  expect(JSON.parse(new TextDecoder().decode(Payload))).toEqual({
    kind: "paused",
    reason: "credentialsRejected",
  });
}, 120_000);

it("refuses a manual sync until the Credentials are updated", async () => {
  expect(
    await screenApi(
      `mutation ($id: ID!) { syncNow(connectionId: $id) { id } }`,
      { id: connectionId },
    ),
  ).toMatchObject({
    errors: [expect.objectContaining({ message: "credentialsRejected" })],
  });
});

it("seals new Credentials with a fresh data key, resumes the Connection and syncs it at once", async () => {
  const old = await sealedItem();
  const { data, errors } = await update();
  expect(errors).toBeUndefined();
  expect(data?.updateCredentials).toMatchObject({
    status: { kind: "healthy", reason: null },
    nextSyncAt: expect.any(String),
    syncing: false,
  });

  const sealed = await sealedItem();
  expect(sealed?.ciphertext?.B).toBeDefined();
  expect(sealed?.encryptedDataKey?.B).not.toEqual(old?.encryptedDataKey?.B);
  const stored = Buffer.concat(
    Object.values(sealed ?? {}).map((value) =>
      value.B ? Buffer.from(value.B) : Buffer.from(JSON.stringify(value)),
    ),
  );
  for (const value of Object.values(accepted)) {
    expect(stored.includes(value)).toBe(false);
  }

  const synced = await listedOnce((c) => Boolean(c.lastSucceededAt));
  expect(synced).toMatchObject({ status: { kind: "healthy", reason: null } });
}, 120_000);

it("keeps the device the demo signed in from beside the Credentials", async () => {
  const device = (await sealedItem())?.rememberedDevice?.M;
  expect(device?.ciphertext?.B).toBeDefined();
  expect(device?.encryptedDataKey?.B).toBeDefined();
});

it("replaces nothing more when the same update is sent again", async () => {
  const before = await sealedItem();
  const { errors } = await update();
  expect(errors).toBeUndefined();
  expect((await sealedItem())?.encryptedDataKey?.B).toEqual(
    before?.encryptedDataKey?.B,
  );
});
