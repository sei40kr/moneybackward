import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import {
  type IGrantable,
  PolicyStatement,
  Role,
  ServicePrincipal,
} from "aws-cdk-lib/aws-iam";
import {
  Architecture,
  DockerImageCode,
  DockerImageFunction,
} from "aws-cdk-lib/aws-lambda";
import { ScheduleGroup } from "aws-cdk-lib/aws-scheduler";
import { Construct } from "constructs";
import { buildSync } from "esbuild";
import type { Challenges } from "./challenges";
import type { CredentialsKey } from "./credentials-key";
import type { InstitutionKeyMacKey } from "./institution-key-mac-key";

const root = resolve(import.meta.dirname, "../..");
const sync = `${root}/sync`;

/**
 * The Lambda that syncs one Connection per run (docs/adr/0001), as a container image with Chromium,
 * and the group that holds each Connection's daily schedule of it.
 */
export class Sync extends Construct {
  readonly function: DockerImageFunction;
  readonly scheduleGroup: ScheduleGroup;
  /** What every schedule invokes the function as. */
  readonly schedulerRole: Role;

  constructor(
    scope: Construct,
    id: string,
    props: {
      prod: boolean;
      table: ITable;
      credentialsKey: CredentialsKey;
      keyMacKey: InstitutionKeyMacKey;
      challenges: Challenges;
    },
  ) {
    super(scope, id);

    // The image takes the bundle as built; CDK rebuilds it when dist/ changes.
    buildSync({
      entryPoints: [`${sync}/src/handler.ts`],
      outfile: `${sync}/dist/index.js`,
      bundle: true,
      platform: "node",
      target: "node24",
      format: "cjs",
      // Installed in the image, with its browser.
      external: ["playwright-core"],
    });
    const { dependencies } = JSON.parse(
      readFileSync(`${sync}/package.json`, "utf8"),
    ) as { dependencies: Record<string, string> };

    this.function = new DockerImageFunction(this, "Function", {
      code: DockerImageCode.fromImageAsset(sync, {
        platform: Platform.LINUX_AMD64,
        buildArgs: {
          PLAYWRIGHT_VERSION: dependencies["playwright-core"] ?? "",
        },
      }),
      architecture: Architecture.X86_64,
      memorySize: 2048,
      // Lambda's cap. A run stops 30 s before it, and a Challenge's 10-minute answer window ends
      // at least 2 minutes before that, so the sync can go on with the answer (sync/src/sync.ts).
      timeout: Duration.minutes(15),
      // Lambda would rerun a failed run twice, signing in again each time; an Institution may lock
      // the login after a few. The Connection's next sync tries again instead.
      retryAttempts: 0,
      // A sync that waits long in Lambda's queue is dropped; the next day's schedule syncs it.
      maxEventAge: Duration.minutes(5),
      environment: {
        TABLE_NAME: props.table.tableName,
        CREDENTIALS_KEY_ID: props.credentialsKey.keyArn,
        INSTITUTION_KEY_MAC_KEY_ID: props.keyMacKey.keyArn,
        CHALLENGE_ANSWERS_TABLE: props.challenges.answers.tableName,
        CHALLENGE_IMAGES_BUCKET: props.challenges.images.bucketName,
        // SCREEN_API_URL comes from ScreenApi, which is built after.
      },
    });
    props.table.grant(
      this.function,
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      // The lease check in the transaction that keeps or drops a Remembered Device.
      "dynamodb:ConditionCheckItem",
      "dynamodb:Query",
      // Statements the issuer no longer shows (docs/adr/0014), and a Push Subscription its push
      // service says is gone (docs/adr/0016).
      "dynamodb:DeleteItem",
    );
    props.credentialsKey.openableOnlyBy(this.function.role);
    props.keyMacKey.usableOnlyBy(this.function.role);
    props.challenges.grantSync(this.function.role);

    this.scheduleGroup = new ScheduleGroup(this, "Schedules", {
      scheduleGroupName: Stack.of(this).stackName,
      // Removing the group removes every Connection's schedule with it.
      removalPolicy: props.prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    const { account } = Stack.of(this);
    this.schedulerRole = new Role(this, "SchedulerRole", {
      // Scheduler names the group, never the schedule, as the source (its confused-deputy guide).
      assumedBy: new ServicePrincipal("scheduler.amazonaws.com", {
        conditions: {
          StringEquals: {
            "aws:SourceAccount": account,
            "aws:SourceArn": this.scheduleGroup.scheduleGroupArn,
          },
        },
      }),
    });
    this.function.grantInvoke(this.schedulerRole);
  }

  /** Lets `grantee` create, move and delete Connections' schedules in this stage's group alone. */
  grantSchedule(grantee: IGrantable) {
    this.grantInGroup(grantee, [
      "scheduler:CreateSchedule",
      "scheduler:UpdateSchedule",
      "scheduler:DeleteSchedule",
    ]);
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["iam:PassRole"],
        resources: [this.schedulerRole.roleArn],
        conditions: {
          StringEquals: { "iam:PassedToService": "scheduler.amazonaws.com" },
        },
      }),
    );
  }
  /** Lets `grantee` delete Connections' schedules in this stage's group alone. */
  grantUnschedule(grantee: IGrantable) {
    this.grantInGroup(grantee, ["scheduler:DeleteSchedule"]);
  }

  private grantInGroup(grantee: IGrantable, actions: string[]) {
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions,
        resources: [
          Stack.of(this).formatArn({
            service: "scheduler",
            resource: "schedule",
            resourceName: `${this.scheduleGroup.scheduleGroupName}/*`,
          }),
        ],
      }),
    );
  }
}
