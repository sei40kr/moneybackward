import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { App, Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { UserPool } from "aws-cdk-lib/aws-cognito";
import { Kind, parse, visit } from "graphql";
import { expect, it } from "vitest";
import { Challenges } from "./challenges";
import { CredentialsKey } from "./credentials-key";
import { InstitutionKeyMacKey } from "./institution-key-mac-key";
import { ScreenApi } from "./screen-api";
import { Sync } from "./sync";
import { DataTable } from "./table";

const ROOT_TYPES = new Set(["Query", "Mutation", "Subscription"]);

const schema = () =>
  parse(
    readFileSync(
      resolve(import.meta.dirname, "../../user-api/schema.graphql"),
      "utf8",
    ),
  );

it("resolves every Query, Mutation and Subscription field of the schema", () => {
  // Synthesizes without bundling the functions: only the resolvers are under test.
  const app = new App({ context: { "aws:cdk:bundling-stacks": [] } });
  const stack = new Stack(app, "Test");
  const challenges = new Challenges(stack, "Challenges", { prod: false });
  const table = new DataTable(stack, "Table", { prod: false });
  const credentialsKey = new CredentialsKey(stack, "CredentialsKey", {
    prod: false,
  });
  new ScreenApi(stack, "ScreenApi", {
    prod: false,
    userPool: new UserPool(stack, "UserPool"),
    table,
    credentialsKey,
    sync: new Sync(stack, "Sync", {
      prod: false,
      table,
      credentialsKey,
      keyMacKey: new InstitutionKeyMacKey(stack, "InstitutionKeyMacKey", {
        prod: false,
      }),
      challenges,
    }),
    challenges,
  });
  const resolved = new Set(
    Object.values(
      Template.fromStack(stack).findResources("AWS::AppSync::Resolver"),
    ).map(({ Properties }) => `${Properties.TypeName}.${Properties.FieldName}`),
  );

  const fields = schema().definitions.flatMap((definition) =>
    (definition.kind === Kind.OBJECT_TYPE_DEFINITION ||
      definition.kind === Kind.OBJECT_TYPE_EXTENSION) &&
    ROOT_TYPES.has(definition.name.value)
      ? (definition.fields ?? []).map(
          (field) => `${definition.name.value}.${field.name.value}`,
        )
      : [],
  );
  expect(fields.filter((field) => !resolved.has(field))).toEqual([]);
});

// graphql-js takes the name `on`, but AppSync fails the whole schema on it ("Failed to parse schema
// document"), and CloudFormation reports only that the schema did not stabilize.
it("names nothing `on`, which AppSync's parser refuses", () => {
  const named: string[] = [];
  visit(schema(), {
    Name(node) {
      if (node.value === "on") named.push(`line ${node.loc?.startToken.line}`);
    },
  });
  expect(named).toEqual([]);
});
