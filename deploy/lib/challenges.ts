import { Duration, RemovalPolicy } from "aws-cdk-lib";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import {
  AnyPrincipal,
  Effect,
  type IGrantable,
  type IRole,
  PolicyStatement,
} from "aws-cdk-lib/aws-iam";
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
} from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

/**
 * Where a Challenge's answer waits for the sync (docs/adr/0007), and where its CAPTCHA image waits
 * for the User's browser.
 */
export class Challenges extends Construct {
  readonly answers: Table;
  readonly images: Bucket;

  constructor(scope: Construct, id: string, props: { prod: boolean }) {
    super(scope, id);
    const removalPolicy = props.prod
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    this.answers = new Table(this, "Answers", {
      partitionKey: { name: "PK", type: AttributeType.STRING },
      sortKey: { name: "SK", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      // In case the sync never takes an answer; infrastructure's DynamoDbChallengeAnswers sets it.
      timeToLiveAttribute: "deleteAfter",
      removalPolicy,
    });

    this.images = new Bucket(this, "Images", {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // An image is of use for its Challenge's 10 minutes; a day is the shortest S3 expires in.
      lifecycleRules: [{ expiration: Duration.days(1) }],
      removalPolicy,
      autoDeleteObjects: !props.prod,
    });
  }

  /**
   * Lets the sync take answers out and store images, and denies storing an image to every other
   * principal, whatever IAM grants them.
   */
  grantSync(role: IRole | undefined) {
    if (!role) throw new Error("The sync has no role");
    this.answers.grant(role, "dynamodb:UpdateItem");
    this.images.grantPut(role);
    this.images.addToResourcePolicy(
      new PolicyStatement({
        sid: "OnlyTheSyncStoresImages",
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ["s3:PutObject"],
        resources: [this.images.arnForObjects("*")],
        conditions: { ArnNotEquals: { "aws:PrincipalArn": role.roleArn } },
      }),
    );
  }

  /**
   * Lets the Screen API give answers and sign URLs of images. It may not read answers: no GetItem,
   * and no PutItem that returns the item it replaced (docs/adr/0007).
   */
  grantScreenApi(grantee: IGrantable) {
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["dynamodb:PutItem"],
        resources: [this.answers.tableArn],
        conditions: {
          StringEqualsIfExists: { "dynamodb:ReturnValues": "NONE" },
        },
      }),
    );
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["s3:GetObject"],
        resources: [this.images.arnForObjects("*")],
      }),
    );
  }

  /**
   * Lets the run that deletes a Connection find and delete its answers and images. It finds answers
   * by their keys alone, and deletes them with no ReturnValues; whatever else could return an
   * answer, its code never asks for (docs/adr/0007).
   */
  grantDeletion(grantee: IGrantable) {
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["dynamodb:DeleteItem"],
        resources: [this.answers.tableArn],
        conditions: {
          StringEqualsIfExists: { "dynamodb:ReturnValues": "NONE" },
        },
      }),
    );
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["dynamodb:Query"],
        resources: [this.answers.tableArn],
        conditions: {
          "ForAllValues:StringEquals": { "dynamodb:Attributes": ["PK", "SK"] },
          StringEquals: { "dynamodb:Select": "SPECIFIC_ATTRIBUTES" },
        },
      }),
    );
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["s3:DeleteObject"],
        resources: [this.images.arnForObjects("*")],
      }),
    );
    // To find a Connection's images: the list holds keys alone, never an image.
    grantee.grantPrincipal.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["s3:ListBucket"],
        resources: [this.images.bucketArn],
      }),
    );
  }
}
