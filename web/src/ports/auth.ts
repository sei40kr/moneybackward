import type { Result } from "./result";

/** Who is signed in on this device. */
export type SignedIn = { readonly email: string };

/**
 * A User an administrator created signs in first with the temporary password from the invite
 * email, and has to set a password of their own before going further.
 */
export type SignInOutcome = SignedIn | "new-password-required";

/**
 * A password that was set, and the session it signed in with. "sign-in-again" when signing in
 * with it failed: the password stands, and the User signs in on ログイン.
 */
export type PasswordSet = SignedIn | "sign-in-again";

export type SignInError = "invalid-credentials" | "failed";
/** "expired": the sign-in it finishes is no longer valid, and the User signs in again. */
export type SetNewPasswordError = "invalid-password" | "expired" | "failed";
export type RequestPasswordResetError = "failed";
export type ResetPasswordError = "invalid-code" | "invalid-password" | "failed";
/** "other-devices-still-signed-in": the password was changed, but the other devices were not signed out. */
export type ChangePasswordError =
  | "wrong-password"
  | "invalid-password"
  | "other-devices-still-signed-in"
  | "failed";

/** "unavailable": the address cannot be used, such as one another User signs in with. */
export type ChangeEmailError = "unavailable" | "failed";
export type ConfirmEmailError = "invalid-code" | "failed";

export interface AuthPort {
  /** The session this device already holds, if it is still valid. */
  currentSession(): Promise<SignedIn | null>;
  signIn(
    email: string,
    password: string,
  ): Promise<Result<SignInOutcome, SignInError>>;
  /** Finishes a sign-in that ended in "new-password-required". */
  setNewPassword(
    newPassword: string,
  ): Promise<Result<SignedIn, SetNewPasswordError>>;
  signOut(): Promise<void>;
  /**
   * Emails a reset link to the address if it is registered. Succeeds either way, so the caller
   * cannot tell whether it is.
   */
  requestPasswordReset(
    email: string,
  ): Promise<Result<void, RequestPasswordResetError>>;
  /** Sets the password with the code from the email, and signs in with it. */
  resetPassword(input: {
    email: string;
    code: string;
    newPassword: string;
  }): Promise<Result<PasswordSet, ResetPasswordError>>;
  /**
   * Changes the signed-in User's password and signs out every other device; this device stays
   * signed in.
   */
  changePassword(input: {
    currentPassword: string;
    newPassword: string;
  }): Promise<Result<PasswordSet, ChangePasswordError>>;
  /** When the signed-in User last changed their password; null when it is not known. */
  passwordChangedAt(): Promise<Result<Date | null, "failed">>;
  /**
   * Emails a code to the new address. The User keeps signing in with the current one until
   * confirmEmail gets the code.
   */
  changeEmail(email: string): Promise<Result<void, ChangeEmailError>>;
  /**
   * Makes the address changeEmail was given the User's, with the code sent to it. currentSession
   * may name the old address for a few minutes after.
   */
  confirmEmail(code: string): Promise<Result<void, ConfirmEmailError>>;
}
