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

export type InstitutionProfile = {
  /** UI name, and the name of a Connection the User leaves unnamed. */
  name: string;
  credentialFields: readonly CredentialField[];
};

export const INSTITUTION_PROFILES: Readonly<
  Record<Institution, InstitutionProfile>
> = {
  // Signs in nowhere; offered only where the deploy enables it, never in prod.
  demo: {
    name: "デモ銀行",
    credentialFields: [
      { name: "loginId", label: "ログインID", secret: false },
      { name: "password", label: "ログインパスワード", secret: true },
    ],
  },
};

/** The value of each of an Institution's Credential Fields, by field name. */
export type Credentials = Brand<
  Readonly<Record<string, string>>,
  "Credentials"
>;

/** The longest value a Credential Field takes, in characters. */
export const CREDENTIAL_MAX_LENGTH = 256;

export type CredentialsError =
  "missingCredential" | "unknownCredential" | "credentialTooLong";

/** Checks submitted values against the Institution's Credential Fields. Values are kept as typed. */
export function credentials(
  institution: Institution,
  submitted: Readonly<Record<string, string>>,
): Result<Credentials, CredentialsError> {
  const fields = INSTITUTION_PROFILES[institution].credentialFields;
  const names = new Set(fields.map((field) => field.name));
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
    : ok(submitted as Credentials);
}
