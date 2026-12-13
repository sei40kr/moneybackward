import type {
  AccountKind,
  CalendarDate,
  Credentials,
  DateRange,
  RememberedDevice,
  Result,
  StatementLine,
  SyncFailure,
  TransactionLine,
  Yen,
} from "@moneybackward/domain";
import type { ChallengeImage } from "./challenges";

/** One Account as a sync reads it. */
export type ScrapedAccount = {
  /**
   * The Institution's own identifier for the Account, the same at every sync and unique among the
   * Accounts one scrape reads.
   */
  key: string;
  kind: AccountKind;
  name: string;
  /** Undefined where the Scraper does not read one. */
  balance?: Yen;
  /** The usage dates whose lines were all read. */
  period: DateRange;
  /** Oldest first. */
  lines: readonly TransactionLine[];
  /** A card's Statements, when the Institution shows them. */
  statements?: {
    /** The debit days whose Statements were all read. */
    period: DateRange;
    /** One for each billing month at most. */
    lines: readonly StatementLine[];
  };
};

/** What the Institution showed for a Challenge, `hint` beside it. */
export type ChallengeQuestion = { hint: string | undefined } & (
  | { kind: "oneTimePassword" }
  /** A question only the User can answer from what they hold or know, `hint` its own words. */
  | { kind: "question"; hint: string }
  | { kind: "captcha"; image: ChallengeImage }
  | {
      kind: "approval";
      /**
       * Reads the QR code the Institution shows now, for one that shows a code: absent for one that
       * notifies its app instead. Where the code expires, it first gets a fresh one, as the
       * Institution offers. The sync calls it every few seconds until the User answers or the
       * Answer Window ends, never after, and shows the User each new code under the same Challenge.
       * Once the Challenge is shown it may throw, as when the page does not answer in time: the
       * User keeps seeing the last code, and the sync calls it again at its next look. After a few
       * throws in a row the sync stops waiting, as when the Answer Window ends, and `answer`
       * resolves to undefined unless the User approved already. A throw from its first call,
       * before the Challenge is shown, ends the sync as internalError. Its error is never logged.
       * It resolves to "expired" once the code expired and the Scraper does not get a new one: the
       * sync stops waiting at once, as when the Answer Window ends.
       */
      readQrCode?: () => Promise<ChallengeImage | "expired">;
    }
);

/** What `answer` resolves to for a question: true for an approval the User approved, else their text. */
export type AnswerTo<Q extends ChallengeQuestion> = Q extends {
  kind: "approval";
}
  ? true
  : string;

/** Asks the User a Challenge, and waits for their answer. */
export type Answer = <Q extends ChallengeQuestion>(
  question: Q,
) => Promise<AnswerTo<Q> | undefined>;

/**
 * The Connection's Remembered Device, as the Scraper finds it and keeps it for the next sync. The
 * Credentials it was kept with are the ones the Scraper is given: new Credentials drop it.
 */
export type DeviceMemory = {
  /** What the Scraper kept at the last sign-in, or undefined when none is kept or it is unreadable. */
  remembered: RememberedDevice | undefined;
  /**
   * Keeps `device` in place of the one remembered. Call it once signed in, before reading, so a
   * sync that fails while reading still keeps it; a later call replaces it. Resolves once kept or
   * given up, never rejects: a device not kept only costs the next sync its recognition.
   */
  remember(device: RememberedDevice): Promise<void>;
};

/** Signs in to one Institution. One exists for each. */
export interface Scraper {
  /**
   * Signs in with the Credentials, from the browser state `device` remembers if any, and reads
   * every Account. On a Challenge it calls `answer`, which resolves to the User's answer
   * (AnswerTo), or to undefined when the User skips it or the answer window ends. An answer the
   * Institution refuses ends the sync as challengeUnanswered. It reads usage dates from
   * `readFrom`, or from as far back as the Institution keeps when that is later or `readFrom` is
   * undefined, and says in each `period` how far it read.
   */
  scrape(
    credentials: Credentials,
    answer: Answer,
    device: DeviceMemory,
    readFrom: CalendarDate | undefined,
  ): Promise<Result<ScrapedAccount[], SyncFailure>>;
}
