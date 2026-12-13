import { CHALLENGE_ANSWER_WINDOW_MS } from "@moneybackward/domain";
import type { Challenge } from "../../ports";
import { ulid } from "ulid";
import type { StoredConnection } from "./state";

/**
 * The Challenges dev's demo Institution raises (infrastructure's demo scraper), the same here:
 * each kind, and an approval by notification beside the one by QR code.
 */
export type DemoChallenge = Challenge["kind"] | "pushApproval";

/** What each asks, and the text it accepts; an approval accepts the User's approval alone. */
const DEMO: Record<
  DemoChallenge,
  { kind: Challenge["kind"]; hint: string; accepts?: string }
> = {
  oneTimePassword: {
    kind: "oneTimePassword",
    hint: "末尾 •••• 21 の携帯電話番号に送信されています。",
    accepts: "123456",
  },
  question: {
    kind: "question",
    hint: "カード裏面に印字されているセキュリティコード（3桁）を入力してください。",
    accepts: "742",
  },
  captcha: {
    kind: "captcha",
    hint: "大文字と小文字を区別します。",
    accepts: "Mk7pQ",
  },
  approval: {
    kind: "approval",
    hint: "デモ銀行アプリの「QRコード読み取り」で読み取り、ログインを承認してください。",
  },
  pushApproval: {
    kind: "approval",
    hint: "デモ銀行アプリに届いた通知を開き、ログインを承認してください。",
  },
};

const CAPTCHA_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64" viewBox="0 0 200 64">
<rect width="200" height="64" fill="#f1efe8"/>
<path d="M0 40 C50 10 120 60 200 22" stroke="#9a9488" stroke-width="2" fill="none"/>
<g font-family="monospace" font-size="38" fill="#2b2a27">
${[..."Mk7pQ"].map((c, i) => `<text x="${20 + i * 34}" y="46" transform="rotate(${[-12, 8, -5, 14, -9][i]} ${32 + i * 34} 34)">${c}</text>`).join("\n")}
</g>
</svg>`;

const CAPTCHA_IMAGE_URL = `data:image/svg+xml,${encodeURIComponent(CAPTCHA_SVG)}`;

/**
 * The look of the demo's `generation`th QR code, as a sync renews an expired one: no real code,
 * as nothing scans it, but a different pattern and number each time.
 */
export function demoQrCodeUrl(generation: number): string {
  let seed = generation * 7919 + 17;
  const cells: string[] = [];
  for (let y = 0; y < 21; y++) {
    for (let x = 0; x < 21; x++) {
      seed = (seed * 48271) % 2147483647;
      // A QR code's three finder patterns, in white-separated corners.
      const corner = [
        [0, 0],
        [14, 0],
        [0, 14],
      ].find(
        ([cx = 0, cy = 0]) =>
          Math.abs(x - cx - 3) <= 4 && Math.abs(y - cy - 3) <= 4,
      );
      const ring = corner
        ? Math.max(
            Math.abs(x - (corner[0] ?? 0) - 3),
            Math.abs(y - (corner[1] ?? 0) - 3),
          )
        : -1;
      if (corner ? ring !== 2 && ring !== 4 : seed / 2147483647 < 0.5) {
        cells.push(`<rect x="${x + 2}" y="${y + 2}" width="1" height="1"/>`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="250" height="275" viewBox="0 0 25 27.5">
<rect width="25" height="27.5" fill="#fff"/>
<g fill="#111">${cells.join("")}</g>
<text x="12.5" y="26.5" font-family="sans-serif" font-size="2" text-anchor="middle" fill="#555">デモ #${generation}</text>
</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const imageUrlOf = (demo: DemoChallenge) =>
  demo === "captcha"
    ? CAPTCHA_IMAGE_URL
    : demo === "approval"
      ? demoQrCodeUrl(1)
      : null;

/**
 * The Challenge dev's demo raises for a login ID: "otp…", "question…", "captcha…", "approval…"
 * (by QR code) and "push…" (by notification) ask; others do not.
 */
export function demoChallenge(loginId: string): DemoChallenge | undefined {
  if (loginId.startsWith("otp")) return "oneTimePassword";
  if (loginId.startsWith("question")) return "question";
  if (loginId.startsWith("captcha")) return "captcha";
  if (loginId.startsWith("approval")) return "approval";
  if (loginId.startsWith("push")) return "pushApproval";
  return undefined;
}

/** Whether the demo takes the text as the answer to a Challenge of `kind`. */
export const accepts = (kind: Challenge["kind"], answer: string) =>
  Object.values(DEMO).some((d) => d.kind === kind && d.accepts === answer);

/** As dev's sync does, it looks for an answer once more this long after the Challenge expired. */
const LATE_ANSWER_GRACE_MS = 5_000;

/** A sync waiting on a new Challenge from `at`, which fails once its Answer Window ends. */
export function raise(
  demo: DemoChallenge,
  at: number,
  window = CHALLENGE_ANSWER_WINDOW_MS,
): Pick<StoredConnection, "status" | "sync"> {
  const end = at + window;
  return {
    status: {
      kind: "awaitingChallenge",
      challenge: {
        id: ulid(),
        kind: DEMO[demo].kind,
        hint: DEMO[demo].hint,
        expiresAt: new Date(end).toISOString(),
        imageUrl: imageUrlOf(demo),
        answered: false,
      },
    },
    sync: {
      step: "fail",
      at: new Date(end + LATE_ANSWER_GRACE_MS).toISOString(),
    },
  };
}
