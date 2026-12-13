import {
  type ChallengeKind,
  INSTITUTION_PROFILES,
  type Notification,
  type SyncFailure,
} from "@moneybackward/domain";

/** What a Notification says, and the page of the web app it opens. */
export type Message = { title: string; body: string; path: string };

/** Only the failures notificationFor notifies of are ever sent; the rest keep the table whole. */
const FAILED: Record<SyncFailure, string> = {
  credentialsRejected:
    "ログイン情報が正しくないため、ログインできませんでした。ログイン情報を更新するまで、自動取得を止めています。",
  consentRequired:
    "ログイン後に確認が必要な画面が表示されたため、取得を中止しました。金融機関のサイトで操作を済ませてから、再取得してください。",
  siteChanged:
    "サイトの変更を検出したため、取得できませんでした。次回の自動取得でも試します。",
  institutionUnavailable:
    "金融機関のサイトが応答しないため、取得できませんでした。",
  challengeUnanswered: "追加認証が入力されなかったため、取得を中止しました。",
  challengeUnsupported:
    "このサービスが対応していない追加認証を求められたため、取得できませんでした。次回の自動取得でも試します。",
  internalError: "このサービス側のエラーか時間切れで、取得できませんでした。",
};

/** What a Challenge's Notification asks for, given its Connection and when it expires. */
const CHALLENGE: Record<
  ChallengeKind,
  (where: string, by: string) => { title: string; body: string }
> = {
  oneTimePassword: (where, by) => ({
    title: "ワンタイムパスワードの入力が必要です",
    body: `${where}の取得を続けるには、${by}までにワンタイムパスワードを入力してください。`,
  }),
  captcha: (where, by) => ({
    title: "画像認証の入力が必要です",
    body: `${where}の取得を続けるには、${by}までに画像認証を入力してください。`,
  }),
  question: (where, by) => ({
    title: "金融機関からの質問への回答が必要です",
    body: `${where}の取得を続けるには、${by}までに金融機関からの質問に回答してください。`,
  }),
  approval: (where, by) => ({
    title: "ログインの承認が必要です",
    body: `${where}の取得を続けるには、${by}までに金融機関のアプリでログインを承認し、このサービスで「承認しました」を押してください。`,
  }),
};

/** HH:mm on Japan time. */
const jstTime = (at: Date) =>
  at.toLocaleTimeString("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * The Notification in Japanese: what happened to which Connection at which Institution. Never
 * Credentials, amounts or account numbers. Paths end in a slash, as the web app's routes do.
 */
export function messageOf({ connection, about }: Notification): Message {
  const { id, name } = connection;
  const where = `${name}(${INSTITUTION_PROFILES[connection.institution].name})`;
  switch (about.kind) {
    case "challenge": {
      const { kind, expiresAt } = about.challenge;
      return {
        ...CHALLENGE[kind](where, jstTime(expiresAt)),
        path: `/connections/${id}/challenge/`,
      };
    }
    case "syncFailed":
      return {
        title: `${name}の取得に失敗しました`,
        body: `${where}: ${FAILED[about.reason]}`,
        path: `/connections/${id}/`,
      };
    case "deletionFailed":
      return {
        title: `${name}の削除に失敗しました`,
        body: `${where}を削除できませんでした。もう一度削除してください。`,
        path: `/connections/${id}/`,
      };
  }
}
