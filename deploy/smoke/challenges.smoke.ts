import { createHash, randomUUID } from "node:crypto";
import {
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { AdminGetUserCommand } from "@aws-sdk/client-cognito-identity-provider";
import { IAMClient, SimulatePrincipalPolicyCommand } from "@aws-sdk/client-iam";
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  DeleteScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
} from "@aws-sdk/client-scheduler";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REGION } from "../lib/region";
import { subscribe } from "./realtime";
import {
  cognito,
  devOutputs,
  type Outputs,
  prepareSmokeUser,
  type SmokeUser,
  signInAs,
} from "./stack";

// The demo's Challenges (infrastructure/src/scrapers/demo.ts): a login ID starting "otp" asks for
// a one-time password, one starting "question" asks for a card's security code, one starting
// "captcha" shows a CAPTCHA, and one starting "approval" asks for an approval by a QR code it
// renews every 30 seconds.
const DEMO_ONE_TIME_PASSWORD = "123456";
const DEMO_QUESTION_ANSWER = "742";
const DEMO_CAPTCHA_TEXT = "Mk7pQ";

const dynamodb = new DynamoDBClient({ region: REGION });
const scheduler = new SchedulerClient({ region: REGION });
let out: Outputs;
let user: SmokeUser;
let other: SmokeUser;
let userId: string;
/**
 * The requests the tests sent to add Connections, recorded before each is sent, so whatever one
 * added is removed after even when the test failed before reading the Connection's ID.
 */
const requests: string[] = [];

const idToken = async (as: SmokeUser) =>
  (await signInAs(out, as)).AuthenticationResult?.IdToken as string;

/** Calls the Screen API as the web app does, with the User's ID token. */
async function screenApi(
  as: SmokeUser,
  query: string,
  variables: object = {},
): Promise<{ data?: Record<string, unknown> | null; errors?: unknown[] }> {
  const response = await fetch(out.ScreenApiUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: await idToken(as),
    },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

const ADD = `mutation ($input: AddConnectionInput!) { addConnection(input: $input) { id } }`;
const CONNECTIONS = `{ connections {
  id status { kind reason } lastSucceededAt
  challenge { id kind hint expiresAt imageUrl }
} }`;
const APPROVE = `mutation ($id: ID!) { approveChallenge(connectionId: $id) { id } }`;
const ANSWER = `mutation ($id: ID!, $answer: String!) { answerChallenge(connectionId: $id, answer: $answer) { id } }`;
const PUBLISH = `mutation ($input: ConnectionChangeInput!) {
  publishConnectionChange(input: $input) { userId connectionId status }
}`;
const CHANGES =
  "subscription { connectionChanged { userId connectionId status } }";

type Listed = {
  id: string;
  status: { kind: string; reason: string | null };
  lastSucceededAt: string | null;
  challenge: {
    kind: string;
    hint: string | null;
    expiresAt: string;
    imageUrl: string | null;
  } | null;
};

/** Adds a demo Connection signing in as `loginId`; addConnection starts its first sync. */
async function addDemo(loginId: string): Promise<string> {
  const requestId = randomUUID();
  requests.push(requestId);
  const { data, errors } = await screenApi(user, ADD, {
    input: {
      requestId,
      institution: "demo",
      name: "",
      signInMethod: "loginId",
      credentials: [
        { name: "loginId", value: loginId },
        { name: "password", value: randomUUID() },
      ],
    },
  });
  expect(errors).toBeUndefined();
  return (data?.addConnection as { id: string } | undefined)?.id ?? "";
}

/** The User's Connection as listed once `done` holds for it. */
async function listedOnce(
  as: SmokeUser,
  id: string,
  done: (listed: Listed | undefined) => boolean,
  ms = 120_000,
): Promise<Listed | undefined> {
  let listed: Listed | undefined;
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    const { data } = await screenApi(as, CONNECTIONS);
    listed = ((data?.connections ?? []) as Listed[]).find((c) => c.id === id);
    if (done(listed)) break;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return listed;
}
const waiting = (c: Listed | undefined) =>
  c?.status.kind === "awaitingChallenge";
const ended = (c: Listed | undefined) =>
  Boolean(c?.lastSucceededAt) || c?.status.kind === "failing";

/** The answer items stored for the Connection's Challenges. */
async function answerItems(connectionId: string) {
  const { Items } = await dynamodb.send(
    new QueryCommand({
      TableName: out.ChallengeAnswersTable,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: {
        ":pk": { S: `USER#${userId}` },
        ":sk": { S: `ANSWER#${connectionId}#` },
      },
    }),
  );
  return Items ?? [];
}

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
  other = await prepareSmokeUser(out, out.SmokeOtherUserSecretArn);
  const { Username } = await cognito.send(
    new AdminGetUserCommand({
      UserPoolId: out.UserPoolId,
      Username: user.username,
    }),
  );
  userId = Username as string;
});

afterAll(async () => {
  const pk = { S: `USER#${userId}` };
  for (const requestId of requests) {
    const request = { PK: pk, SK: { S: `REQUEST#${requestId}` } };
    const { Item } = await dynamodb.send(
      new GetItemCommand({
        TableName: out.TableName,
        Key: request,
        ConsistentRead: true,
      }),
    );
    const id = Item?.id?.S;
    if (!id) continue;
    await scheduler
      .send(
        new DeleteScheduleCommand({
          GroupName: out.SyncScheduleGroup,
          Name: createHash("sha256").update(`${userId}/${id}`).digest("hex"),
        }),
      )
      .catch((error) => {
        if (!(error instanceof ResourceNotFoundException)) throw error;
      });
    const { Items: accounts = [] } = await dynamodb.send(
      new QueryCommand({
        TableName: out.TableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        FilterExpression: "connectionId = :id",
        ExpressionAttributeValues: {
          ":pk": pk,
          ":sk": { S: "ACCOUNT#" },
          ":id": { S: id },
        },
      }),
    );
    const owned = [
      `CONNECTION#${id}`,
      `CREDENTIALS#${id}`,
      `REQUEST#${requestId}`,
    ];
    for (const account of accounts) {
      const accountId = account.SK?.S?.slice("ACCOUNT#".length);
      owned.push(account.SK?.S as string);
      for (const prefix of [
        `BALANCE#${accountId}#`,
        `TRANSACTION#${accountId}#`,
      ]) {
        const { Items = [] } = await dynamodb.send(
          new QueryCommand({
            TableName: out.TableName,
            KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
            ExpressionAttributeValues: { ":pk": pk, ":sk": { S: prefix } },
          }),
        );
        owned.push(...Items.map((item) => item.SK?.S as string));
      }
    }
    for (const sk of owned) {
      await dynamodb.send(
        new DeleteItemCommand({
          TableName: out.TableName,
          Key: { PK: pk, SK: { S: sk } },
        }),
      );
    }
    // The CAPTCHA images the sync stored for the Connection's Challenges.
    const s3 = new S3Client({ region: REGION });
    const { Contents = [] } = await s3.send(
      new ListObjectsV2Command({
        Bucket: out.ChallengeImagesBucket,
        Prefix: `${userId}/${id}/`,
      }),
    );
    if (Contents.length > 0) {
      await s3.send(
        new DeleteObjectsCommand({
          Bucket: out.ChallengeImagesBucket,
          Delete: { Objects: Contents.map(({ Key }) => ({ Key })) },
        }),
      );
    }
    for (const item of await answerItems(id)) {
      await dynamodb.send(
        new DeleteItemCommand({
          TableName: out.ChallengeAnswersTable,
          Key: { PK: pk, SK: item.SK as { S: string } },
        }),
      );
    }
  }
}, 120_000);

it("refuses a User the mutation only the sync may call", async () => {
  const { data, errors } = await screenApi(user, PUBLISH, {
    input: { userId, connectionId: randomUUID(), status: "healthy" },
  });
  expect(data?.publishConnectionChange ?? null).toBeNull();
  expect(errors).toEqual([
    expect.objectContaining({ errorType: "Unauthorized" }),
  ]);
});

it("lets the Screen API's role give an answer, never one that returns the answer it replaced", async () => {
  const [, , , region, account] = out.SyncFunctionArn.split(":");
  const table = `arn:aws:dynamodb:${region}:${account}:table/${out.ChallengeAnswersTable}`;
  const decide = async (action: string, returnValues?: string) => {
    const { EvaluationResults } = await new IAMClient({ region: REGION }).send(
      new SimulatePrincipalPolicyCommand({
        PolicySourceArn: out.ScreenApiRoleArn,
        ActionNames: [action],
        ResourceArns: [table],
        ContextEntries: returnValues
          ? [
              {
                ContextKeyName: "dynamodb:ReturnValues",
                ContextKeyType: "string",
                ContextKeyValues: [returnValues],
              },
            ]
          : [],
      }),
    );
    return EvaluationResults?.[0]?.EvalDecision;
  };
  expect(await decide("dynamodb:PutItem")).toBe("allowed");
  expect(await decide("dynamodb:PutItem", "NONE")).toBe("allowed");
  expect(await decide("dynamodb:PutItem", "ALL_OLD")).not.toBe("allowed");
  expect(await decide("dynamodb:GetItem")).not.toBe("allowed");
  expect(await decide("dynamodb:UpdateItem")).not.toBe("allowed");
});

describe.each([
  {
    kind: "oneTimePassword",
    loginId: "otp",
    hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
    accepted: DEMO_ONE_TIME_PASSWORD,
  },
  {
    kind: "question",
    loginId: "question",
    hint: "カード裏面に印字されているセキュリティコード（3桁）を入力してください。",
    accepted: DEMO_QUESTION_ANSWER,
  },
  {
    kind: "captcha",
    loginId: "captcha",
    hint: "大文字と小文字を区別します。",
    accepted: DEMO_CAPTCHA_TEXT,
  },
])("a demo Connection whose login asks for a $kind", (demo) => {
  let id: string;
  let mine: Awaited<ReturnType<typeof subscribe>>;
  let others: Awaited<ReturnType<typeof subscribe>>;

  beforeAll(async () => {
    mine = await subscribe(out.ScreenApiUrl, await idToken(user), CHANGES);
    others = await subscribe(out.ScreenApiUrl, await idToken(other), CHANGES);
    id = await addDemo(`${demo.loginId}-smoke-${randomUUID()}`);
  });
  afterAll(() => {
    mine?.close();
    others?.close();
  });

  it("waits on the Challenge, showing its kind, hint and deadline", async () => {
    const listed = await listedOnce(user, id, waiting);
    expect(listed?.status).toEqual({ kind: "awaitingChallenge", reason: null });
    expect(listed?.challenge).toMatchObject({
      kind: demo.kind,
      hint: demo.hint,
    });
    // The full answer window, less the time since the Challenge was raised.
    const left = Date.parse(listed?.challenge?.expiresAt ?? "") - Date.now();
    expect(left).toBeGreaterThan(8 * 60_000);
    expect(left).toBeLessThanOrEqual(10 * 60_000);
    if (demo.kind === "captcha") {
      const image = await fetch(listed?.challenge?.imageUrl ?? "");
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/svg+xml");
      expect(await image.text()).toContain("<svg");
    } else {
      expect(listed?.challenge?.imageUrl).toBeNull();
    }
  }, 150_000);

  it.runIf(demo.kind === "captcha")(
    "shows its image on the site's Challenge page, under the site's CSP",
    async () => {
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        const refused: string[] = [];
        page.on("console", (message) => {
          if (/Content Security Policy/i.test(message.text())) {
            refused.push(message.text());
          }
        });
        await page.goto(`${out.SiteUrl}/login/`);
        await page.getByLabel("メールアドレス").fill(user.username);
        await page
          .getByLabel("パスワード", { exact: true })
          .fill(user.password);
        await page
          .getByRole("button", { name: "ログイン", exact: true })
          .click();
        await page.getByRole("heading", { name: "接続" }).waitFor();
        await page.goto(`${out.SiteUrl}/connections/${id}/challenge/`);
        const image = page.getByRole("img", {
          name: "金融機関のサイトに表示された認証画像",
        });
        await image.waitFor();
        await page.waitForFunction(
          (img) => (img as HTMLImageElement | null)?.complete,
          await image.elementHandle(),
        );
        expect(
          await image.evaluate((img) => (img as HTMLImageElement).naturalWidth),
        ).toBeGreaterThan(0);
        expect(refused).toEqual([]);
      } finally {
        await browser.close();
      }
    },
  );

  it("is neither shown to nor answerable by another User", async () => {
    const { data } = await screenApi(other, CONNECTIONS);
    expect(data?.connections).toEqual(
      expect.not.arrayContaining([expect.objectContaining({ id })]),
    );
    expect(
      await screenApi(other, ANSWER, { id, answer: demo.accepted }),
    ).toMatchObject({
      data: null,
      errors: [expect.objectContaining({ message: "connectionNotFound" })],
    });
  });

  it("goes on with the User's answer and ends healthy, keeping the answer no longer", async () => {
    const { data, errors } = await screenApi(user, ANSWER, {
      id,
      answer: demo.accepted,
    });
    expect(errors).toBeUndefined();
    expect(data?.answerChallenge).toEqual({ id });
    // A second answer: refused as answered, or as no Challenge once the sync took the first.
    const again = await screenApi(user, ANSWER, { id, answer: "000000" });
    expect(again.errors).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^(challengeAnswered|noChallenge)$/),
      }),
    ]);

    const synced = await listedOnce(user, id, ended);
    expect(synced).toMatchObject({
      status: { kind: "healthy", reason: null },
      lastSucceededAt: expect.any(String),
      challenge: null,
    });
    const items = await answerItems(id);
    expect(items).toHaveLength(1);
    expect(items[0]).not.toHaveProperty("answer");
  }, 150_000);

  it("tells the User's subscription of each change, and the other User's of none", async () => {
    // Changes reach subscribers within moments of the sync saving them.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    const changes = mine.received
      .map((data) => data.connectionChanged as { connectionId: string })
      .filter((change) => change.connectionId === id);
    // The first change is the sync starting, before it knows of any Challenge.
    expect(changes).toEqual([
      { userId, connectionId: id, status: "healthy" },
      { userId, connectionId: id, status: "awaitingChallenge" },
      { userId, connectionId: id, status: "healthy" },
      { userId, connectionId: id, status: "healthy" },
    ]);
    expect(others.received).toEqual([]);
  });

  // Only the sync's role can open the device the first sync kept (docs/adr/0018); one it cannot
  // open is dropped, and the demo would ask again, leaving the sync waiting on the User.
  it("signs in again from the device it remembered, asking no Challenge", async () => {
    const before = await listedOnce(user, id, ended);
    const { errors } = await screenApi(
      user,
      `mutation ($id: ID!) { syncNow(connectionId: $id) { id } }`,
      { id },
    );
    expect(errors).toBeUndefined();
    const synced = await listedOnce(
      user,
      id,
      (c) =>
        waiting(c) ||
        (c?.lastSucceededAt ?? "") > (before?.lastSucceededAt ?? ""),
    );
    expect(synced).toMatchObject({
      status: { kind: "healthy", reason: null },
      challenge: null,
    });
    expect(synced?.lastSucceededAt).not.toBe(before?.lastSucceededAt);
  }, 150_000);
});

describe("a demo Connection whose login asks for an approval by QR code", () => {
  let id: string;
  let mine: Awaited<ReturnType<typeof subscribe>>;

  beforeAll(async () => {
    mine = await subscribe(out.ScreenApiUrl, await idToken(user), CHANGES);
    id = await addDemo(`approval-smoke-${randomUUID()}`);
  });
  afterAll(() => mine?.close());

  const code = async (listed: Listed | undefined) => {
    const image = await fetch(listed?.challenge?.imageUrl ?? "");
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/svg+xml");
    return image.text();
  };

  it("shows the code, and the next one in its place once it expires", async () => {
    const listed = await listedOnce(user, id, waiting);
    expect(listed?.challenge).toMatchObject({ kind: "approval" });
    expect(await code(listed)).toContain("デモ #1");
    // The demo renews its code every 30 seconds, and the sync looks every 2.
    await new Promise((resolve) => setTimeout(resolve, 35_000));
    expect(await code(await listedOnce(user, id, waiting))).toContain(
      "デモ #2",
    );
    const changes = mine.received
      .map((data) => data.connectionChanged as { connectionId: string })
      .filter((change) => change.connectionId === id);
    // Started, raised, then shown again with the new code.
    expect(changes.slice(0, 3)).toEqual([
      { userId, connectionId: id, status: "healthy" },
      { userId, connectionId: id, status: "awaitingChallenge" },
      { userId, connectionId: id, status: "awaitingChallenge" },
    ]);
  }, 150_000);

  it("takes an approval, not text, and ends healthy", async () => {
    expect(await screenApi(user, ANSWER, { id, answer: "x" })).toMatchObject({
      data: null,
      errors: [expect.objectContaining({ message: "wrongKind" })],
    });
    const { data, errors } = await screenApi(user, APPROVE, { id });
    expect(errors).toBeUndefined();
    expect(data?.approveChallenge).toEqual({ id });
    expect(await listedOnce(user, id, ended)).toMatchObject({
      status: { kind: "healthy" },
      challenge: null,
    });
  }, 150_000);
});
