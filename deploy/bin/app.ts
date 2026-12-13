import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { App, CfnOutput, Stack } from "aws-cdk-lib";
import { Auth } from "../lib/auth";
import { Challenges } from "../lib/challenges";
import { CredentialsKey } from "../lib/credentials-key";
import { InstitutionKeyMacKey } from "../lib/institution-key-mac-key";
import { Notifications } from "../lib/notifications";
import { REGION } from "../lib/region";
import { ScreenApi } from "../lib/screen-api";
import { Site, type SiteDomain } from "../lib/site";
import { Sync } from "../lib/sync";
import { DataTable } from "../lib/table";

const STAGES = ["dev", "prod"] as const;

const app = new App();
const stage = app.node.tryGetContext("stage") ?? "dev";
if (!STAGES.includes(stage)) {
  throw new Error(
    `Unknown stage "${stage}"; expected one of ${STAGES.join(", ")}`,
  );
}
const prod = stage === "prod";
// The address notification email is sent from, a verified SES identity (docs/adr/0016).
const notificationSender = app.node.tryGetContext("notificationSender");
if (
  typeof notificationSender !== "string" ||
  !notificationSender.includes("@")
) {
  throw new Error(
    'Set the address notifications are emailed from: -c notificationSender=<address>, or {"context": {"notificationSender": "<address>"}} in ~/.cdk.json',
  );
}

// The site's own name for this stage, if any: { "siteDomains": { "<stage>": { "name", "hostedZoneId",
// "zoneName" } } }, kept out of the repo in ~/.cdk.json. Without one the site is served at
// CloudFront's own name.
const siteDomain: SiteDomain | undefined =
  app.node.tryGetContext("siteDomains")?.[stage];
if (
  siteDomain !== undefined &&
  !(["name", "hostedZoneId", "zoneName"] as const).every(
    (key) => typeof siteDomain[key] === "string",
  )
) {
  throw new Error(
    `siteDomains.${stage} needs name, hostedZoneId and zoneName, each a string`,
  );
}

const webExport = resolve(import.meta.dirname, "../../web/out");
if (!existsSync(webExport)) {
  throw new Error(
    `${webExport} is missing; run \`bun run build\` in web/ first`,
  );
}

const stack = new Stack(app, `MoneyBackward-${stage}`, {
  env: { region: REGION },
});
const table = new DataTable(stack, "Table", { prod });
const credentialsKey = new CredentialsKey(stack, "CredentialsKey", { prod });
const keyMacKey = new InstitutionKeyMacKey(stack, "InstitutionKeyMacKey", {
  prod,
});
const challenges = new Challenges(stack, "Challenges", { prod });
const sync = new Sync(stack, "Sync", {
  prod,
  table,
  credentialsKey,
  keyMacKey,
  challenges,
});
const site = new Site(stack, "Site", {
  prod,
  challengeImages: challenges.images,
  domain: siteDomain,
});
const auth = new Auth(stack, "Auth", { prod, appUrl: site.url, table });
const screenApi = new ScreenApi(stack, "ScreenApi", {
  prod,
  userPool: auth.userPool,
  table,
  credentialsKey,
  sync,
  challenges,
});

const notifications = new Notifications(stack, "Notifications", {
  prod,
  senderAddress: notificationSender,
  userPool: auth.userPool,
  appUrl: site.url,
});
notifications.grantNotify(sync.function);
notifications.grantNotify(screenApi.deletionGaveUp);
screenApi.function.addEnvironment("VAPID_PUBLIC_KEY", notifications.publicKey);

site.publish(webExport, {
  region: stack.region,
  userPoolId: auth.userPool.userPoolId,
  clientId: auth.webClient.userPoolClientId,
  screenApiUrl: screenApi.api.graphqlUrl,
});

// What the smoke tests (deploy/smoke) read.
new CfnOutput(stack, "SiteUrl", { value: site.url });
new CfnOutput(stack, "UserPoolId", { value: auth.userPool.userPoolId });
new CfnOutput(stack, "ScreenApiUrl", { value: screenApi.api.graphqlUrl });
new CfnOutput(stack, "ScreenApiRoleArn", {
  value: screenApi.function.role?.roleArn ?? "",
});
new CfnOutput(stack, "DeletionFunction", {
  value: screenApi.deletion.functionName,
});
new CfnOutput(stack, "DeletionGaveUpFunction", {
  value: screenApi.deletionGaveUp.functionName,
});
new CfnOutput(stack, "DeletionRoleArn", {
  value: screenApi.deletion.role?.roleArn ?? "",
});
new CfnOutput(stack, "TableName", { value: table.tableName });
new CfnOutput(stack, "CredentialsKeyArn", { value: credentialsKey.keyArn });
new CfnOutput(stack, "InstitutionKeyMacKeyArn", { value: keyMacKey.keyArn });
new CfnOutput(stack, "SyncFunction", { value: sync.function.functionName });
new CfnOutput(stack, "SyncFunctionArn", { value: sync.function.functionArn });
new CfnOutput(stack, "SyncScheduleGroup", {
  value: sync.scheduleGroup.scheduleGroupName,
});
new CfnOutput(stack, "SyncSchedulerRoleArn", {
  value: sync.schedulerRole.roleArn,
});
new CfnOutput(stack, "SyncRoleArn", {
  value: sync.function.role?.roleArn ?? "",
});
new CfnOutput(stack, "ChallengeAnswersTable", {
  value: challenges.answers.tableName,
});
new CfnOutput(stack, "ChallengeImagesBucket", {
  value: challenges.images.bucketName,
});
new CfnOutput(stack, "CustomMessageFunction", {
  value: auth.customMessage.functionName,
});
new CfnOutput(stack, "PostConfirmationFunction", {
  value: auth.postConfirmation.functionName,
});
if (auth.smoke) {
  new CfnOutput(stack, "SmokeClientId", {
    value: auth.smoke.client.userPoolClientId,
  });
  new CfnOutput(stack, "SmokeUserSecretArn", {
    value: auth.smoke.secret.secretArn,
  });
  new CfnOutput(stack, "SmokeOtherUserSecretArn", {
    value: auth.smoke.otherSecret.secretArn,
  });
}
