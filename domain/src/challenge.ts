import type { Brand } from "./brand";
import { err, ok, type Result } from "./result";

/** How long a sync waits for the User to answer a Challenge (docs/adr/0001). */
export const CHALLENGE_ANSWER_WINDOW_MS = 10 * 60 * 1000;

/** The longest answer a Challenge takes, in characters. */
export const CHALLENGE_ANSWER_MAX_LENGTH = 64;

/** A ULID unique to one Challenge a sync raised; its image, if it shows one, is stored under it. */
export type ChallengeId = Brand<string, "ChallengeId">;

export const CHALLENGE_KINDS = [
  "oneTimePassword",
  "captcha",
  "approval",
  "question",
] as const;
export type ChallengeKind = (typeof CHALLENGE_KINDS)[number];

/** What the Institution asked, as the User is shown it. */
export type ChallengePrompt = {
  /** What the Institution showed beside it, such as where it sent the code. */
  hint: string | undefined;
} & (
  | { kind: "oneTimePassword" | "captcha" }
  /** `qrCode`: it shows a code to scan with its app, rather than notifying the app. */
  | { kind: "approval"; qrCode: boolean }
  /** `hint`: the question itself, word for word, such as a card's security code it asks for. */
  | { kind: "question"; hint: string }
);

export type Challenge = ChallengePrompt & {
  id: ChallengeId;
  /**
   * How many times the sync replaced its image, as when an approval's QR code expires and the
   * Institution shows a new one. Each one is stored under its own generation, so a URL signed for
   * one never loads another.
   */
  imageGeneration: number;
  /** When the sync stops waiting: the end of the answer window. */
  expiresAt: Date;
};

/**
 * A Challenge raised at `now`. Its answer window ends early when the sync must stop by
 * `stopBy`, so the sync still has time to go on with the answer.
 */
export function newChallenge(
  id: ChallengeId,
  prompt: ChallengePrompt,
  now: Date,
  stopBy: Date,
): Challenge {
  const end = Math.min(
    now.getTime() + CHALLENGE_ANSWER_WINDOW_MS,
    stopBy.getTime(),
  );
  return { ...prompt, id, imageGeneration: 0, expiresAt: new Date(end) };
}

export function isExpired(challenge: Challenge, now: Date): boolean {
  return now.getTime() >= challenge.expiresAt.getTime();
}

/**
 * What the User gave a Challenge: an answer or, for an approval, word that they approved it, for
 * the sync to go on with; or a skip that ends it.
 */
export type ChallengeAnswer =
  | { kind: "answered"; text: string }
  | { kind: "approved" }
  | { kind: "skipped" };

/** Whether the Challenge takes the answer: an approval takes "approved", the others text, and all a skip. */
export const takesAnswer = (
  challenge: ChallengePrompt,
  answer: ChallengeAnswer,
): boolean =>
  answer.kind === "skipped" ||
  (answer.kind === "approved") === (challenge.kind === "approval");

/** Whether the User is shown an image to answer the Challenge by: a CAPTCHA, or an approval's QR code. */
export const showsImage = (challenge: ChallengePrompt): boolean =>
  challenge.kind === "captcha" ||
  (challenge.kind === "approval" && challenge.qrCode);

export type ChallengeAnswerError = "answerMissing" | "answerTooLong";

/** The User's answer, trimmed; letter case is kept, since a CAPTCHA may tell it apart. */
export function challengeAnswer(
  text: string,
): Result<ChallengeAnswer, ChallengeAnswerError> {
  const trimmed = text.trim();
  if (!trimmed) return err("answerMissing");
  if ([...trimmed].length > CHALLENGE_ANSWER_MAX_LENGTH) {
    return err("answerTooLong");
  }
  return ok({ kind: "answered", text: trimmed });
}
