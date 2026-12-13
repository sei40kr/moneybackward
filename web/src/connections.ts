import {
  CHALLENGE_ANSWER_MAX_LENGTH,
  CHALLENGE_ANSWER_WINDOW_MS,
} from "@moneybackward/domain";
import type {
  Account,
  AnswerChallengeError,
  Challenge,
  Connection,
  ConnectionStatus,
  SyncFailure,
  SyncNowError,
} from "./ports";

/** How the screens put each kind of Challenge. */
export const CHALLENGES: Record<
  Challenge["kind"],
  {
    name: string;
    /** On a phone's banner and the status badge. */
    short: string;
    /** What answering it is called, on its buttons. */
    action: string;
    /** The answer field's label; an approval has none, but names itself so. */
    label: string;
    /** What the banner asks for: on a PC, and shorter on a phone. */
    ask: string;
    askShort: string;
    /** The Challenge page's lead. */
    lead: string;
  }
> = {
  oneTimePassword: {
    name: "ワンタイムパスワード",
    short: "OTP",
    action: "コードを入力",
    label: "SMSで届いた6桁のコード",
    ask: "SMSで届いた6桁のコードを入力してください。",
    askShort: "SMSのコードを入力してください。",
    lead: "コードを送ると、そのまま明細の取得を続けます。",
  },
  question: {
    name: "質問への回答",
    short: "回答",
    action: "回答する",
    label: "回答",
    ask: "金融機関からの質問に回答してください。",
    askShort: "質問に回答してください。",
    lead: "回答を送ると、そのまま明細の取得を続けます。",
  },
  captcha: {
    name: "画像認証",
    short: "画像認証",
    action: "文字を入力",
    label: "画像に表示されている文字",
    ask: "画像に表示されている文字を入力してください。",
    askShort: "画像の文字を入力してください。",
    lead: "画像の文字を送ると、そのまま明細の取得を続けます。",
  },
  approval: {
    name: "ログイン承認",
    short: "承認",
    action: "承認する",
    label: "ログインの承認",
    ask: "金融機関のアプリでログインを承認してください。",
    askShort: "アプリで承認してください。",
    lead: "金融機関のアプリで承認してから「承認しました」を押すと、そのまま明細の取得を続けます。",
  },
};

/** The Challenge the Connection waits on, while it can still be answered. */
export const openChallenge = (c: Connection, now: Date): Challenge | null =>
  c.status.kind === "awaitingChallenge" &&
  c.status.challenge.expiresAt.getTime() > now.getTime()
    ? c.status.challenge
    : null;

const msLeft = (challenge: Challenge, now: Date) =>
  Math.max(0, challenge.expiresAt.getTime() - now.getTime());

/** Whole minutes left to answer, rounded up: 7:42 left is 8. */
export const minutesLeft = (challenge: Challenge, now: Date) =>
  Math.ceil(msLeft(challenge, now) / 60_000);

/** The time left to answer, as the Challenge page counts it down: 7:42. 0:00 only once expired. */
export function countdown(challenge: Challenge, now: Date): string {
  const seconds = Math.ceil(msLeft(challenge, now) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** How much of a full Answer Window is left, from 0 to 1. */
export const windowLeft = (challenge: Challenge, now: Date) =>
  Math.min(1, msLeft(challenge, now) / CHALLENGE_ANSWER_WINDOW_MS);

/** Why an answer or a skip was refused, for a Challenge of `kind`. */
export function challengeRefusal(
  kind: Challenge["kind"],
  error: AnswerChallengeError,
): string {
  switch (error) {
    case "answerMissing":
      return `${CHALLENGES[kind].label}を入力してください。`;
    case "answerTooLong":
      return `${CHALLENGE_ANSWER_MAX_LENGTH}文字以内で入力してください。`;
    case "challengeExpired":
      return "入力期限を過ぎたため、今回の取得を中止しました。次回の定期取得で再挑戦します。";
    case "challengeAnswered":
      return "この認証には回答済みです。取得の結果は接続一覧に表示します。";
    case "noChallenge":
      return "この接続は今、入力を待っていません。取得の結果は接続一覧に表示します。";
    case "connectionNotFound":
      return "この接続が見つかりませんでした。";
    case "failed":
      return "送信できませんでした。時間をおいて、もう一度お試しください。";
  }
}

/** A status badge's colors: Chakra's palette of that name, at 100, 500 and 700. */
export type Tone = "green" | "orange" | "red" | "gray" | "blue";

const REASONS: Record<SyncFailure, string> = {
  credentialsRejected: "パスワード更新まで停止中",
  consentRequired: "ログイン後の確認画面を検出",
  siteChanged: "サイトの変更を検出",
  institutionUnavailable: "金融機関のサイトが応答しません",
  // Skipped, answered wrongly, or left until the Answer Window ended.
  challengeUnanswered: "追加認証が未完了",
  challengeUnsupported: "未対応の追加認証を検出",
  internalError: "このサービス側のエラーか時間切れ",
};

/**
 * How the list shows a status: a badge, and why it fails or is paused. A sync that runs (isRunning)
 * shows as 取得中, unless it waits on a Challenge or the User deleted the Connection.
 */
export function describeStatus(
  status: ConnectionStatus,
  running: boolean,
): {
  label: string;
  tone: Tone;
  reason: string | null;
  /** Shown with a spinner in place of the badge's dot. */
  syncing?: true;
} {
  if (
    running &&
    !isDeleting({ status }) &&
    status.kind !== "awaitingChallenge"
  ) {
    return { label: "取得中", tone: "blue", reason: null, syncing: true };
  }
  switch (status.kind) {
    case "healthy":
      return { label: "正常", tone: "green", reason: null };
    case "awaitingChallenge":
      return {
        label: `${CHALLENGES[status.challenge.kind].short}待ち`,
        tone: "orange",
        reason: null,
      };
    case "failing":
      return { label: "取得失敗", tone: "red", reason: REASONS[status.reason] };
    case "paused":
      return {
        label:
          status.reason === "credentialsRejected" ? "認証エラー" : "要対応",
        tone: "red",
        reason: REASONS[status.reason],
      };
    case "deleting":
      return { label: "削除中", tone: "gray", reason: null };
    case "deletionFailed":
      return {
        label: "削除に失敗",
        tone: "red",
        reason: "もう一度削除してください",
      };
  }
}

/** What a Connection's page says of its last sync's failure, and what the User can do next. */
export type Advice = {
  readonly title: string;
  readonly body: string;
  /** What to do, in order; empty when nothing but waiting or a retry helps. */
  readonly steps: readonly string[];
  /** Why scheduled syncs stopped; null when they go on. */
  readonly paused: string | null;
};

/** The failure as the Institution `institution` (its name) reported it. */
export function adviceFor(reason: SyncFailure, institution: string): Advice {
  switch (reason) {
    case "credentialsRejected":
      return {
        title: "ログイン情報が正しくないため、ログインできませんでした",
        body: `${institution}がログインIDかパスワードを受け付けませんでした。${institution}で変更した場合は、下で新しいログイン情報に更新してください。`,
        steps: [
          `${institution}のサイトで、今のログイン情報でログインできることを確かめる`,
          "下の「ログイン情報」に入力して保存する",
        ],
        paused:
          "同じログイン情報で試し続けるとロックされることがあるため、更新するまで自動取得を止めています。",
      };
    case "consentRequired":
      return {
        title:
          "ログイン後に確認が必要な画面が表示されたため、取得を中止しました",
        body: `お知らせの確認や規約への同意など、ご本人の操作が必要な画面です。このサービスが代わりに同意することはありません。${institution}のサイトで操作を済ませてから、再取得してください。`,
        steps: [
          `${institution}のサイトにログインする`,
          "表示された画面で、確認や同意を済ませる",
          "トップページが表示されたら、この画面で「再取得する」を押す",
        ],
        paused:
          "同じ画面が出るあいだは何度試しても失敗するので、再取得が成功するまで自動取得を止めています。",
      };
    case "siteChanged":
      return {
        title: "サイトの変更を検出したため、取得できませんでした",
        body: `${institution}のサイトの画面が変わり、読み取れませんでした。このサービス側の対応が必要です。次回の自動取得でも試します。`,
        steps: [],
        paused: null,
      };
    case "institutionUnavailable":
      return {
        title: "金融機関のサイトが応答しないため、取得できませんでした",
        body: `${institution}のサイトがメンテナンス中か、混み合っている可能性があります。時間をおいて再取得するか、次回の自動取得をお待ちください。`,
        steps: [],
        paused: null,
      };
    case "challengeUnanswered":
      return {
        title: "追加認証が入力されなかったため、取得を中止しました",
        body: "入力期限までに答えがないか、スキップされたか、答えが違いました。次回の自動取得で、もう一度入力を求めます。今すぐ取得するには再取得してください。",
        steps: [],
        paused: null,
      };
    case "challengeUnsupported":
      return {
        title: "対応していない追加認証を求められたため、取得できませんでした",
        body: `${institution}のサイトが、パズルを完成させる画像認証など、このサービスでは入力できない追加認証を求めました。次回の自動取得でも試します。`,
        steps: [],
        paused: null,
      };
    case "internalError":
      return {
        title: "このサービス側のエラーか時間切れで、取得できませんでした",
        body: "次回の自動取得で、もう一度試します。今すぐ取得するには再取得してください。",
        steps: [],
        paused: null,
      };
  }
}

/** Whether the User deleted it: it offers nothing but deleting it again, should that fail. */
export const isDeleting = ({
  status,
}: {
  status: Pick<ConnectionStatus, "kind">;
}) => status.kind === "deleting" || status.kind === "deletionFailed";

export const needsAttention = ({ status }: Connection) =>
  status.kind !== "healthy" && status.kind !== "deleting";

// A Challenge expires within minutes; a paused Connection stays so until the User acts. One being
// deleted needs nothing more.
const RANK: Record<ConnectionStatus["kind"], number> = {
  awaitingChallenge: 0,
  paused: 1,
  deletionFailed: 1,
  failing: 2,
  healthy: 3,
  deleting: 4,
};

/** The ones that need the User first; otherwise in the order given. */
export const byAttention = (connections: readonly Connection[]) =>
  connections.toSorted((a, b) => RANK[a.status.kind] - RANK[b.status.kind]);

/** How long ago `at` was, in the largest whole unit: 55分前, 1時間前, 3日前. */
export function ago(at: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "たった今";
  if (minutes < 60) return `${minutes}分前`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}時間前` : `${Math.floor(hours / 24)}日前`;
}

/** How long until `at`, in the largest whole unit: 23時間後. A time already past is まもなく. */
export function until(at: Date, now: Date): string {
  const minutes = Math.floor((at.getTime() - now.getTime()) / 60_000);
  if (minutes < 1) return "まもなく";
  if (minutes < 60) return `${minutes}分後`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}時間後` : `${Math.floor(hours / 24)}日後`;
}

/** A sync of it runs: as the list says, or as this page asked for. */
export const isRunning = (c: Connection, requested: boolean) =>
  requested || c.syncing || c.status.kind === "awaitingChallenge";

/**
 * What 次回 says, and the time it counts to: 停止中 while paused, a dash while a sync runs or none
 * is scheduled.
 */
export function nextSync(
  c: Connection,
  running: boolean,
  now: Date,
): { label: string; at: Date | null } {
  if (c.status.kind === "paused") return { label: "停止中", at: null };
  if (running || !c.nextSyncAt) return { label: "—", at: null };
  return { label: until(c.nextSyncAt, now), at: c.nextSyncAt };
}

/**
 * The button that syncs a Connection now, or null where only the User can fix what failed (the
 * Credentials), a sync already waits for them (a Challenge), or they deleted it.
 */
export function syncAction(
  status: ConnectionStatus,
): "今すぐ取得" | "再取得" | null {
  switch (status.kind) {
    case "healthy":
      return "今すぐ取得";
    case "awaitingChallenge":
    case "deleting":
    case "deletionFailed":
      return null;
    case "failing":
    case "paused":
      return status.reason === "credentialsRejected" ? null : "再取得";
  }
}

const NAMES_SHOWN = 2;

/** The first Accounts' names, and how many more: 普通預金、定期預金 ほか1. Null for none. */
export function accountNames(accounts: readonly Account[]): string | null {
  if (accounts.length === 0) return null;
  const names = accounts
    .slice(0, NAMES_SHOWN)
    .map((a) => a.name)
    .join("、");
  const more = accounts.length - NAMES_SHOWN;
  return more > 0 ? `${names} ほか${more}` : names;
}

/** How many Accounts, counting cards in 枚: 2口座, 1枚. Null for none. */
export function accountCount(accounts: readonly Account[]): string | null {
  if (accounts.length === 0) return null;
  const unit = accounts.every((a) => a.kind === "card") ? "枚" : "口座";
  return `${accounts.length}${unit}`;
}

/** Why a sync did not start, for the Connection named `name`. */
export function syncRefusal(name: string, error: SyncNowError): string {
  switch (error) {
    case "syncing":
      return `${name}は取得中です。終わると一覧に反映します。`;
    case "credentialsRejected":
      return `${name}はパスワード更新まで取得できません。`;
    case "connectionNotFound":
      return `${name}が見つかりませんでした。一覧を読み込み直しました。`;
    case "deleting":
      return `${name}は削除中です。`;
    case "failed":
      return `${name}の取得を始められませんでした。時間をおいて、もう一度お試しください。`;
  }
}

/** A sync this page started, until the list shows it. */
export type Requested = {
  /** When syncNow answered. */
  readonly at: number;
  /** The Connection as syncNow answered, before the sync took it. */
  readonly before: Connection;
  /**
   * The number of the last read begun before syncNow answered; Infinity until it answers. Those
   * reads may predate the sync, so only one showing it running counts.
   */
  readonly answeredAfterRead: number;
};

/**
 * The longest the page waits for the list to show a sync it started. A sync takes the Connection
 * seconds after syncNow answers, once the sync's Lambda starts.
 */
export const REQUEST_SHOWN_WITHIN_MS = 60_000;

/**
 * Whether the list from read number `read` shows the sync `requested` started: running, or, in a
 * read begun after syncNow answered, ended with a change. Gone, or past the wait, counts as shown.
 */
export function shown(
  requested: Requested,
  listed: Connection | undefined,
  read: number,
  now: number,
): boolean {
  if (!listed || listed.syncing) return true;
  if (read <= requested.answeredAfterRead) return false;
  const { before } = requested;
  return (
    listed.lastSucceededAt?.getTime() !== before.lastSucceededAt?.getTime() ||
    JSON.stringify(listed.status) !== JSON.stringify(before.status) ||
    now - requested.at > REQUEST_SHOWN_WITHIN_MS
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 2026/12/09 06:12, in local time. */
export const stamp = (at: Date) =>
  `${at.getFullYear()}/${pad(at.getMonth() + 1)}/${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
