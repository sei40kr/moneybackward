import type { SessionId, UserId } from "@moneybackward/domain";
import {
  MemoryPasswordChanges,
  MemoryUserSessions,
} from "@moneybackward/usecase/memory";
import type {
  CustomMessageTriggerEvent,
  PostConfirmationTriggerEvent,
} from "aws-lambda";
import { describe, expect, it, vi } from "vitest";
import { handleCustomMessage } from "./custom-message";
import { handlePostConfirmation } from "./post-confirmation";

// The User's ID is the sub. userName differs, so a test fails if a trigger reads it instead.
const sub = "11111111-2222-3333-4444-555555555555";

const base = {
  version: "1",
  region: "ap-northeast-1",
  userPoolId: "ap-northeast-1_abc",
  userName: "demo-username",
  callerContext: { awsSdkVersion: "1", clientId: "client" },
};

const customMessageEvent = (
  triggerSource: CustomMessageTriggerEvent["triggerSource"],
): CustomMessageTriggerEvent => ({
  ...base,
  triggerSource,
  request: {
    userAttributes: { email: "demo@example.com" },
    codeParameter: "{####}",
    linkParameter: "{##Click Here##}",
    usernameParameter: null,
  },
  response: { smsMessage: null, emailMessage: null, emailSubject: null },
});

const postConfirmationEvent = (
  triggerSource: PostConfirmationTriggerEvent["triggerSource"],
): PostConfirmationTriggerEvent => ({
  ...base,
  triggerSource,
  request: {
    userAttributes: { sub, email: "demo@example.com" },
  },
  response: {},
});

describe("handleCustomMessage", () => {
  it("links the reset email to the app with the address and the code", () => {
    const event = handleCustomMessage(
      customMessageEvent("CustomMessage_ForgotPassword"),
      "https://app.example.com",
    );
    expect(event.response.emailMessage).toContain(
      "https://app.example.com/password/new/?email=demo%40example.com&amp;code={####}",
    );
    expect(event.response.emailSubject).toBeTruthy();
  });

  it("puts the code for a new address in a Japanese email", () => {
    for (const source of [
      "CustomMessage_UpdateUserAttribute",
      "CustomMessage_VerifyUserAttribute",
    ] as const) {
      const event = handleCustomMessage(
        customMessageEvent(source),
        "https://app.example.com",
      );
      expect(event.response.emailMessage).toContain("<b>{####}</b>");
      expect(event.response.emailSubject).toBe(
        "MoneyBackward メールアドレスの確認",
      );
    }
  });

  it("leaves other messages as Cognito wrote them", () => {
    const event = handleCustomMessage(
      customMessageEvent("CustomMessage_AdminCreateUser"),
      "https://app.example.com",
    );
    expect(event.response.emailMessage).toBeNull();
  });
});

const now = new Date("2026-12-10T00:00:00Z");
const user = sub as UserId;

describe("handlePostConfirmation", () => {
  const setup = () => {
    const cognito = new MemoryUserSessions();
    cognito.held.set(user, [
      {
        id: "tkn-a" as SessionId,
        device: "Chrome, macOS",
        lastUsedAt: now,
      },
    ]);
    return {
      cognito,
      passwords: new MemoryPasswordChanges(),
      now: () => now,
    };
  };

  it("logs out every Session after a password reset, and records the change", async () => {
    const deps = setup();
    await handlePostConfirmation(
      postConfirmationEvent("PostConfirmation_ConfirmForgotPassword"),
      deps,
    );
    expect(deps.cognito.signedOutEverywhere).toEqual([user]);
    expect(await deps.cognito.list(user)).toEqual([]);
    expect(await deps.passwords.lastChangedAt(user)).toEqual(now);
  });

  it("finishes the reset even when its date cannot be recorded", async () => {
    const deps = setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    deps.passwords.record = async () => {
      throw new Error("table unavailable");
    };
    await expect(
      handlePostConfirmation(
        postConfirmationEvent("PostConfirmation_ConfirmForgotPassword"),
        deps,
      ),
    ).resolves.toMatchObject({ userName: "demo-username" });
    expect(deps.cognito.signedOutEverywhere).toEqual([user]);
    expect(error).toHaveBeenCalledWith(
      "Could not record the password reset",
      expect.objectContaining({ message: "table unavailable" }),
    );
    error.mockRestore();
  });

  it("does nothing for any other confirmation", async () => {
    const deps = setup();
    await handlePostConfirmation(
      postConfirmationEvent("PostConfirmation_ConfirmSignUp"),
      deps,
    );
    expect(deps.cognito.signedOutEverywhere).toEqual([]);
    expect(await deps.cognito.list(user)).toHaveLength(1);
    expect(await deps.passwords.lastChangedAt(user)).toBeUndefined();
  });
});
