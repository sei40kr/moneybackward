import type { UserId } from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { localTable } from "./local";
import { DynamoDbPasswordChanges } from "./password-changes";

const table = localTable();
const user = "u1" as UserId;

describe("DynamoDbPasswordChanges", () => {
  it("keeps the last change", async () => {
    const passwords = new DynamoDbPasswordChanges(table.db, table.name);
    expect(await passwords.lastChangedAt(user)).toBeUndefined();
    await passwords.record(user, new Date("2026-12-10T00:00:00.000Z"));
    await passwords.record(user, new Date("2026-12-11T00:00:00.000Z"));
    expect(await passwords.lastChangedAt(user)).toEqual(
      new Date("2026-12-11T00:00:00.000Z"),
    );
  });
});
