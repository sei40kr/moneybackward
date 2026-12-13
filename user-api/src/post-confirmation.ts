import type { UserId } from "@moneybackward/domain";
import {
  type PasswordChanges,
  passwordChanged,
  type UserSessions,
} from "@moneybackward/usecase";
import type { PostConfirmationTriggerEvent } from "aws-lambda";

/**
 * Cognito's PostConfirmation trigger. A User who reset their password may have forgotten it
 * because someone else knew it, so the reset logs out every Session.
 */
export async function handlePostConfirmation(
  event: PostConfirmationTriggerEvent,
  deps: {
    cognito: UserSessions;
    passwords: PasswordChanges;
    now: () => Date;
  },
): Promise<PostConfirmationTriggerEvent> {
  if (event.triggerSource === "PostConfirmation_ConfirmForgotPassword") {
    const userId = event.request.userAttributes.sub as UserId;
    await deps.cognito.signOutEverywhere(userId);
    // The reset stands without its date, which only 最終変更 shows.
    await passwordChanged(deps, userId).catch((error: unknown) => {
      console.error("Could not record the password reset", error);
    });
  }
  return event;
}
