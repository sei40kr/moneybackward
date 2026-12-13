import { randomUUID } from "node:crypto";
import {
  AdminGetUserCommand,
  GetUserCommand,
  InitiateAuthCommand,
  UpdateUserAttributesCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { beforeAll, describe, expect, it } from "vitest";
import {
  cognito,
  devOutputs,
  type Outputs,
  prepareSmokeUser,
  type SmokeUser,
  signInAs,
} from "./stack";

let out: Outputs;
let user: SmokeUser;

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
});

/** Signs in, as a new device does: a new Session, named by the tokens' sid. */
async function signIn() {
  const { AuthenticationResult } = await signInAs(out, user);
  const idToken = AuthenticationResult?.IdToken as string;
  const claims = JSON.parse(
    Buffer.from(idToken.split(".")[1] as string, "base64url").toString(),
  ) as { sid?: string };
  expect(claims.sid).toBeTruthy();
  return {
    sid: claims.sid as string,
    idToken,
    accessToken: AuthenticationResult?.AccessToken as string,
    refreshToken: AuthenticationResult?.RefreshToken as string,
  };
}

async function screenApi<T>(
  idToken: string,
  query: string,
  variables: object = {},
): Promise<T> {
  const response = await fetch(out.ScreenApiUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: idToken },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as { data?: T; errors?: unknown[] };
  if (!body.data) throw new Error(JSON.stringify(body.errors));
  return body.data;
}

type Listed = { id: string; current: boolean };

const sessions = async (idToken: string) =>
  (
    await screenApi<{ sessions: Listed[] }>(
      idToken,
      "query { sessions { id current } }",
    )
  ).sessions;

const logOut = (idToken: string, id: string) =>
  screenApi(idToken, "mutation ($id: ID!) { logOutSession(id: $id) { id } }", {
    id,
  });

const refresh = (refreshToken: string) =>
  cognito.send(
    new InitiateAuthCommand({
      AuthFlow: "REFRESH_TOKEN_AUTH",
      ClientId: out.SmokeClientId,
      AuthParameters: { REFRESH_TOKEN: refreshToken },
    }),
  );

describe("a Session", () => {
  it("lists for the User, and once logged out from another device, its tokens stop working", async () => {
    const here = await signIn();
    const there = await signIn();
    const listed = await sessions(here.idToken);
    expect(listed).toContainEqual({ id: here.sid, current: true });
    expect(listed).toContainEqual({ id: there.sid, current: false });

    await logOut(here.idToken, there.sid);
    await expect(refresh(there.refreshToken)).rejects.toMatchObject({
      name: "NotAuthorizedException",
    });
    await expect(
      cognito.send(new GetUserCommand({ AccessToken: there.accessToken })),
    ).rejects.toMatchObject({ name: "NotAuthorizedException" });
    expect((await sessions(here.idToken)).map((s) => s.id)).not.toContain(
      there.sid,
    );
    // Gone already: nothing left to do.
    await logOut(here.idToken, there.sid);

    // Measured on dev: AppSync checks only a token's signature and expiry, so the tokens of a
    // Session logged out still read the Screen API until they expire (docs/adr/0009). The web app
    // sends the ID token. Should this start failing, AppSync refuses them, and the ADR can say so.
    for (const token of [there.accessToken, there.idToken]) {
      expect((await sessions(token)).map((s) => s.id)).not.toContain(there.sid);
    }
    // So the Screen API itself refuses that device any change to the User's Sessions.
    await expect(
      screenApi(there.idToken, "mutation { logOutOtherSessions { id } }"),
    ).rejects.toThrow("sessionLoggedOut");
    expect((await sessions(here.idToken)).map((s) => s.id)).toContain(here.sid);

    // The device that logged the other out keeps working.
    expect(
      (await refresh(here.refreshToken)).AuthenticationResult,
    ).toBeTruthy();
  });
});

describe("a new email address", () => {
  it("neither signs in nor holds the email until its code is typed", async () => {
    const { accessToken } = await signIn();
    // SES's mailbox simulator accepts the code without a bounce.
    const pending = `success+${randomUUID()}@simulator.amazonses.com`;
    await cognito.send(
      new UpdateUserAttributesCommand({
        AccessToken: accessToken,
        UserAttributes: [{ Name: "email", Value: pending }],
      }),
    );

    const { UserAttributes } = await cognito.send(
      new AdminGetUserCommand({
        UserPoolId: out.UserPoolId,
        Username: user.username,
      }),
    );
    const attribute = (name: string) =>
      UserAttributes?.find((a) => a.Name === name)?.Value;
    expect(attribute("email")).toBe(user.username);
    expect(attribute("email_verified")).toBe("true");

    await expect(
      cognito.send(
        new InitiateAuthCommand({
          AuthFlow: "USER_PASSWORD_AUTH",
          ClientId: out.SmokeClientId,
          AuthParameters: { USERNAME: pending, PASSWORD: user.password },
        }),
      ),
    ).rejects.toMatchObject({ name: "NotAuthorizedException" });
    expect((await signIn()).idToken).toBeTruthy();
  });
});
