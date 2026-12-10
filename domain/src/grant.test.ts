import { describe, expect, it } from "vitest";
import {
  type AccountId,
  type ClientId,
  canRead,
  canReadConnectionStatus,
  type Grant,
  type GrantedAccounts,
  type UserId,
} from "./index";

const user = "u1" as UserId;
const stranger = "u2" as UserId;
const chosen = "a1" as AccountId;
const other = "a2" as AccountId;

const grant = (accounts: GrantedAccounts): Grant => ({
  userId: user,
  clientId: "cl1" as ClientId,
  scopes: new Set(["accounts", "transactions", "connectionStatus"]),
  accounts,
});
const all = grant({ kind: "all" });
const listed = grant({ kind: "chosen", ids: new Set([chosen]) });

describe("a Grant", () => {
  it("lets the Client read a chosen Account within a granted Scope", () => {
    expect(canRead(listed, "transactions", chosen, user)).toBe(true);
  });

  it("refuses a Scope that was not granted", () => {
    expect(canRead(listed, "balances", chosen, user)).toBe(false);
  });

  it("refuses an Account outside its list, including one found later", () => {
    expect(canRead(listed, "transactions", other, user)).toBe(false);
  });

  it("covers every Account of the User when given for all", () => {
    expect(canRead(all, "transactions", other, user)).toBe(true);
  });

  it("never covers an Account of another User", () => {
    expect(canRead(all, "transactions", other, stranger)).toBe(false);
    expect(canRead(listed, "transactions", chosen, stranger)).toBe(false);
  });

  it("shows the status of a Connection only when it holds a covered Account", () => {
    expect(canReadConnectionStatus(listed, [chosen, other], user)).toBe(true);
    expect(canReadConnectionStatus(listed, [other], user)).toBe(false);
    expect(canReadConnectionStatus(all, [other], stranger)).toBe(false);
  });
});
