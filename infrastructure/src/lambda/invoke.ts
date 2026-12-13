import { InvokeCommand, type LambdaClient } from "@aws-sdk/client-lambda";

/**
 * Invokes the Lambda asynchronously: Lambda queues the event, retries a run that fails, and the
 * call returns at once.
 */
export async function invokeAsync(
  lambda: LambdaClient,
  functionName: string,
  event: object,
): Promise<void> {
  await lambda.send(
    new InvokeCommand({
      FunctionName: functionName,
      InvocationType: "Event",
      Payload: JSON.stringify(event),
    }),
  );
}
