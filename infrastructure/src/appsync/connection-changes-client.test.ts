import {
  type ConnectionId,
  newConnection,
  type UserId,
} from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { AppSyncConnectionChanges } from "./connection-changes-client";

const url = "https://abc.appsync-api.ap-northeast-1.amazonaws.com/graphql";
const connection = newConnection(
  "c1" as ConnectionId,
  "u1" as UserId,
  "demo",
  "デモ銀行",
);

function setup(reply: Response) {
  const sent: { url: string; init: RequestInit }[] = [];
  const changes = new AppSyncConnectionChanges(
    url,
    "ap-northeast-1",
    async () => ({ accessKeyId: "AKID", secretAccessKey: "secret" }),
    async (url, init) => {
      sent.push({ url: String(url), init: init ?? {} });
      return reply;
    },
  );
  return { changes, sent };
}

describe("publishing a Connection's change", () => {
  it("calls the IAM-only mutation with the User, the Connection and its status, signed for AppSync", async () => {
    const { changes, sent } = setup(
      Response.json({ data: { publishConnectionChange: {} } }),
    );
    await changes.publish(connection);
    const [request] = sent;
    expect(request?.url).toBe(url);
    const body = JSON.parse(String(request?.init.body));
    expect(body.query).toContain("publishConnectionChange");
    expect(body.variables).toEqual({
      input: { userId: "u1", connectionId: "c1", status: "healthy" },
    });
    const headers = request?.init.headers as Record<string, string>;
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/ap-northeast-1\/appsync\/aws4_request/,
    );
  });

  it("sends it with a timeout, so a sync never hangs on AppSync", async () => {
    const { changes, sent } = setup(Response.json({}));
    await changes.publish(connection);
    const { signal } = sent[0]?.init ?? {};
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("throws when AppSync refuses it", async () => {
    const { changes } = setup(
      Response.json({ errors: [{ errorType: "Unauthorized" }] }),
    );
    await expect(changes.publish(connection)).rejects.toThrow("Unauthorized");
  });
});
