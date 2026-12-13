import type { Brand } from "./brand";
import { err, ok, type Result } from "./result";

/**
 * Every Institution MoneyBackward can sign in to. One is added together with its Scraper, so none
 * exists without one.
 */
export const INSTITUTIONS = ["demo"] as const;
export type Institution = (typeof INSTITUTIONS)[number];

/** One item an Institution's sign-in asks for. Every one is required. */
export type CredentialField = {
  /** The key its value is stored under in the Credentials. */
  name: string;
  /** UI label. */
  label: string;
  /** Masked as it is typed, like a password. */
  secret: boolean;
};

/**
 * One way an Institution's sign-in identifies the User, such as a branch and account number or a
 * contract number, and the Credential Fields it asks for. Two ways may share a field, such as the
 * password.
 */
export type SignInMethod = {
  /** Stored with the Credentials, so the sync signs in the same way. */
  id: string;
  /** UI label. */
  label: string;
  /** In the order to ask. */
  credentialFields: readonly CredentialField[];
};

/**
 * A color such as `#0F766E`. The type checks only the `#`; the domain's tests check the six hex
 * digits.
 */
export type HexColor = `#${string}`;

export type InstitutionProfile = {
  /** UI name, and the name of a Connection the User leaves unnamed. */
  name: string;
  /** Shown where a logo would be: the screens have no logo. */
  brandColor: HexColor;
  /** In the order to offer; the first is the one most Users have. */
  signInMethods: readonly [SignInMethod, ...SignInMethod[]];
};

const field = (name: string, label: string, secret = false) => ({
  name,
  label,
  secret,
});

export const INSTITUTION_PROFILES: Readonly<
  Record<Institution, InstitutionProfile>
> = {
  // Signs in nowhere; offered only where the deploy enables it, never in prod.
  demo: {
    name: "デモ銀行",
    brandColor: "#0F766E",
    signInMethods: [
      {
        id: "loginId",
        label: "ログインID",
        credentialFields: [
          field("loginId", "ログインID"),
          field("password", "ログインパスワード", true),
        ],
      },
    ],
  },
};

/** The Sign-in Method the User chose, and the value of each of its Credential Fields by name. */
export type Credentials = Brand<
  Readonly<{
    signInMethod: string;
    values: Readonly<Record<string, string>>;
  }>,
  "Credentials"
>;

/** The longest value a Credential Field takes, in characters. */
export const CREDENTIAL_MAX_LENGTH = 256;

export type CredentialsError =
  | "unknownSignInMethod"
  | "missingCredential"
  | "unknownCredential"
  | "credentialTooLong";

/**
 * Checks submitted values against the Credential Fields of the Sign-in Method chosen, and no
 * other's. Values are kept as typed.
 */
export function credentials(
  institution: Institution,
  signInMethod: string,
  submitted: Readonly<Record<string, string>>,
): Result<Credentials, CredentialsError> {
  const method = INSTITUTION_PROFILES[institution].signInMethods.find(
    ({ id }) => id === signInMethod,
  );
  if (!method) return err("unknownSignInMethod");
  const names = new Set(method.credentialFields.map((field) => field.name));
  if (Object.keys(submitted).some((name) => !names.has(name))) {
    return err("unknownCredential");
  }
  if ([...names].some((name) => !submitted[name]?.trim())) {
    return err("missingCredential");
  }
  return Object.values(submitted).some(
    (value) => [...value].length > CREDENTIAL_MAX_LENGTH,
  )
    ? err("credentialTooLong")
    : ok({ signInMethod, values: submitted } as Credentials);
}

/**
 * What an Institution's site left in the sync's browser once signed in, its cookies and storage,
 * so the next sync's browser is one the Institution has seen before. Opaque outside the
 * Institution's Scraper, and as secret as the Credentials.
 */
export type RememberedDevice = Brand<string, "RememberedDevice">;
