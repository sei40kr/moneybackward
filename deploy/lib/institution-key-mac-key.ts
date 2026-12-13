import { Duration, RemovalPolicy } from "aws-cdk-lib";
import {
  AnyPrincipal,
  Effect,
  type IRole,
  PolicyStatement,
} from "aws-cdk-lib/aws-iam";
import { Key, KeySpec, KeyUsage } from "aws-cdk-lib/aws-kms";
import type { Construct } from "constructs";

/**
 * The HMAC key a sync finds each Account again by, from the Institution's own key for it (docs/adr/0005).
 * A MAC of an account number is safe to store only while nobody else can compute or check one, so,
 * as for the Credentials key (docs/adr/0006), the policy lets one role, the sync Lambda's, generate
 * MACs and denies that to every other principal whatever IAM grants them, and denies VerifyMac,
 * which would test guesses, to all. Without its key material every Account gets a new ID at its
 * next sync, so it is never rotated and prod keeps it.
 */
export class InstitutionKeyMacKey extends Key {
  private user: IRole | undefined;

  constructor(scope: Construct, id: string, props: { prod: boolean }) {
    super(scope, id, {
      description: "Keys each Account by its Institution's key, never stored",
      keySpec: KeySpec.HMAC_256,
      keyUsage: KeyUsage.GENERATE_VERIFY_MAC,
      pendingWindow: Duration.days(props.prod ? 30 : 7),
      removalPolicy: props.prod ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
    this.node.addValidation({
      validate: () =>
        this.user ? [] : ["No role may generate MACs; call usableOnlyBy"],
    });
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "NobodyChecksMacs",
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ["kms:VerifyMac"],
        resources: ["*"],
      }),
    );
  }

  /** Lets `role`, and no other principal, generate a MAC. */
  usableOnlyBy(role: IRole | undefined): void {
    if (!role) throw new Error("The MAC's user has no role");
    if (this.user) throw new Error("Only one role may generate MACs");
    this.user = role;
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "OnlyTheSyncGeneratesMacs",
        effect: Effect.DENY,
        principals: [new AnyPrincipal()],
        actions: ["kms:GenerateMac"],
        resources: ["*"],
        conditions: { ArnNotEquals: { "aws:PrincipalArn": role.roleArn } },
      }),
    );
    this.addToResourcePolicy(
      new PolicyStatement({
        sid: "TheSyncGeneratesMacs",
        effect: Effect.ALLOW,
        principals: [role],
        actions: ["kms:GenerateMac"],
        resources: ["*"],
      }),
    );
  }
}
