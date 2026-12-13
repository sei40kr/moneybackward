import {
  answerableChallenge,
  type Challenge,
  type ChallengeAnswer,
  type ChallengeAnswerError,
  type ChallengeId,
  type Connection,
  challengeAnswer,
  err,
  ok,
  type Result,
  takesAnswer,
} from "@moneybackward/domain";
import type { Connections } from "./connections";
import type { CredentialsOwner } from "./credentials";

/**
 * Where the User's answer waits for the sync (docs/adr/0007). The Screen API gives it, and only
 * the sync can take it back out.
 */
export interface ChallengeAnswers {
  /**
   * Stores the answer to the Connection's Challenge until the sync takes it or the Challenge
   * expires. Returns false and stores nothing when the Challenge already had one.
   */
  give(
    owner: CredentialsOwner,
    challenge: Challenge,
    answer: ChallengeAnswer,
  ): Promise<boolean>;
  /** Removes and returns the answer given to the Challenge; undefined while it has none. */
  take(
    owner: CredentialsOwner,
    id: ChallengeId,
  ): Promise<ChallengeAnswer | undefined>;
  /** Deletes every answer given for the Connection's Challenges, without reading one. */
  forget(owner: CredentialsOwner): Promise<void>;
}

/** The picture an Institution shows for a CAPTCHA or an approval's QR code, as the browser received it. */
export type ChallengeImage = { bytes: Uint8Array; contentType: string };

/**
 * Challenges' images, kept for a day at most, each under its Challenge and its imageGeneration. A
 * QR code signs in to the Institution: never log one.
 */
export interface ChallengeImages {
  /** Stores the image of the Challenge's current generation. Only the sync can. */
  put(
    owner: CredentialsOwner,
    challenge: Challenge,
    image: ChallengeImage,
  ): Promise<void>;
  /** A URL the User's browser can load the current generation's image from, for a few minutes. */
  url(owner: CredentialsOwner, challenge: Challenge): Promise<string>;
  /** Deletes every image of the Connection's Challenges. */
  remove(owner: CredentialsOwner): Promise<void>;
}

/** Tells the User's open screens that one of their Connections changed. */
export interface ConnectionChanges {
  publish(connection: Connection): Promise<void>;
}

export type GiveAnswerError =
  /** No such Connection is the User's. */
  | "connectionNotFound"
  /** No sync of it waits for an answer. */
  | "noChallenge"
  | "challengeExpired"
  /** It was answered or skipped already. */
  | "challengeAnswered"
  /** It takes the other way of answering: an approval approveChallenge, the others answerChallenge. */
  | "wrongKind";

type GiveAnswerDeps = {
  connections: Connections;
  answers: ChallengeAnswers;
  now: () => Date;
};

/** Hands the User's answer to the sync waiting on the Connection's Challenge. */
export async function answerChallenge(
  deps: GiveAnswerDeps,
  owner: CredentialsOwner,
  text: string,
): Promise<Result<Connection, GiveAnswerError | ChallengeAnswerError>> {
  const answer = challengeAnswer(text);
  if (!answer.ok) return answer;
  return give(deps, owner, answer.value);
}

/** Tells the sync waiting on the Connection's approval that the User approved it in the Institution's app. */
export function approveChallenge(
  deps: GiveAnswerDeps,
  owner: CredentialsOwner,
): Promise<Result<Connection, GiveAnswerError>> {
  return give(deps, owner, { kind: "approved" });
}

/** Tells the sync waiting on the Connection's Challenge to stop; it ends as challengeUnanswered. */
export function skipChallenge(
  deps: GiveAnswerDeps,
  owner: CredentialsOwner,
): Promise<Result<Connection, GiveAnswerError>> {
  return give(deps, owner, { kind: "skipped" });
}

async function give(
  deps: GiveAnswerDeps,
  owner: CredentialsOwner,
  answer: ChallengeAnswer,
): Promise<Result<Connection, GiveAnswerError>> {
  const connection = await deps.connections.find(
    owner.userId,
    owner.connectionId,
  );
  if (!connection) return err("connectionNotFound");
  const challenge = answerableChallenge(connection, deps.now());
  if (!challenge.ok) return challenge;
  if (!takesAnswer(challenge.value, answer)) return err("wrongKind");
  return (await deps.answers.give(owner, challenge.value, answer))
    ? ok(connection)
    : err("challengeAnswered");
}
