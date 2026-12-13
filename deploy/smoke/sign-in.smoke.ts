import { beforeAll, describe, expect, it } from "vitest";
import { devOutputs, type Outputs, prepareSmokeUser, signInAs } from "./stack";

let out: Outputs;
let user: { username: string; password: string };

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
});

describe("the web app", () => {
  it("is served by CloudFront", async () => {
    const response = await fetch(`${out.SiteUrl}/login/`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("MoneyBackward");
  });

  it("serves the runtime config", async () => {
    const response = await fetch(`${out.SiteUrl}/config.json`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      userPoolId: out.UserPoolId,
      clientId: expect.any(String),
      region: expect.any(String),
    });
  });
});

describe("the smoke User", () => {
  it("signs in against the pool", async () => {
    const { AuthenticationResult } = await signInAs(out, user);
    expect(AuthenticationResult?.IdToken).toBeTruthy();
  });

  it("is refused with a wrong password", async () => {
    await expect(
      signInAs(out, { ...user, password: "not-the-password-123" }),
    ).rejects.toMatchObject({ name: "NotAuthorizedException" });
  });
});
