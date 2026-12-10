import { App, Stack } from "aws-cdk-lib";

const STAGES = ["dev", "prod"] as const;

const app = new App();
const stage = app.node.tryGetContext("stage") ?? "dev";
if (!STAGES.includes(stage)) {
  throw new Error(
    `Unknown stage "${stage}"; expected one of ${STAGES.join(", ")}`,
  );
}

new Stack(app, `MoneyBackward-${stage}`);
