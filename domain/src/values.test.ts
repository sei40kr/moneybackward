import { describe, expect, it } from "vitest";
import {
  accountId,
  calendarDate,
  connectionId,
  requestId,
  transactionId,
  yen,
} from "./index";

describe("Yen", () => {
  it("accepts whole yen of either sign", () => {
    expect(yen(-84230)).toEqual({ ok: true, value: -84230 });
  });

  it.each([1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])(
    "rejects %s",
    (amount) => {
      expect(yen(amount)).toEqual({ ok: false, error: "notSafeInteger" });
    },
  );
});

describe("CalendarDate", () => {
  it.each(["2026-02-28", "2028-02-29"])("accepts %s", (text) => {
    expect(calendarDate(text)).toEqual({ ok: true, value: text });
  });

  it.each(["2026-02-29", "2026/12/06", "2026-12-6"])("rejects %s", (text) => {
    expect(calendarDate(text)).toEqual({ ok: false, error: "invalidDate" });
  });
});

describe.each([
  ["ConnectionId", connectionId],
  ["AccountId", accountId],
  ["TransactionId", transactionId],
])("%s", (_, parse) => {
  it("accepts a ULID as the server mints it", () => {
    expect(parse("01KC4ZQ6R8S0V7T3W9X2Y5Z1AB")).toEqual({
      ok: true,
      value: "01KC4ZQ6R8S0V7T3W9X2Y5Z1AB",
    });
  });

  it.each([
    "01kc4zq6r8s0v7t3w9x2y5z1ab",
    "01KC4ZQ6R8S0V7T3W9X2Y5Z1A",
    "01KC4ZQ6R8S0V7T3W9X2Y5Z1AI",
    "0b7c2a1e-9d4f-4c3a-8e6b-2f1a0c9d8e7f",
    "01KC4ZQ6R8S0V7T3W9X2Y5Z#AB",
  ])("rejects %s", (text) => {
    expect(parse(text)).toEqual({ ok: false, error: "invalidId" });
  });
});

describe("RequestId", () => {
  it("takes a UUID in lower case, so every spelling of it is one request", () => {
    expect(requestId("0B7C2A1E-9D4F-4C3A-8E6B-2F1A0C9D8E7F")).toEqual({
      ok: true,
      value: "0b7c2a1e-9d4f-4c3a-8e6b-2f1a0c9d8e7f",
    });
  });

  it.each([
    "c#1",
    "01KC4ZQ6R8S0V7T3W9X2Y5Z1AB",
    "0b7c2a1e9d4f4c3a8e6b2f1a0c9d8e7f",
  ])("rejects %s", (text) => {
    expect(requestId(text)).toEqual({ ok: false, error: "invalidId" });
  });
});
