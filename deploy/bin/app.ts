import { App, Stack } from "aws-cdk-lib";
import { DataTable } from "../lib/table";

const STAGES = ["dev", "prod"] as const;

const app = new App();
const stage = app.node.tryGetContext("stage") ?? "dev";
if (!STAGES.includes(stage)) {
  throw new Error(
    `Unknown stage "${stage}"; expected one of ${STAGES.join(", ")}`,
  );
}

const stack = new Stack(app, `MoneyBackward-${stage}`);
new DataTable(stack, "Table", { prod: stage === "prod" });
