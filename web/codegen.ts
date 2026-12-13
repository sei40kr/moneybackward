import type { CodegenConfig } from "@graphql-codegen/cli";

// The same contract user-api builds from; the Screen API adapter types its calls with these.
const config: CodegenConfig = {
  schema: ["../user-api/schema.graphql", "../user-api/aws-scalars.graphql"],
  generates: {
    "src/generated/graphql.ts": {
      plugins: ["typescript"],
      config: {
        enumsAsTypes: true,
        scalars: { ID: "string", AWSDate: "string", AWSDateTime: "string" },
        avoidOptionals: { field: true },
      },
    },
  },
};
export default config;
