import type { CustomMessageTriggerEvent } from "aws-lambda";

/**
 * Cognito's CustomMessage trigger. The reset email links to 新しいパスワードを設定 with the address
 * and the code, so the User does not copy a code by hand. The code that verifies a new address
 * is typed on メールアドレスを変更, which is still open on the device that asked for it.
 */
export function handleCustomMessage(
  event: CustomMessageTriggerEvent,
  appUrl: string,
): CustomMessageTriggerEvent {
  if (event.triggerSource === "CustomMessage_ForgotPassword") {
    const email = encodeURIComponent(event.request.userAttributes.email ?? "");
    // Cognito puts the code where codeParameter stands; &amp; because the body is HTML.
    const link = `${appUrl}/password/new/?email=${email}&amp;code=${event.request.codeParameter}`;
    event.response.emailSubject = "MoneyBackward パスワードのリセット";
    event.response.emailMessage = [
      "<p>パスワードをリセットするには、次のリンクを開いてください。</p>",
      `<p><a href="${link}">${link}</a></p>`,
      "<p>リンクは1時間有効です。心当たりがない場合は、このメールを破棄してください。</p>",
    ].join("");
  } else if (
    event.triggerSource === "CustomMessage_UpdateUserAttribute" ||
    event.triggerSource === "CustomMessage_VerifyUserAttribute"
  ) {
    event.response.emailSubject = "MoneyBackward メールアドレスの確認";
    event.response.emailMessage = [
      "<p>メールアドレスを変更するには、次の確認コードを入力してください。</p>",
      `<p><b>${event.request.codeParameter}</b></p>`,
      "<p>コードは24時間有効です。心当たりがない場合は、このメールを破棄してください。メールアドレスは変更されません。</p>",
    ].join("");
  }
  return event;
}
