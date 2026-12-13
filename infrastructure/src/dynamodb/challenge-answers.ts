import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  PutCommand,
  paginateQuery,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  Challenge,
  ChallengeAnswer,
  ChallengeId,
} from "@moneybackward/domain";
import type {
  ChallengeAnswers,
  CredentialsOwner,
} from "@moneybackward/usecase";
import { challengeAnswerSk, userPk } from "./keys";
import { record, text } from "./read";

/**
 * Answers in their own table, which only the sync reads (docs/adr/0007). An item keeps its
 * Challenge answered once the sync takes the answer out, until TTL deletes it at `deleteAfter`.
 */
export class DynamoDbChallengeAnswers implements ChallengeAnswers {
  constructor(
    private readonly db: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async give(
    owner: CredentialsOwner,
    challenge: Challenge,
    answer: ChallengeAnswer,
  ) {
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.tableName,
          Item: {
            ...this.key(owner, challenge.id),
            answer,
            // In epoch seconds, as TTL reads it. Nothing reads the answer past then.
            deleteAfter: Math.ceil(challenge.expiresAt.getTime() / 1000),
          },
          ConditionExpression: "attribute_not_exists(PK)",
        }),
      );
      return true;
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      return false;
    }
  }

  async take(owner: CredentialsOwner, id: ChallengeId) {
    try {
      const { Attributes } = await this.db.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: this.key(owner, id),
          UpdateExpression: "REMOVE answer",
          ConditionExpression: "attribute_exists(answer)",
          ReturnValues: "ALL_OLD",
        }),
      );
      return answerFromItem(Attributes?.answer);
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
      return undefined;
    }
  }

  async forget(owner: CredentialsOwner) {
    const pages = paginateQuery(
      { client: this.db },
      {
        TableName: this.tableName,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
        ExpressionAttributeValues: {
          ":pk": userPk(owner.userId),
          ":sk": challengeAnswerSk(owner.connectionId, "" as ChallengeId),
        },
        // The keys alone: IAM lets the deletion's role read nothing more (docs/adr/0007).
        ProjectionExpression: "PK, SK",
        Select: "SPECIFIC_ATTRIBUTES",
      },
    );
    for await (const { Items = [] } of pages) {
      for (const { PK, SK } of Items) {
        await this.db.send(
          new DeleteCommand({ TableName: this.tableName, Key: { PK, SK } }),
        );
      }
    }
  }

  private key(owner: CredentialsOwner, id: ChallengeId) {
    return {
      PK: userPk(owner.userId),
      SK: challengeAnswerSk(owner.connectionId, id),
    };
  }
}

function answerFromItem(value: unknown): ChallengeAnswer {
  const answer = record(value, "answer");
  if (answer.kind === "skipped" || answer.kind === "approved") {
    return { kind: answer.kind };
  }
  if (answer.kind === "answered") {
    return { kind: "answered", text: text(answer.text, "answer.text") };
  }
  throw new Error("answer.kind is unknown");
}
