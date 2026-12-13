import { resolve } from "node:path";
import { Duration } from "aws-cdk-lib";
import {
  AuthorizationType,
  Code,
  Definition,
  DynamoDbDataSource,
  FunctionRuntime,
  GraphqlApi,
} from "aws-cdk-lib/aws-appsync";
import type { IUserPool } from "aws-cdk-lib/aws-cognito";
import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import type { IKey } from "aws-cdk-lib/aws-kms";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { LambdaDestination } from "aws-cdk-lib/aws-lambda-destinations";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { Construct } from "constructs";
import { buildSync } from "esbuild";
import type { Challenges } from "./challenges";
import type { Sync } from "./sync";

const root = resolve(import.meta.dirname, "../..");

/** The AppSync API the web app calls, for signed-in Users only. */
export class ScreenApi extends Construct {
  readonly api: GraphqlApi;
  readonly function: NodejsFunction;
  readonly deletion: NodejsFunction;
  readonly deletionGaveUp: NodejsFunction;

  constructor(
    scope: Construct,
    id: string,
    props: {
      prod: boolean;
      userPool: IUserPool;
      table: ITable;
      credentialsKey: IKey;
      sync: Sync;
      challenges: Challenges;
    },
  ) {
    super(scope, id);

    this.api = new GraphqlApi(this, "Api", {
      name: id,
      definition: Definition.fromFile(`${root}/user-api/schema.graphql`),
      authorizationConfig: {
        defaultAuthorization: {
          authorizationType: AuthorizationType.USER_POOL,
          userPoolConfig: { userPool: props.userPool },
        },
        // For publishConnectionChange alone, the one field marked @aws_iam (docs/adr/0008).
        additionalAuthorizationModes: [
          { authorizationType: AuthorizationType.IAM },
        ],
      },
      // No field logging: it would record addConnection's arguments, Credentials included.
    });

    // Reads with no rules: an AppSync JS resolver straight on the table (see the resolver).
    const table = new DynamoDbDataSource(this, "Table", {
      api: this.api,
      table: props.table,
      readOnlyAccess: true,
    });
    // The IDs name the resolvers' resources; changing one replaces it, which AppSync refuses.
    for (const [id, typeName, fieldName, file] of [
      ["Accounts", "Query", "accounts", "accounts"],
      ["AccountBalance", "Account", "balance", "account-balance"],
      ["Transactions", "Query", "transactions", "transactions"],
    ] as const) {
      table.createResolver(id, {
        typeName,
        fieldName,
        runtime: FunctionRuntime.JS_1_0_0,
        code: Code.fromInline(
          bundle(`${root}/infrastructure/src/appsync/${file}.ts`),
        ),
      });
    }

    // Connections' changes, from the sync to the User's subscriptions: nothing is stored.
    const changes = this.api.addNoneDataSource("Changes");
    for (const [id, typeName, fieldName, file] of [
      [
        "PublishConnectionChange",
        "Mutation",
        "publishConnectionChange",
        "publish-connection-change",
      ],
      [
        "ConnectionChanged",
        "Subscription",
        "connectionChanged",
        "connection-changed",
      ],
    ] as const) {
      changes.createResolver(id, {
        typeName,
        fieldName,
        runtime: FunctionRuntime.JS_1_0_0,
        code: Code.fromInline(
          bundle(`${root}/infrastructure/src/appsync/${file}.ts`),
        ),
      });
    }
    this.api.grantMutation(props.sync.function, "publishConnectionChange");
    props.sync.function.addEnvironment("SCREEN_API_URL", this.api.graphqlUrl);

    // Deletes a Connection the User deleted, in the background (docs/adr/0010).
    this.deletion = new NodejsFunction(this, "Deletion", {
      entry: `${root}/user-api/src/connection-deletion-handler.ts`,
      handler: "connectionDeletion",
      projectRoot: root,
      depsLockFilePath: `${root}/bun.lock`,
      runtime: Runtime.NODEJS_24_X,
      // A run that runs out deletes in pages and leaves the rest to the next; Lambda's longest.
      timeout: Duration.minutes(15),
      // Deleting a bank matches Offsets over every Debit Window, holding those debits in memory.
      memorySize: 512,
      environment: {
        TABLE_NAME: props.table.tableName,
        SYNC_FUNCTION_ARN: props.sync.function.functionArn,
        SYNC_SCHEDULE_GROUP: props.sync.scheduleGroup.scheduleGroupName,
        SYNC_SCHEDULER_ROLE_ARN: props.sync.schedulerRole.roleArn,
        CHALLENGE_ANSWERS_TABLE: props.challenges.answers.tableName,
        CHALLENGE_IMAGES_BUCKET: props.challenges.images.bucketName,
      },
    });
    props.table.grant(
      this.deletion,
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:DeleteItem",
      "dynamodb:BatchWriteItem",
      // Offsets matched again before the Accounts go (docs/adr/0014).
      "dynamodb:UpdateItem",
    );
    props.sync.grantUnschedule(this.deletion);
    props.challenges.grantDeletion(this.deletion);
    // Lambda retries a failed run twice, then sends it here, which saves that the deletion failed.
    this.deletionGaveUp = new NodejsFunction(this, "DeletionGaveUp", {
      entry: `${root}/user-api/src/deletion-gave-up-handler.ts`,
      handler: "deletionGaveUp",
      projectRoot: root,
      depsLockFilePath: `${root}/bun.lock`,
      runtime: Runtime.NODEJS_24_X,
      // Time to tell the User, by Web Push and email, besides saving the failure.
      timeout: Duration.seconds(30),
      environment: { TABLE_NAME: props.table.tableName },
    });
    props.table.grant(
      this.deletionGaveUp,
      "dynamodb:UpdateItem",
      // To tell the User: the Connection, their Push Subscriptions and notification settings, and
      // to forget a subscription its push service says is gone (docs/adr/0016).
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:DeleteItem",
    );
    // Within the hour, so a deletion still deleting after DELETION_STALLS_AFTER_MS has stalled.
    this.deletion.configureAsyncInvoke({
      retryAttempts: 2,
      maxEventAge: Duration.hours(1),
      onFailure: new LambdaDestination(this.deletionGaveUp),
    });

    // Everything that applies a rule: direct Lambda resolvers on user-api.
    this.function = new NodejsFunction(this, "Function", {
      entry: `${root}/user-api/src/screen-api-handler.ts`,
      handler: "screenApi",
      projectRoot: root,
      depsLockFilePath: `${root}/bun.lock`,
      runtime: Runtime.NODEJS_24_X,
      // The runtime's own SDK lacks Cognito's session commands (AdminListUserSessions).
      bundling: { bundleAwsSDK: true },
      timeout: Duration.seconds(10),
      environment: {
        TABLE_NAME: props.table.tableName,
        USER_POOL_ID: props.userPool.userPoolId,
        CREDENTIALS_KEY_ID: props.credentialsKey.keyArn,
        SYNC_FUNCTION_ARN: props.sync.function.functionArn,
        SYNC_SCHEDULE_GROUP: props.sync.scheduleGroup.scheduleGroupName,
        SYNC_SCHEDULER_ROLE_ARN: props.sync.schedulerRole.roleArn,
        CHALLENGE_ANSWERS_TABLE: props.challenges.answers.tableName,
        CHALLENGE_IMAGES_BUCKET: props.challenges.images.bucketName,
        DELETION_FUNCTION_ARN: this.deletion.functionArn,
        // prod never offers the demo Institution.
        ...(!props.prod && { OFFER_DEMO: "true" }),
      },
    });
    props.table.grant(
      this.function,
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      // To replace Credentials, resume the Connection, save its settings or start its deletion.
      "dynamodb:UpdateItem",
      "dynamodb:Query",
      // A Push Subscription the User drops, or one past the most a User keeps.
      "dynamodb:DeleteItem",
    );
    // The User's Sessions, which Cognito keeps (docs/adr/0009).
    props.userPool.grant(
      this.function,
      "cognito-idp:AdminListUserSessions",
      "cognito-idp:AdminRevokeUserSession",
    );
    // Sealing only; the key policy refuses this role Decrypt whatever IAM says.
    props.credentialsKey.grant(this.function, "kms:GenerateDataKey");
    // To start a Connection's first sync and the User's syncs, and schedule the rest.
    props.sync.function.grantInvoke(this.function);
    props.sync.grantSchedule(this.function);
    props.challenges.grantScreenApi(this.function);
    this.deletion.grantInvoke(this.function);

    const lambda = this.api.addLambdaDataSource("UserApi", this.function);
    for (const [id, typeName, fieldName] of [
      ["Queryinstitutions", "Query", "institutions"],
      // Was a JS resolver on the table; the same ID updates it in place. It computes nextSyncAt.
      ["Connections", "Query", "connections"],
      // Through GSI1, checking the Transaction is the caller's.
      ["Querytransaction", "Query", "transaction"],
      ["MutationaddConnection", "Mutation", "addConnection"],
      ["MutationsyncNow", "Mutation", "syncNow"],
      ["MutationanswerChallenge", "Mutation", "answerChallenge"],
      ["MutationapproveChallenge", "Mutation", "approveChallenge"],
      ["MutationskipChallenge", "Mutation", "skipChallenge"],
      ["Querysessions", "Query", "sessions"],
      ["QuerypasswordChangedAt", "Query", "passwordChangedAt"],
      ["MutationlogOutSession", "Mutation", "logOutSession"],
      ["MutationlogOutOtherSessions", "Mutation", "logOutOtherSessions"],
      ["MutationpasswordChanged", "Mutation", "passwordChanged"],
      ["MutationupdateCredentials", "Mutation", "updateCredentials"],
      [
        "MutationchangeConnectionSettings",
        "Mutation",
        "changeConnectionSettings",
      ],
      ["MutationdeleteConnection", "Mutation", "deleteConnection"],
      ["QuerynotificationSettings", "Query", "notificationSettings"],
      ["MutationsetEmailNotifications", "Mutation", "setEmailNotifications"],
      ["MutationsubscribePush", "Mutation", "subscribePush"],
      ["MutationunsubscribePush", "Mutation", "unsubscribePush"],
    ] as const) {
      lambda.createResolver(id, { typeName, fieldName });
    }
  }
}

/** An AppSync JS resolver as one ES module, its utilities left to the runtime. */
function bundle(entry: string): string {
  const { outputFiles } = buildSync({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    target: "esnext",
    platform: "neutral",
    external: ["@aws-appsync/utils"],
  });
  const [output] = outputFiles;
  if (!output) throw new Error(`esbuild produced nothing for ${entry}`);
  return output.text;
}
