import { describe, expect, it } from "vitest";
import type { Transaction as ApiTransaction } from "../../generated/graphql";
import { err, ok } from "../../ports";
import { createScreenApiAccounts } from "./accounts";
import type { Call } from "./call";

const found: ApiTransaction = {
  id: "01KC4ZQ6R8S0V7T3W9X2Y5Z1C0",
  status: { kind: "posted", postedOn: "2026-12-08" },
  amount: -3480,
  usedOn: "2026-12-06",
  description: "AMAZON.CO.JP",
  revisions: [
    {
      amount: -3480,
      usedOn: "2026-12-06",
      description: "AMAZON.CO.JP",
      recordedAt: "2026-12-07T21:05:00.000Z",
    },
  ],
  offset: { cardAccountId: "01M6Q2FD004QC1SJ1DRY6Z1WWX", month: "2026-11" },
};

/** Answers every call with `data`, and records what each asked. */
const answering = (data: unknown) => {
  const asked: { query: string; variables: object | undefined }[] = [];
  const call: Call = async (query, variables, parse) => {
    asked.push({ query, variables });
    return ok(parse(data as never));
  };
  return { call, asked };
};

describe("the Screen API port's transaction", () => {
  it("asks for the Transaction by its Connection, Account and ID, and reads it", async () => {
    const { call, asked } = answering({ transaction: found });
    const result = await createScreenApiAccounts(call).transaction(
      "c",
      "a",
      "t",
    );
    expect(asked).toEqual([
      {
        query: expect.stringMatching(
          /transaction\(connectionId: \$connectionId[\s\S]*offset \{ cardAccountId month \}/,
        ),
        variables: { connectionId: "c", accountId: "a", id: "t" },
      },
    ]);
    expect(result).toEqual(
      ok({
        id: found.id,
        status: { kind: "posted", postedOn: "2026-12-08" },
        revisions: [
          {
            amount: -3480,
            usedOn: "2026-12-06",
            description: "AMAZON.CO.JP",
            recordedAt: new Date("2026-12-07T21:05:00.000Z"),
          },
        ],
        offset: found.offset,
      }),
    );
  });

  it("is null when the Screen API finds none", async () => {
    const { call } = answering({ transaction: null });
    expect(
      await createScreenApiAccounts(call).transaction("c", "a", "t"),
    ).toEqual(ok(null));
  });

  it("fails on any error from the Screen API", async () => {
    const call: Call = async () => err("internalError");
    expect(
      await createScreenApiAccounts(call).transaction("c", "a", "t"),
    ).toEqual(err("failed"));
  });
});
