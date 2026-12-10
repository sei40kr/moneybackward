import type { Brand } from "./brand";

/** How long a sync waits for the User to answer a Challenge (docs/adr/0001). */
export const CHALLENGE_ANSWER_WINDOW_MS = 10 * 60 * 1000;

/** The image an institution showed for a CAPTCHA, kept outside the domain until the sync ends. */
export type ChallengeImageId = Brand<string, "ChallengeImageId">;

export type ChallengePrompt =
  { kind: "oneTimePassword" } | { kind: "captcha"; image: ChallengeImageId };

export type Challenge = {
  prompt: ChallengePrompt;
  expiresAt: Date;
};

export function newChallenge(prompt: ChallengePrompt, now: Date): Challenge {
  return {
    prompt,
    expiresAt: new Date(now.getTime() + CHALLENGE_ANSWER_WINDOW_MS),
  };
}

export function isExpired(challenge: Challenge, now: Date): boolean {
  return now.getTime() >= challenge.expiresAt.getTime();
}
