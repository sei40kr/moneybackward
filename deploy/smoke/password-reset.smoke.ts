import {
  AdminGetUserCommand,
  InitiateAuthCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { REGION } from "../lib/region";
import { beforeAll, describe, expect, it } from "vitest";
import {
  cognito,
  devOutputs,
  type Outputs,
  prepareSmokeUser,
  signInAs,
} from "./stack";

const lambda = new LambdaClient({ region: REGION });
let out: Outputs;
let user: { username: string; password: string };

// Cognito itself sends the email, which a test cannot read, so the triggers are invoked directly
// with events shaped like the ones Cognito sends.
async function invoke(name: string, event: object) {
  const { Payload, FunctionError } = await lambda.send(
    new InvokeCommand({ FunctionName: name, Payload: JSON.stringify(event) }),
  );
  expect(FunctionError).toBeUndefined();
  return JSON.parse(new TextDecoder().decode(Payload));
}

beforeAll(async () => {
  out = await devOutputs();
  user = await prepareSmokeUser(out);
});

it("the reset email links to the deployed app with the address and the code", async () => {
  const result = await invoke(out.CustomMessageFunction, {
    version: "1",
    region: "ignored",
    userPoolId: out.UserPoolId,
    userName: "ignored",
    triggerSource: "CustomMessage_ForgotPassword",
    callerContext: { awsSdkVersion: "1", clientId: out.SmokeClientId },
    request: {
      userAttributes: { email: user.username },
      codeParameter: "{####}",
    },
    response: {},
  });
  expect(result.response.emailMessage).toContain(
    `${out.SiteUrl}/password/new/?email=${encodeURIComponent(user.username)}&amp;code={####}`,
  );
});

describe("after a password reset", () => {
  it("every session the User held is signed out", async () => {
    const { AuthenticationResult } = await signInAs(out, user);
    const refreshToken = AuthenticationResult?.RefreshToken;
    expect(refreshToken).toBeTruthy();

    const { Username } = await cognito.send(
      new AdminGetUserCommand({
        UserPoolId: out.UserPoolId,
        Username: user.username,
      }),
    );
    await invoke(out.PostConfirmationFunction, {
      version: "1",
      region: "ignored",
      userPoolId: out.UserPoolId,
      userName: Username,
      triggerSource: "PostConfirmation_ConfirmForgotPassword",
      callerContext: { awsSdkVersion: "1", clientId: out.SmokeClientId },
      request: {
        userAttributes: { sub: Username as string, email: user.username },
      },
      response: {},
    });

    await expect(
      cognito.send(
        new InitiateAuthCommand({
          AuthFlow: "REFRESH_TOKEN_AUTH",
          ClientId: out.SmokeClientId,
          AuthParameters: { REFRESH_TOKEN: refreshToken as string },
        }),
      ),
    ).rejects.toMatchObject({ name: "NotAuthorizedException" });
  });
});
