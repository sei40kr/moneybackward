import {
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import {
  CloudFormationClient,
  DescribeStacksCommand,
} from "@aws-sdk/client-cloudformation";
import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";
import { REGION } from "../lib/region";

/** The deployed dev stack's outputs (see bin/app.ts). */
export type Outputs = {
  SiteUrl: string;
  UserPoolId: string;
  SmokeClientId: string;
  SmokeUserSecretArn: string;
  SmokeOtherUserSecretArn: string;
  ScreenApiUrl: string;
  ScreenApiRoleArn: string;
  DeletionFunction: string;
  DeletionGaveUpFunction: string;
  DeletionRoleArn: string;
  TableName: string;
  CredentialsKeyArn: string;
  InstitutionKeyMacKeyArn: string;
  SyncFunction: string;
  SyncFunctionArn: string;
  SyncScheduleGroup: string;
  SyncSchedulerRoleArn: string;
  SyncRoleArn: string;
  ChallengeAnswersTable: string;
  ChallengeImagesBucket: string;
  CustomMessageFunction: string;
  PostConfirmationFunction: string;
};

export async function devOutputs(): Promise<Outputs> {
  const { Stacks } = await new CloudFormationClient({ region: REGION }).send(
    new DescribeStacksCommand({ StackName: "MoneyBackward-dev" }),
  );
  const byKey = new Map(
    Stacks?.[0]?.Outputs?.map((o) => [o.OutputKey, o.OutputValue]),
  );
  const get = (key: keyof Outputs) => {
    const value = byKey.get(key);
    if (!value) throw new Error(`MoneyBackward-dev has no output ${key}`);
    return value;
  };
  return {
    SiteUrl: get("SiteUrl"),
    UserPoolId: get("UserPoolId"),
    SmokeClientId: get("SmokeClientId"),
    SmokeUserSecretArn: get("SmokeUserSecretArn"),
    SmokeOtherUserSecretArn: get("SmokeOtherUserSecretArn"),
    ScreenApiUrl: get("ScreenApiUrl"),
    ScreenApiRoleArn: get("ScreenApiRoleArn"),
    DeletionFunction: get("DeletionFunction"),
    DeletionGaveUpFunction: get("DeletionGaveUpFunction"),
    DeletionRoleArn: get("DeletionRoleArn"),
    TableName: get("TableName"),
    CredentialsKeyArn: get("CredentialsKeyArn"),
    InstitutionKeyMacKeyArn: get("InstitutionKeyMacKeyArn"),
    SyncFunction: get("SyncFunction"),
    SyncFunctionArn: get("SyncFunctionArn"),
    SyncScheduleGroup: get("SyncScheduleGroup"),
    SyncSchedulerRoleArn: get("SyncSchedulerRoleArn"),
    SyncRoleArn: get("SyncRoleArn"),
    ChallengeAnswersTable: get("ChallengeAnswersTable"),
    ChallengeImagesBucket: get("ChallengeImagesBucket"),
    CustomMessageFunction: get("CustomMessageFunction"),
    PostConfirmationFunction: get("PostConfirmationFunction"),
  };
}

export type SmokeUser = { username: string; password: string };

export const cognito = new CognitoIdentityProviderClient({ region: REGION });

/**
 * CloudFormation can only create the User with a temporary password, so make the secret's
 * password permanent. Setting it again changes nothing, so every smoke file may call this.
 */
export async function prepareSmokeUser(
  out: Outputs,
  secretArn = out.SmokeUserSecretArn,
): Promise<SmokeUser> {
  const { SecretString } = await new SecretsManagerClient({
    region: REGION,
  }).send(new GetSecretValueCommand({ SecretId: secretArn }));
  const user = JSON.parse(SecretString ?? "{}") as SmokeUser;
  await cognito.send(
    new AdminSetUserPasswordCommand({
      UserPoolId: out.UserPoolId,
      Username: user.username,
      Password: user.password,
      Permanent: true,
    }),
  );
  return user;
}

export const signInAs = (out: Outputs, user: SmokeUser) =>
  cognito.send(
    new InitiateAuthCommand({
      AuthFlow: "USER_PASSWORD_AUTH",
      ClientId: out.SmokeClientId,
      AuthParameters: { USERNAME: user.username, PASSWORD: user.password },
    }),
  );
