import type { Session, SessionId, UserId } from "@moneybackward/domain";
import { describe, expect, it } from "vitest";
import { MemoryPasswordChanges, MemoryUserSessions } from "./memory";
import {
  listSessions,
  logOutOtherSessions,
  logOutSession,
  passwordChanged,
  reportPasswordChanged,
} from "./sessions";

const user = "u1" as UserId;
const other = "u2" as UserId;

const session = (id: string, lastUsedAt: string): Session => ({
  id: id as SessionId,
  device: "Chrome, macOS",
  country: "Japan",
  lastUsedAt: new Date(lastUsedAt),
});

const setup = () => {
  const sessions = new MemoryUserSessions();
  sessions.held.set(user, [
    session("tkn-a", "2026-12-01T00:00:00Z"),
    session("tkn-b", "2026-12-03T00:00:00Z"),
    session("tkn-c", "2026-12-02T00:00:00Z"),
  ]);
  sessions.held.set(other, [session("tkn-z", "2026-12-04T00:00:00Z")]);
  return { sessions };
};

const ids = (sessions: Session[]) => sessions.map((s) => s.id);

describe("listSessions", () => {
  it("lists the User's own Sessions, the one used last first", async () => {
    const deps = setup();
    expect(ids(await listSessions(deps, user))).toEqual([
      "tkn-b",
      "tkn-c",
      "tkn-a",
    ]);
  });
});

const here = "tkn-a" as SessionId;

describe("logOutSession", () => {
  it("logs out one of the User's Sessions", async () => {
    const deps = setup();
    expect(await logOutSession(deps, user, "tkn-c" as SessionId, here)).toEqual(
      { ok: true, value: undefined },
    );
    expect(ids(await listSessions(deps, user))).toEqual(["tkn-b", "tkn-a"]);
  });

  it("leaves alone one the User does not hold: gone already, or another User's", async () => {
    const deps = setup();
    for (const id of ["tkn-gone", "tkn-z", "not an ID"]) {
      expect(await logOutSession(deps, user, id as SessionId, here)).toEqual({
        ok: true,
        value: undefined,
      });
    }
    expect(ids(await listSessions(deps, user))).toHaveLength(3);
    expect(ids(await listSessions(deps, other))).toEqual(["tkn-z"]);
  });

  it("refuses a caller whose own Session was logged out", async () => {
    const deps = setup();
    await deps.sessions.revoke(user, here);
    expect(await logOutSession(deps, user, "tkn-b" as SessionId, here)).toEqual(
      { ok: false, error: "sessionLoggedOut" },
    );
    expect(ids(await listSessions(deps, user))).toEqual(["tkn-b", "tkn-c"]);
  });
});

describe("logOutOtherSessions", () => {
  it("keeps the caller's and no other of the User's", async () => {
    const deps = setup();
    expect((await logOutOtherSessions(deps, user, here)).ok).toBe(true);
    expect(ids(await listSessions(deps, user))).toEqual(["tkn-a"]);
    expect(ids(await listSessions(deps, other))).toEqual(["tkn-z"]);
  });

  it("logs out all of them for a sign-in that holds no Session", async () => {
    const deps = setup();
    expect((await logOutOtherSessions(deps, user, undefined)).ok).toBe(true);
    expect(await listSessions(deps, user)).toEqual([]);
  });

  it("refuses a caller whose own Session was logged out", async () => {
    const deps = setup();
    await deps.sessions.revoke(user, here);
    expect(await logOutOtherSessions(deps, user, here)).toEqual({
      ok: false,
      error: "sessionLoggedOut",
    });
    expect(ids(await listSessions(deps, user))).toEqual(["tkn-b", "tkn-c"]);
  });
});

describe("passwordChanged", () => {
  const now = new Date("2026-12-10T00:00:00Z");

  it("records now as when the password last changed", async () => {
    const passwords = new MemoryPasswordChanges();
    expect(await passwordChanged({ passwords, now: () => now }, user)).toBe(
      now,
    );
    expect(await passwords.lastChangedAt(user)).toBe(now);
  });

  it("takes the User's report only from a Session that was not logged out", async () => {
    const { sessions } = setup();
    const deps = {
      sessions,
      passwords: new MemoryPasswordChanges(),
      now: () => now,
    };
    await sessions.revoke(user, here);
    expect(await reportPasswordChanged(deps, user, here)).toEqual({
      ok: false,
      error: "sessionLoggedOut",
    });
    expect(await deps.passwords.lastChangedAt(user)).toBeUndefined();
    expect(
      await reportPasswordChanged(deps, user, "tkn-b" as SessionId),
    ).toEqual({ ok: true, value: now });
  });
});
