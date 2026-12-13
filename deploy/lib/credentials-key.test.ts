import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { it } from "vitest";
import { CredentialsKey } from "./credentials-key";

const synthesized = () => {
  const stack = new Stack(new App(), "Test");
  const key = new CredentialsKey(stack, "Key", { prod: false });
  const sync = new Role(stack, "Sync", {
    assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
  });
  key.openableOnlyBy(sync);
  return {
    template: Template.fromStack(stack),
    syncArn: stack.resolve(sync.roleArn),
  };
};

it("lets only the sync's role open what the key seals, or seal a Remembered Device", () => {
  const { template, syncArn } = synthesized();
  const everyone = { AWS: "*" };
  template.hasResourceProperties("AWS::KMS::Key", {
    KeyPolicy: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Effect: "Deny",
          Principal: everyone,
          Action: "kms:Decrypt",
          Condition: { ArnNotEquals: { "aws:PrincipalArn": syncArn } },
        }),
        Match.objectLike({
          Effect: "Deny",
          Principal: everyone,
          Action: ["kms:GenerateDataKey*", "kms:Encrypt", "kms:ReEncryptTo"],
          Condition: {
            ArnNotEquals: { "aws:PrincipalArn": syncArn },
            Null: { "kms:EncryptionContext:purpose": "false" },
          },
        }),
      ]),
    },
  });
});

it("lets the sync's role make data keys for Remembered Devices alone, never for Credentials", () => {
  const { template } = synthesized();
  template.hasResourceProperties("AWS::IAM::Policy", {
    PolicyDocument: {
      Statement: [
        Match.objectLike({
          Action: "kms:GenerateDataKey",
          Condition: {
            StringEquals: {
              "kms:EncryptionContext:purpose": "rememberedDevice",
            },
          },
        }),
      ],
    },
  });
});
