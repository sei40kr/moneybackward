import { createECDH, randomBytes, randomUUID } from "node:crypto";
import {
  CloudWatchLogsClient,
  FilterLogEventsCommand,
} from "@aws-sdk/client-cloudwatch-logs";
import { AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import {
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { GetAccountCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REGION } from "../lib/region";
import {
  cognito,
  devOutputs,
  type Outputs,
  prepareSmokeUser,
  type SmokeUser,
  signInAs,
} from "./stack";

// Story 7 on dev: the notification fields answer through AppSync, a sync that needs the User
// emails them once through SES, and a User keeps at most 10 Push Subscriptions (docs/adr/0015,
// docs/adr/0016). The smoke User is an SES mailbox simulator address, so SES delivers to it even
// in the sandbox.

const dynamodb = new DynamoDBClient({ region: REGION });
const ses = new SESv2Client({ region: REGION });
let out: Outputs;
let user: SmokeUser;
let userId: string;
/** The Connections the tests added, deleted after them through deleteConnection. */
const added: string[] = [];

async function screenApi(
  query: string,
  variables: object = {},
): Promise<{ data?: Record<string, unknown> | null; errors?: unknown[] }> {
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

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `read` until `done` holds for what it returns, or `ms` pass. */
async function until<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  ms = 120_000,
) {
  let value = await read();
  for (
    const deadline = Date.now() + ms;
    !done(value) && Date.now() < deadline;
  ) {
    await pause(3_000);
    value = await read();
  }
  return value;
}

type Status = { kind: string; reason: string | null } | undefined;
async function statusOf(id: string): Promise<Status> {
  const { data } = await screenApi(
    "{ connections { id status { kind reason } } }",
  );
  return (
    (data?.connections ?? []) as { id: string; status: NonNullable<Status> }[]
  ).find((c) => c.id === id)?.status;
}

/** Adds a demo Connection signing in as `loginId`; addConnection starts its first sync. */
async function addDemo(loginId: string): Promise<string> {
  const { data, errors } = await screenApi(
    "mutation ($input: AddConnectionInput!) { addConnection(input: $input) { id } }",
    {
      input: {
        requestId: randomUUID(),
        institution: "demo",
        name: "",
        signInMethod: "loginId",
        credentials: [
          { name: "loginId", value: `${loginId}-smoke-${randomUUID()}` },
          { name: "password", value: randomUUID() },
        ],
      },
    },
  );
  expect(errors).toBeUndefined();
  const id = (data?.addConnection as { id: string } | undefined)?.id ?? "";
  added.push(id);
  return id;
}

/** The emails SES sent from the account in the last 24 hours. */
async function sent(): Promise<number> {
  const { SendQuota } = await ses.send(new GetAccountCommand({}));
  return SendQuota?.SentLast24Hours ?? 0;
}

/** What the sync logged since `since` of a notification it could not send. */
async function unsent(since: number): Promise<string[]> {
  const { events = [] } = await new CloudWatchLogsClient({
    region: REGION,
  }).send(
    new FilterLogEventsCommand({
      logGroupName: `/aws/lambda/${out.SyncFunction}`,
      startTime: since,
      filterPattern: '"A notification was not sent"',
    }),
  );
  return events.map((e) => e.message ?? "");
}

async function subscriptionItems() {
  const { Items = [] } = await dynamodb.send(
    new QueryCommand({
      TableName: out.TableName,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: {
        ":pk": { S: `USER#${userId}` },
        ":sk": { S: "PUSH_SUBSCRIPTION#" },
      },
      ConsistentRead: true,
    }),
  );
  return Items.map((item) => item.endpoint?.S);
}

/** A subscription as a browser makes one, on an endpoint no device holds. */
function deviceSubscription() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/smoke-${randomUUID()}`,
    p256dh: ecdh.getPublicKey().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

const SUBSCRIBE =
  "mutation ($input: PushSubscriptionInput!) { subscribePush(input: $input) }";
const UNSUBSCRIBE =
  "mutation ($endpoint: String!) { unsubscribePush(endpoint: $endpoint) }";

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
  for (const id of added) {
    // A sync waiting on a Challenge holds the Connection until it ends.
    if ((await statusOf(id))?.kind === "awaitingChallenge") {
      await screenApi(
        "mutation ($id: ID!) { skipChallenge(connectionId: $id) { id } }",
        { id },
      );
      await until(
        () => statusOf(id),
        (s) => s?.kind !== "awaitingChallenge",
      );
    }
    await screenApi(
      "mutation ($id: ID!) { deleteConnection(connectionId: $id) }",
      { id },
    );
  }
  for (const id of added) {
    expect(
      await until(
        () => statusOf(id),
        (s) => s === undefined,
      ),
    ).toBeUndefined();
  }
}, 300_000);

it("reads and changes the notification settings through AppSync", async () => {
  const SETTINGS = "{ notificationSettings { email pushPublicKey } }";
  const SET =
    "mutation ($enabled: Boolean!) { setEmailNotifications(enabled: $enabled) { email } }";
  const { data, errors } = await screenApi(SETTINGS);
  expect(errors).toBeUndefined();
  const settings = data?.notificationSettings as {
    email: boolean;
    pushPublicKey: string;
  };
  expect(settings.email).toBe(true);
  // An uncompressed P-256 point, base64url: the key the deploy made once.
  expect(settings.pushPublicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);

  expect((await screenApi(SET, { enabled: false })).data).toEqual({
    setEmailNotifications: { email: false },
  });
  expect((await screenApi(SETTINGS)).data?.notificationSettings).toMatchObject({
    email: false,
  });
  expect((await screenApi(SET, { enabled: true })).data).toEqual({
    setEmailNotifications: { email: true },
  });
});

it("keeps one item per subscribed device, and the newest 10", async () => {
  const devices = Array.from({ length: 11 }, deviceSubscription);
  try {
    expect((await screenApi(SUBSCRIBE, { input: devices[0] })).data).toEqual({
      subscribePush: true,
    });
    expect(await subscriptionItems()).toEqual([devices[0]?.endpoint]);
    // The same device again adds nothing.
    await screenApi(SUBSCRIBE, { input: devices[0] });
    expect(await subscriptionItems()).toHaveLength(1);

    for (const device of devices.slice(1)) {
      await screenApi(SUBSCRIBE, { input: device });
    }
    const kept = await subscriptionItems();
    expect(kept).toHaveLength(10);
    expect(kept).not.toContain(devices[0]?.endpoint);
    expect(new Set(kept)).toEqual(
      new Set(devices.slice(1).map((d) => d.endpoint)),
    );

    // A host that is not a push service is refused, as the sync would POST to it.
    const { errors } = await screenApi(SUBSCRIBE, {
      input: {
        ...deviceSubscription(),
        endpoint: "https://169.254.169.254/latest",
      },
    });
    expect(errors).toEqual([
      expect.objectContaining({ message: "invalidSubscription" }),
    ]);
  } finally {
    for (const { endpoint } of devices) {
      await screenApi(UNSUBSCRIBE, { endpoint });
    }
  }
  expect(await subscriptionItems()).toEqual([]);
});

describe("email through SES", () => {
  let rejected: string;

  it("emails the User once a sync's Credentials are rejected", async () => {
    const before = await sent();
    const since = Date.now();
    rejected = await addDemo("reject");
    expect(
      await until(
        () => statusOf(rejected),
        (s) => s?.kind === "paused",
      ),
    ).toEqual({ kind: "paused", reason: "credentialsRejected" });
    expect(await until(sent, (n) => n > before)).toBe(before + 1);
    expect(await unsent(since)).toEqual([]);
    const { Item } = await dynamodb.send(
      new GetItemCommand({
        TableName: out.TableName,
        Key: {
          PK: { S: `USER#${userId}` },
          SK: { S: `CONNECTION#${rejected}` },
        },
        ConsistentRead: true,
      }),
    );
    expect(Item?.notifiedFailure?.S).toBe("credentialsRejected");
  }, 240_000);

  it("does not email again when the same failure repeats", async () => {
    const before = await sent();
    const since = Date.now();
    // The screens refuse a manual sync of rejected Credentials; the sync itself takes one.
    const { Payload, FunctionError } = await new LambdaClient({
      region: REGION,
    }).send(
      new InvokeCommand({
        FunctionName: out.SyncFunction,
        Payload: JSON.stringify({
          userId,
          connectionId: rejected,
          trigger: "manual",
        }),
      }),
    );
    expect(FunctionError).toBeUndefined();
    expect(JSON.parse(new TextDecoder().decode(Payload))).toEqual({
      kind: "paused",
      reason: "credentialsRejected",
    });
    await pause(60_000);
    expect(await sent()).toBeLessThanOrEqual(before);
    expect(await unsent(since)).toEqual([]);
  }, 240_000);

  it("emails the User at once when a sync waits on a one-time password", async () => {
    const before = await sent();
    const since = Date.now();
    const id = await addDemo("otp");
    expect(
      await until(
        () => statusOf(id),
        (s) => s?.kind === "awaitingChallenge",
      ),
    ).toMatchObject({ kind: "awaitingChallenge" });
    expect(await until(sent, (n) => n > before)).toBe(before + 1);
    expect(await unsent(since)).toEqual([]);
    await screenApi(
      "mutation ($id: ID!) { skipChallenge(connectionId: $id) { id } }",
      { id },
    );
    expect(
      await until(
        () => statusOf(id),
        (s) => s?.kind === "failing",
      ),
    ).toEqual({ kind: "failing", reason: "challengeUnanswered" });
  }, 300_000);
});
