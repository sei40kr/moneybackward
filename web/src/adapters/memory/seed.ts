import { INSTITUTION_PROFILES } from "@moneybackward/domain";
import type {
  AccountKind,
  Challenge,
  ConnectionStatus,
  Institution,
  TransactionStatus,
} from "../../ports";

/** Times are counted back from when the page first loads, so the seed is always recent. */
export type SeedTransaction = {
  /** A ULID, as user-api makes them. */
  readonly id: string;
  readonly status: TransactionStatus["kind"];
  readonly amount: number;
  readonly usedDaysAgo: number;
  /** A posted one's posting day, once the Institution shows it. */
  readonly postedDaysAgo?: number;
  /** Its descriptions, newest first, each with when a sync recorded it. */
  readonly revisions: readonly [SeedRevision, ...SeedRevision[]];
  /** The card Account whose last month's Statement a bank debit pays. */
  readonly paysCard?: string;
};

export type SeedRevision = {
  readonly description: string;
  readonly recordedMinutesAgo: number;
};

export type SeedAccount = {
  /** A ULID, as a sync mints it the first time it finds the Account. */
  readonly id: string;
  readonly kind: AccountKind;
  readonly name: string;
  /** In the order they were created. */
  readonly transactions?: readonly SeedTransaction[];
};

export type SeedConnection = {
  /** A ULID, as user-api mints it. */
  readonly id: string;
  readonly name: string;
  /** One awaiting a Challenge waits on a new one of that kind, raised as the page first loads. */
  readonly status:
    | Exclude<ConnectionStatus, { kind: "awaitingChallenge" }>
    | {
        readonly kind: "awaitingChallenge";
        readonly challenge: Challenge["kind"];
      };
  /** How long before the page first loads a sync last succeeded; none before the first one. */
  readonly syncedMinutesAgo?: number;
  readonly accounts?: readonly SeedAccount[];
};

const DAY_MINUTES = 24 * 60;

export type SeedUser = {
  readonly email: string;
  readonly password: string;
  /** Still on the temporary password an administrator's invite email gave them. */
  readonly temporary?: boolean;
  /** At the demo Institution. */
  readonly connections?: readonly SeedConnection[];
  /** Signed in on other devices besides the one that signs in. */
  readonly otherSessions?: readonly {
    readonly device: string;
    readonly country?: string;
    readonly lastUsedMinutesAgo: number;
  }[];
  /** None when it is not known. */
  readonly passwordChangedDaysAgo?: number;
};

/** The in-memory starting state, shared by the dev server and the e2e tests. */
export type Seed = {
  readonly users: readonly SeedUser[];
  readonly institutions: readonly Institution[];
};

export const demoInstitution: Institution = {
  id: "demo",
  ...INSTITUTION_PROFILES.demo,
};

export const demoUser: SeedUser = {
  email: "demo@example.com",
  password: "demo-password-123",
  otherSessions: [
    {
      device: "Safari · iPhone(PWA)",
      country: "JP",
      lastUsedMinutesAgo: 9 * 60,
    },
    { device: "Firefox · Windows", lastUsedMinutesAgo: 3 * 24 * 60 },
  ],
  passwordChangedDaysAgo: 70,
  // One in each state the list shows, the ones that need the User first.
  connections: [
    {
      id: "01M6A6FT00DD585QCZE60BQVAD",
      name: "デモ銀行",
      status: { kind: "healthy" },
      syncedMinutesAgo: 60,
      // A Transaction in each status, one of them revised, and one paying デモカード.
      accounts: [
        {
          id: "01M6CRWH005SYQ239ZZK26MEC3",
          kind: "bank",
          name: "普通預金",
          transactions: [
            {
              id: "01M8QEDC00W2KS0VGJ3SB66W3S",
              status: "posted",
              amount: 285_000,
              usedDaysAgo: 9,
              postedDaysAgo: 9,
              revisions: [
                {
                  description: "給与 デモ商事",
                  recordedMinutesAgo: 8 * DAY_MINUTES,
                },
              ],
            },
            {
              id: "01M8QHV7M08RD0F96MHS0Q0VRC",
              status: "posted",
              amount: -6_212,
              usedDaysAgo: 6,
              postedDaysAgo: 4,
              revisions: [
                {
                  description: "ENEOS 渋谷SS",
                  recordedMinutesAgo: 5 * DAY_MINUTES,
                },
              ],
            },
            {
              id: "01M8QN9380MGQYGPHNY30FQSXN",
              status: "cancelled",
              amount: -7_990,
              usedDaysAgo: 5,
              revisions: [
                {
                  description: "ユニクロ 渋谷店",
                  recordedMinutesAgo: 4 * DAY_MINUTES,
                },
              ],
            },
            {
              id: "01M8QRPYW0SDDKR7Z5X8C9G03B",
              status: "posted",
              amount: -3_480,
              usedDaysAgo: 4,
              postedDaysAgo: 0,
              revisions: [
                { description: "AMAZON.CO.JP", recordedMinutesAgo: 25 },
                {
                  description: "ｱﾏｿﾞﾝ",
                  recordedMinutesAgo: 3 * DAY_MINUTES + 26,
                },
              ],
            },
            {
              id: "01M8QTSA00VNQ1RFCH3Q6H6C8K",
              status: "posted",
              amount: -1_590,
              usedDaysAgo: 4,
              postedDaysAgo: 4,
              revisions: [
                { description: "ﾃﾞﾓｶｰﾄﾞ", recordedMinutesAgo: 3 * DAY_MINUTES },
              ],
              paysCard: "01M6Q2FD004QC1SJ1DRY6Z1WWX",
            },
            {
              id: "01M8QW4TG0M5AG7KPW7VE15GYN",
              status: "pending",
              amount: -715,
              usedDaysAgo: 3,
              revisions: [
                {
                  description: "スターバックス コーヒー",
                  recordedMinutesAgo: 2 * DAY_MINUTES,
                },
              ],
            },
            {
              id: "01M8QZJP40708VZK085M0J4EP7",
              status: "pending",
              amount: -648,
              usedDaysAgo: 1,
              revisions: [
                {
                  description: "セブン-イレブン 渋谷宇田川町店",
                  recordedMinutesAgo: 60,
                },
              ],
            },
          ],
        },
        // More than 接続 names, so it shows ほか1.
        { id: "01M6FB9800Q5E70W8ATFJT3W2B", kind: "bank", name: "定期預金" },
        { id: "01M6HXNZ00Q28WZJYAF8VHVD3A", kind: "bank", name: "外貨預金" },
      ],
    },
    {
      id: "01M6MG2P002DBN964ZG9ZPHS7J",
      name: "生活費用",
      status: { kind: "awaitingChallenge", challenge: "oneTimePassword" },
      syncedMinutesAgo: 25 * 60,
      // Nothing this month; one use last month.
      accounts: [
        {
          id: "01M6Q2FD004QC1SJ1DRY6Z1WWX",
          kind: "card",
          name: "デモカード",
          transactions: [
            {
              id: "01M8R30HR0NW3HW8PX3S3D6JDC",
              status: "posted",
              amount: -1_590,
              usedDaysAgo: 20,
              revisions: [
                {
                  description: "NETFLIX.COM",
                  recordedMinutesAgo: 19 * DAY_MINUTES,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: "01M6SMW400R8Y1VEPM6G2GSHPV",
      name: "事業用",
      status: { kind: "paused", reason: "credentialsRejected" },
      syncedMinutesAgo: 3 * 24 * 60,
    },
    {
      id: "01M6W78V00YV767GN8T84B60Z4",
      name: "貯蓄用",
      status: { kind: "failing", reason: "siteChanged" },
      syncedMinutesAgo: 2 * 24 * 60,
    },
    {
      id: "01M6YSNJ00TNY17ZXF27WWAS4B",
      name: "旅行用",
      status: { kind: "healthy" },
    },
    // The User deleted it, and its deletion failed.
    {
      id: "01M712BE00K8M8J1JS7Z5W3Q9D",
      name: "旧口座",
      status: { kind: "deletionFailed" },
      syncedMinutesAgo: 30 * 24 * 60,
    },
  ],
};

export const invitedUser: SeedUser = {
  email: "invited@example.com",
  password: "temporary-password-1",
  temporary: true,
};

export const seed: Seed = {
  users: [demoUser, invitedUser],
  institutions: [demoInstitution],
};
