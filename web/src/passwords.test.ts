import { describe, expect, it } from "vitest";
import { allMet, changePasswordChecks, newPasswordChecks } from "./passwords";

const met = (password: string, email = "demo@example.com") =>
  newPasswordChecks(password, email).map((c) => c.met);

describe("newPasswordChecks", () => {
  it("meets nothing before anything is typed", () => {
    expect(met("")).toEqual([false, false]);
  });

  it("requires 12 characters", () => {
    expect(met("a".repeat(11))[0]).toBe(false);
    expect(met("a".repeat(12))[0]).toBe(true);
  });

  it("rejects the email address, whatever its case", () => {
    expect(met("Demo@Example.com")[1]).toBe(false);
    expect(met("demo-password-123")[1]).toBe(true);
  });

  it("requires a password different from the current one", () => {
    const differs = (password: string, current: string) =>
      changePasswordChecks(password, current)[1]?.met;
    expect(differs("", "")).toBe(false);
    expect(differs("same-password-1", "same-password-1")).toBe(false);
    expect(differs("new-password-12", "same-password-1")).toBe(true);
  });

  it("is satisfied only when every check is met", () => {
    expect(
      allMet(newPasswordChecks("demo-password-123", "demo@example.com")),
    ).toBe(true);
    expect(allMet(newPasswordChecks("short", "demo@example.com"))).toBe(false);
  });
});
