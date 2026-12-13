import { resolve } from "node:path";
import { Duration, RemovalPolicy } from "aws-cdk-lib";
import {
  AccountRecovery,
  CfnUserPoolSessionConfigurationAttachment,
  CfnUserPoolUser,
  FeaturePlan,
  UserPool,
  type UserPoolClient,
  UserPoolEmail,
  UserPoolOperation,
} from "aws-cdk-lib/aws-cognito";
import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import { type IRole, Policy, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { Secret } from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

/**
 * Dev only: the User the smoke tests sign in as. Both smoke Users are SES mailbox simulator
 * addresses, which SES delivers to even in the sandbox, so notification email to them succeeds.
 */
export const SMOKE_USER_EMAIL = "success+smoke@simulator.amazonses.com";
/** Dev only: a second User, who must never see the first one's data. */
export const SMOKE_OTHER_USER_EMAIL =
  "success+smoke-other@simulator.amazonses.com";

/** The Cognito pool of Users and the app clients that sign them in. */
export class Auth extends Construct {
  readonly userPool: UserPool;
  readonly webClient: UserPoolClient;
  readonly customMessage: NodejsFunction;
  readonly postConfirmation: NodejsFunction;
  readonly smoke?: {
    client: UserPoolClient;
    secret: Secret;
    otherSecret: Secret;
  };

  constructor(
    scope: Construct,
    id: string,
    props: { prod: boolean; appUrl: string; table: ITable },
  ) {
    super(scope, id);

    const trigger = (name: string, handler: string) =>
      new NodejsFunction(this, name, {
        entry: resolve(import.meta.dirname, "../../user-api/src/handlers.ts"),
        handler,
        projectRoot: resolve(import.meta.dirname, "../.."),
        depsLockFilePath: resolve(import.meta.dirname, "../../bun.lock"),
        runtime: Runtime.NODEJS_24_X,
        timeout: Duration.seconds(10),
        environment: {
          APP_URL: props.appUrl,
          TABLE_NAME: props.table.tableName,
        },
      });
    this.customMessage = trigger("CustomMessage", "customMessage");
    this.postConfirmation = trigger("PostConfirmation", "postConfirmation");
    // To record when the password last changed.
    props.table.grant(this.postConfirmation, "dynamodb:PutItem");

    this.userPool = new UserPool(this, "Pool", {
      // Users are created by an administrator only.
      selfSignUpEnabled: false,
      // Session tracking needs Essentials or above (docs/adr/0009).
      featurePlan: FeaturePlan.ESSENTIALS,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      // A new address stays pending, and the old one signs in and receives resets, until the User
      // types the code sent to the new one.
      keepOriginal: { email: true },
      // Only the length rule, so the web app's checklist is the whole policy.
      passwordPolicy: {
        minLength: 12,
        requireLowercase: false,
        requireUppercase: false,
        requireDigits: false,
        requireSymbols: false,
      },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      email: UserPoolEmail.withCognito(),
      deletionProtection: props.prod,
      removalPolicy: props.prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });

    this.userPool.addTrigger(
      UserPoolOperation.CUSTOM_MESSAGE,
      this.customMessage,
    );
    this.userPool.addTrigger(
      UserPoolOperation.POST_CONFIRMATION,
      this.postConfirmation,
    );
    // Each sign-in is a Session the User can see and log out (docs/adr/0009).
    new CfnUserPoolSessionConfigurationAttachment(this, "Sessions", {
      userPoolId: this.userPool.userPoolId,
      userSessionTracking: "ENABLED",
      // Cognito's default; past it, a sign-in logs out the Session used least recently.
      tokenSession: { maxPerUser: 20 },
    });

    // A policy of its own rather than the role's default policy, which the function depends on:
    // naming the pool there would make the pool and its trigger depend on each other.
    new Policy(this, "PostConfirmationPolicy", {
      roles: [this.postConfirmation.role as IRole],
      statements: [
        new PolicyStatement({
          actions: ["cognito-idp:AdminUserGlobalSignOut"],
          resources: [this.userPool.userPoolArn],
        }),
      ],
    });

    this.webClient = this.userPool.addClient("Web", {
      generateSecret: false,
      authFlows: { userSrp: true },
      // A reset request for an unknown address looks the same as for a known one.
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      // AppSync may accept an access or ID token of a logged-out Session until it expires, so they
      // last the least Cognito allows (docs/adr/0009).
      accessTokenValidity: Duration.minutes(5),
      idTokenValidity: Duration.minutes(5),
      refreshTokenValidity: Duration.days(30),
    });

    if (!props.prod) {
      const smokeUser = (id: string, email: string) => {
        new CfnUserPoolUser(this, id, {
          userPoolId: this.userPool.userPoolId,
          username: email,
          messageAction: "SUPPRESS",
          userAttributes: [
            { name: "email", value: email },
            { name: "email_verified", value: "true" },
          ],
        });
        return new Secret(this, `${id}Secret`, {
          generateSecretString: {
            secretStringTemplate: JSON.stringify({ username: email }),
            generateStringKey: "password",
            passwordLength: 24,
            excludePunctuation: true,
          },
          removalPolicy: RemovalPolicy.DESTROY,
        });
      };
      this.smoke = {
        secret: smokeUser("SmokeUser", SMOKE_USER_EMAIL),
        otherSecret: smokeUser("SmokeOtherUser", SMOKE_OTHER_USER_EMAIL),
        client: this.userPool.addClient("Smoke", {
          generateSecret: false,
          authFlows: { userPassword: true },
          preventUserExistenceErrors: true,
        }),
      };
    }
  }
}
