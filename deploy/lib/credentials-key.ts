import { Duration, RemovalPolicy } from "aws-cdk-lib";
import {
  AnyPrincipal,
  Effect,
  type IRole,
  PolicyStatement,
} from "aws-cdk-lib/aws-iam";
import { Key } from "aws-cdk-lib/aws-kms";
import type { Construct } from "constructs";

/**
 * The key that seals each Connection's Credentials (docs/adr/0006) and Remembered Device
 * (docs/adr/0018). Its policy lets one role open them, the sync Lambda's, and denies that to every
 * other principal, whatever IAM grants them; it lets that role alone seal a Remembered Device.
 */
export class CredentialsKey extends Key {
  private opener: IRole | undefined;

  constructor(scope: Construct, id: string, props: { prod: boolean }) {
    super(scope, id, {
      description: "Seals the Credentials each Connection signs in with",
      enableKeyRotation: true,
      pendingWindow: Duration.days(props.prod ? 30 : 7),
      removalPolicy: props.prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    this.node.addValidation({
      validate: () =>
        this.opener
          ? []
          : ["No role may open Credentials; call openableOnlyBy"],
    });
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "NobodyMovesCredentials",
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        // ReEncryptFrom would let a caller move a data key under a key it can open.
        actions: ["kms:ReEncryptFrom"],
        resources: ["*"],
      }),
    );
  }

  /**
   * Lets `role`, and no other principal, decrypt a data key sealed for a Connection, and make one
   * for a Remembered Device.
   */
  openableOnlyBy(role: IRole | undefined): void {
    if (!role) throw new Error("The opener has no role");
    if (this.opener) throw new Error("Only one role may open Credentials");
    this.opener = role;
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "OnlyTheSyncOpensCredentials",
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ["kms:Decrypt"],
        resources: ["*"],
        conditions: { ArnNotEquals: { "aws:PrincipalArn": role.roleArn } },
      }),
    );
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "TheSyncOpensCredentialsOfAConnection",
        effect: Effect.ALLOW,
        principals: [role],
        actions: ["kms:Decrypt"],
        resources: ["*"],
        // The contexts every seal binds (infrastructure/src/kms/credentials-sealer.ts and
        // remembered-devices.ts), and no other.
        conditions: {
          "ForAllValues:StringEquals": {
            "kms:EncryptionContextKeys": [
              "userId",
              "connectionId",
              "purpose",
              "credentials",
            ],
          },
          StringEqualsIfExists: {
            "kms:EncryptionContext:purpose": "rememberedDevice",
          },
          Null: {
            "kms:EncryptionContext:userId": "false",
            "kms:EncryptionContext:connectionId": "false",
          },
        },
      }),
    );
    // Whatever makes a data key under a Remembered Device's context: one made by any other role,
    // such as the Screen API's, could seal a device the sync would sign in from.
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "OnlyTheSyncSealsRememberedDevices",
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ["kms:GenerateDataKey*", "kms:Encrypt", "kms:ReEncryptTo"],
        resources: ["*"],
        conditions: {
          ArnNotEquals: { "aws:PrincipalArn": role.roleArn },
          Null: { "kms:EncryptionContext:purpose": "false" },
        },
      }),
    );
    // Sealing Credentials is the Screen API's alone.
    role.addToPrincipalPolicy(
      new PolicyStatement({
        actions: ["kms:GenerateDataKey"],
        resources: [this.keyArn],
        conditions: {
          StringEquals: { "kms:EncryptionContext:purpose": "rememberedDevice" },
        },
      }),
    );
  }
}
