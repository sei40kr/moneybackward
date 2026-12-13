import { InitiateAuthCommand } from "@aws-sdk/client-cognito-identity-provider";
import { beforeAll, expect, it } from "vitest";
import { createCognitoAuth } from "../../web/src/adapters/cognito/auth";
import type { CognitoConfig } from "../../web/src/adapters/cognito/config";
import {
  cognito,
  devOutputs,
  type Outputs,
  prepareSmokeUser,
  signInAs,
} from "./stack";

let out: Outputs;
let user: { username: string; password: string };

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
});

// The web app changes the password with no backend of its own, so this runs its Cognito
// adapter, configured as the deployed app is, against the pool.
it("changing the password in the web app signs out the other devices and keeps this one", async () => {
  const otherDevice = await signInAs(out, user);
  const config = (await (
    await fetch(`${out.SiteUrl}/config.json`)
  ).json()) as CognitoConfig;
  const auth = createCognitoAuth(config);
  const session = { email: user.username };

  expect(await auth.signIn(user.username, user.password)).toEqual({
    ok: true,
    value: session,
  });
  expect(
    await auth.changePassword({
      currentPassword: user.password,
      newPassword: `${user.password}-changed`,
    }),
  ).toEqual({ ok: true, value: session });

  await expect(
    cognito.send(
      new InitiateAuthCommand({
        AuthFlow: "REFRESH_TOKEN_AUTH",
        ClientId: out.SmokeClientId,
        AuthParameters: {
          REFRESH_TOKEN: otherDevice.AuthenticationResult
            ?.RefreshToken as string,
        },
      }),
    ),
  ).rejects.toMatchObject({ name: "NotAuthorizedException" });
});
