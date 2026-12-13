import {
  BatchWriteCommand,
  type DynamoDBDocumentClient,
  paginateQuery,
  type QueryCommandInput,
} from "@aws-sdk/lib-dynamodb";

/** A batch write takes at most this many requests. */
const BATCH = 25;

/** Writes of one batch before giving up: about 6 seconds of backoff, for throttling to pass. */
const ATTEMPTS = 6;

/**
 * Deletes every item the query finds, a page at a time. The query reads the keys alone. Running
 * it again after it stopped partway deletes the rest.
 */
export async function deleteFound(
  db: DynamoDBDocumentClient,
  query: Omit<QueryCommandInput, "ProjectionExpression" | "Select">,
): Promise<void> {
  const tableName = query.TableName as string;
  const pages = paginateQuery(
    { client: db },
    { ...query, ProjectionExpression: "PK, SK" },
  );
  for await (const { Items = [] } of pages) {
    for (let i = 0; i < Items.length; i += BATCH) {
      let requests = Items.slice(i, i + BATCH).map(({ PK, SK }) => ({
        DeleteRequest: { Key: { PK, SK } },
      }));
      for (let attempt = 1; requests.length > 0; attempt++) {
        if (attempt > 1) {
          await new Promise((r) => setTimeout(r, 100 * 2 ** (attempt - 1)));
        }
        const { UnprocessedItems } = await db.send(
          new BatchWriteCommand({ RequestItems: { [tableName]: requests } }),
        );
        requests = (UnprocessedItems?.[tableName] ?? []) as typeof requests;
        if (attempt === ATTEMPTS && requests.length > 0) {
          throw new Error("DynamoDB left deletes unprocessed");
        }
      }
    }
  }
}
