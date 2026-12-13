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
  it.each(INSTITUTIONS)(
    "%s asks for at least one Credential Field in each Sign-in Method, under its own id",
    (id) => {
      const methods = INSTITUTION_PROFILES[id].signInMethods;
      expect(new Set(methods.map((method) => method.id)).size).toBe(
        methods.length,
      );
      for (const method of methods) {
        expect(method.credentialFields.length).toBeGreaterThan(0);
      }
    },
  );

  it.each(INSTITUTIONS)("%s has a Brand Color of six hex digits", (id) => {
    expect(INSTITUTION_PROFILES[id].brandColor).toMatch(/^#[0-9A-F]{6}$/i);
  });
});

describe("Credentials", () => {
  const loginId = "taro";
  const password = "correct horse";

  it("are accepted when every Credential Field has a value, kept as typed", () => {
    expect(
      credentials("demo", "loginId", { loginId, password: ` ${password} ` }),
    ).toEqual({
      ok: true,
      value: {
        signInMethod: "loginId",
        values: { loginId, password: ` ${password} ` },
      },
    });
  });

  it.each([
    ["absent", { loginId }],
    ["blank", { loginId, password: "  " }],
  ])("are refused when a field is %s", (_, submitted) => {
    expect(credentials("demo", "loginId", submitted)).toEqual({
      ok: false,
      error: "missingCredential",
    });
  });

  it("are refused when a value is longer than the limit, counted in characters", () => {
    const at = "🔑".repeat(CREDENTIAL_MAX_LENGTH);
    expect(credentials("demo", "loginId", { loginId, password: at }).ok).toBe(
      true,
    );
    expect(
      credentials("demo", "loginId", { loginId, password: `${at}x` }),
    ).toEqual({
      ok: false,
      error: "credentialTooLong",
    });
  });

  it("are refused with a field the Institution does not ask for", () => {
    expect(
      credentials("demo", "loginId", { loginId, password, pin: "1234" }),
    ).toEqual({ ok: false, error: "unknownCredential" });
  });

  it("are refused for a Sign-in Method the Institution does not offer", () => {
    expect(credentials("demo", "contract", { loginId, password })).toEqual({
      ok: false,
      error: "unknownSignInMethod",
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
