/** The only rule the user pool enforces on its own. */
export const MIN_LENGTH = 12;

export type PasswordCheck = { label: string; met: boolean };

/** Nothing counts as met until something is typed. */
export function newPasswordChecks(
  password: string,
  email: string,
): PasswordCheck[] {
  return [
    { label: "12文字以上", met: password.length >= MIN_LENGTH },
    {
      label: "メールアドレスと同じではない",
      met: password !== "" && password.toLowerCase() !== email.toLowerCase(),
    },
  ];
}

export function changePasswordChecks(
  password: string,
  current: string,
): PasswordCheck[] {
  return [
    { label: "12文字以上", met: password.length >= MIN_LENGTH },
    {
      label: "現在のパスワードと異なる",
      met: password !== "" && password !== current,
    },
  ];
}

/** The confirmation of a new password does not match it. */
export const MISMATCH = "新しいパスワードが一致しません。";

export const allMet = (checks: PasswordCheck[]) => checks.every((c) => c.met);
