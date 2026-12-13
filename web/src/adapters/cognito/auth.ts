import {
  type CognitoAuth,
  createCognitoAuth as createClient,
} from "amazon-cognito-identity-js";
import type { Query } from "../../generated/graphql";
import {
  type AuthPort,
  type ChangeEmailError,
  type ChangePasswordError,
  type ConfirmEmailError,
  err,
  ok,
  type PasswordSet,
  type ResetPasswordError,
  type SignedIn,
  type SetNewPasswordError,
  type SignInError,
} from "../../ports";
import { type Call, screenApiCall } from "../screen-api/call";
import type { CognitoConfig } from "./config";

const errorName = (e: unknown) => (e instanceof Error ? e.name : "");

export const createCognitoClient = (config: CognitoConfig) =>
  createClient({
    userPoolId: config.userPoolId,
    clientId: config.clientId,
    region: config.region,
  });

/** The ID token of the session `client` holds; fetchAuthSession refreshes it once it expires. */
export const idTokenOf = (client: CognitoAuth) => async () => {
  const { tokens } = await client.fetchAuthSession();
  if (!tokens?.idToken) throw new Error("Not signed in");
  return tokens.idToken.toString();
};

/** The Screen API, with the ID token of the session `client` holds. */
export const screenApiOf = (config: CognitoConfig, client: CognitoAuth) =>
  screenApiCall(config.screenApiUrl, idTokenOf(client));

/** `client` holds the session; pass the one the other adapters take their tokens from. */
export function createCognitoAuth(
  config: CognitoConfig,
  client: CognitoAuth = createCognitoClient(config),
  call: Call = screenApiOf(config, client),
): AuthPort {
  async function currentSession(): Promise<SignedIn | null> {
    try {
      const { tokens } = await client.fetchAuthSession();
      const email = tokens?.idToken?.payload.email;
      return typeof email === "string" ? { email } : null;
    } catch {
      return null;
    }
  }

  async function signIn(email: string, password: string) {
    try {
      // A signed-in device cannot sign in again until it signs out.
      await client.signOut();
      const { nextStep } = await client.signIn({ username: email, password });
      if (
        nextStep.signInStep === "CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED"
      ) {
        return ok("new-password-required" as const);
      }
      const session =
        nextStep.signInStep === "DONE" ? await currentSession() : null;
      return session ? ok(session) : err<SignInError>("failed");
    } catch (e) {
      return err<SignInError>(
        ["NotAuthorizedException", "UserNotFoundException"].includes(
          errorName(e),
        )
          ? "invalid-credentials"
          : "failed",
      );
    }
  }

  /** Signs in with a password the pool has just accepted, which stands even if this fails. */
  async function signInWithNewPassword(
    email: string,
    password: string,
  ): Promise<PasswordSet> {
    const signedIn = await signIn(email, password);
    return signedIn.ok && signedIn.value !== "new-password-required"
      ? signedIn.value
      : "sign-in-again";
  }

  /**
   * Cognito's GlobalSignOut, called directly: the client's `signOut({ global: true })` falls back
   * to signing out this device alone when it fails, and still reports success.
   */
  async function signOutEverywhere() {
    const { tokens } = await client.fetchAuthSession();
    if (!tokens) throw new Error("Not signed in");
    const response = await fetch(
      `https://cognito-idp.${config.region}.amazonaws.com/`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-amz-json-1.1",
          "X-Amz-Target": "AWSCognitoIdentityProviderService.GlobalSignOut",
        },
        body: JSON.stringify({ AccessToken: tokens.accessToken.toString() }),
      },
    );
    if (!response.ok) throw new Error(`GlobalSignOut: ${response.status}`);
  }

  /**
   * Records the change for 最終変更 (docs/adr/0009). Cognito runs no trigger on a changed password,
   * and the one it runs on a first password also runs on every sign-in and refresh. The password
   * stands either way, so a failure only leaves the date stale.
   */
  async function recordPasswordChange() {
    await call("mutation { passwordChanged }", undefined, () => undefined);
  }

  return {
    currentSession,
    signIn,
    async setNewPassword(newPassword) {
      try {
        const { nextStep } = await client.confirmSignIn({
          challengeResponse: newPassword,
        });
        const session =
          nextStep.signInStep === "DONE" ? await currentSession() : null;
        if (session) await recordPasswordChange();
        return session ? ok(session) : err<SetNewPasswordError>("failed");
      } catch (e) {
        const name = errorName(e);
        return err<SetNewPasswordError>(
          name === "InvalidPasswordException" ||
            name === "InvalidParameterException"
            ? "invalid-password"
            : // Cognito's challenge session timed out, or this client holds none to answer.
              [
                  "NotAuthorizedException",
                  "SignInException",
                  "SignInRestartRequiredException",
                ].includes(name)
              ? "expired"
              : "failed",
        );
      }
    },
    // Revokes this device's refresh token, which ends its Session.
    signOut: () => client.signOut(),
    async requestPasswordReset(email) {
      try {
        await client.resetPassword({ username: email });
      } catch (e) {
        // The pool answers the same for an address it does not know, but not on every path.
        if (
          !["UserNotFoundException", "InvalidParameterException"].includes(
            errorName(e),
          )
        ) {
          return err("failed");
        }
      }
      return ok(undefined);
    },
    async resetPassword({ email, code, newPassword }) {
      try {
        await client.confirmResetPassword({
          username: email,
          confirmationCode: code,
          newPassword,
        });
      } catch (e) {
        const name = errorName(e);
        return err<ResetPasswordError>(
          name === "CodeMismatchException" || name === "ExpiredCodeException"
            ? "invalid-code"
            : name === "InvalidPasswordException" ||
                name === "InvalidParameterException"
              ? "invalid-password"
              : "failed",
        );
      }
      // The pool has already signed the User out everywhere, so this starts a fresh session.
      return ok(await signInWithNewPassword(email, newPassword));
    },
    async changePassword({ currentPassword, newPassword }) {
      const session = await currentSession();
      if (!session) return err("failed");
      try {
        await client.updatePassword({
          oldPassword: currentPassword,
          newPassword,
        });
      } catch (e) {
        const name = errorName(e);
        return err<ChangePasswordError>(
          name === "NotAuthorizedException"
            ? "wrong-password"
            : name === "InvalidPasswordException" ||
                name === "InvalidParameterException"
              ? "invalid-password"
              : "failed",
        );
      }
      // Now, while this device's Session lasts: the global sign-out below ends it.
      await recordPasswordChange();
      // No backend call revokes the other devices' tokens but a global sign-out, which also ends
      // this device's session; sign in again with the new password to keep it.
      try {
        await signOutEverywhere();
      } catch {
        return err("other-devices-still-signed-in");
      }
      return ok(await signInWithNewPassword(session.email, newPassword));
    },
    async passwordChangedAt() {
      const result = await call(
        "query { passwordChangedAt }",
        undefined,
        ({ passwordChangedAt }: Pick<Query, "passwordChangedAt">) =>
          passwordChangedAt ? new Date(passwordChangedAt) : null,
      );
      return result.ok ? result : err("failed");
    },
    async changeEmail(email) {
      try {
        // The pool keeps the current address until the new one is verified (keepOriginal).
        await client.updateUserAttribute({
          userAttribute: { attributeKey: "email", value: email },
        });
        return ok(undefined);
      } catch (e) {
        return err<ChangeEmailError>(
          [
            "AliasExistsException",
            "UsernameExistsException",
            "InvalidParameterException",
          ].includes(errorName(e))
            ? "unavailable"
            : "failed",
        );
      }
    },
    async confirmEmail(code) {
      try {
        await client.confirmUserAttribute({
          userAttributeKey: "email",
          confirmationCode: code,
        });
      } catch (e) {
        return err<ConfirmEmailError>(
          ["CodeMismatchException", "ExpiredCodeException"].includes(
            errorName(e),
          )
            ? "invalid-code"
            : "failed",
        );
      }
      // The ID token names the old address until it is refreshed; if this fails, until it expires.
      await client
        .fetchAuthSession({ forceRefresh: true })
        .catch(() => undefined);
      return ok(undefined);
    },
  };
}
