import { describe, expect, it } from "vitest";
import {
  CONNECTION_NAME_MAX_LENGTH,
  CREDENTIAL_MAX_LENGTH,
  connectionName,
  credentials,
  INSTITUTION_PROFILES,
  INSTITUTIONS,
} from "./index";

describe("an Institution", () => {
  it.each(INSTITUTIONS)("%s asks for at least one Credential Field", (id) => {
    expect(INSTITUTION_PROFILES[id].credentialFields.length).toBeGreaterThan(0);
  });
});

describe("Credentials", () => {
  const loginId = "taro";
  const password = "correct horse";

  it("are accepted when every Credential Field has a value, kept as typed", () => {
    expect(credentials("demo", { loginId, password: ` ${password} ` })).toEqual(
      { ok: true, value: { loginId, password: ` ${password} ` } },
    );
  });

  it.each([
    ["absent", { loginId }],
    ["blank", { loginId, password: "  " }],
  ])("are refused when a field is %s", (_, submitted) => {
    expect(credentials("demo", submitted)).toEqual({
      ok: false,
      error: "missingCredential",
    });
  });

  it("are refused when a value is longer than the limit, counted in characters", () => {
    const at = "🔑".repeat(CREDENTIAL_MAX_LENGTH);
    expect(credentials("demo", { loginId, password: at }).ok).toBe(true);
    expect(credentials("demo", { loginId, password: `${at}x` })).toEqual({
      ok: false,
      error: "credentialTooLong",
    });
  });

  it("are refused with a field the Institution does not ask for", () => {
    expect(credentials("demo", { loginId, password, pin: "1234" })).toEqual({
      ok: false,
      error: "unknownCredential",
    });
  });
});

describe("a Connection's name", () => {
  it("is trimmed", () => {
    expect(connectionName(" 給与口座 ", "demo")).toEqual({
      ok: true,
      value: "給与口座",
    });
  });

  it("is the Institution's name when left blank", () => {
    expect(connectionName("  ", "demo")).toEqual({
      ok: true,
      value: "デモ銀行",
    });
  });

  it("is refused when longer than the limit", () => {
    const at = "あ".repeat(CONNECTION_NAME_MAX_LENGTH);
    expect(connectionName(at, "demo").ok).toBe(true);
    expect(connectionName(`${at}あ`, "demo")).toEqual({
      ok: false,
      error: "nameTooLong",
    });
  });
});
