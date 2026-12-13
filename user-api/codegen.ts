import type { CodegenConfig } from "@graphql-codegen/cli";

const config: CodegenConfig = {
  schema: ["schema.graphql", "aws-scalars.graphql"],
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
