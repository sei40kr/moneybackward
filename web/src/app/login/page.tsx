"use client";

import { Button, Link, Stack } from "@chakra-ui/react";
import { Alert } from "../../components/ui/alert";
import NextLink from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import type { SetNewPasswordError, SignedIn, SignInError } from "../../ports";
import { afterSignIn } from "../../routes";
import { usePorts, useSession } from "../../session";
import { AuthCard, Note } from "../../ui/AuthCard";
import { NewPasswordForm } from "../../ui/NewPasswordForm";
import { TextField } from "../../ui/TextField";

const MESSAGES: Record<SignInError, string> = {
  // Never says which of the two was wrong.
  "invalid-credentials": "メールアドレスまたはパスワードが正しくありません。",
  failed: "ログインできませんでした。時間をおいて、もう一度お試しください。",
};

/** "expired" takes the User back to ログイン instead. */
type NewPasswordError = Exclude<SetNewPasswordError, "expired">;

const NEW_PASSWORD_MESSAGES: Record<NewPasswordError, string> = {
  "invalid-password":
    "このパスワードは設定できません。別のパスワードをお試しください。",
  failed: "設定できませんでした。時間をおいて、もう一度お試しください。",
};

const PASSWORD_SET =
  "パスワードを設定しました。新しいパスワードでログインしてください。";

const EXPIRED =
  "時間が経ったため、パスワードを設定できませんでした。もう一度ログインしてください。";

function Login() {
  const { auth, notifications, demoUser } = usePorts();
  const { session, setSession } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  // Set by a screen that set the password but could not sign in with it.
  const passwordSet = params.get("password") === "set";
  // Set by a screen that needs a session, to come back to once signed in.
  const next = afterSignIn(params.get("next"));
  const {
    register,
    handleSubmit,
    getValues,
    resetField,
    formState: { isSubmitting },
  } = useForm({ defaultValues: { email: "", password: "" } });
  const [error, setError] = useState<SignInError | null>(null);
  const [notice, setNotice] = useState(passwordSet ? PASSWORD_SET : null);
  const [newPasswordRequired, setNewPasswordRequired] = useState(false);
  const [newPasswordError, setNewPasswordError] =
    useState<NewPasswordError | null>(null);

  useEffect(() => {
    if (session) router.replace(next);
  }, [session, router, next]);

  function backToSignIn(message: string | null) {
    setNewPasswordRequired(false);
    setNewPasswordError(null);
    resetField("password");
    setError(null);
    setNotice(message);
  }

  // A subscription the browser holds may be another User's, who did not sign out here.
  async function enter(signedIn: SignedIn) {
    await notifications.dropThisDevice();
    setSession(signedIn);
  }

  async function signIn(email: string, password: string) {
    setError(null);
    setNotice(null);
    const result = await auth.signIn(email, password);
    if (!result.ok) setError(result.error);
    else if (result.value === "new-password-required") {
      setNewPasswordRequired(true);
    } else await enter(result.value);
  }

  async function setNewPassword(newPassword: string) {
    setNewPasswordError(null);
    const result = await auth.setNewPassword(newPassword);
    if (result.ok) await enter(result.value);
    else if (result.error === "expired") backToSignIn(EXPIRED);
    else setNewPasswordError(result.error);
  }

  if (newPasswordRequired) {
    return (
      <AuthCard
        title="新しいパスワードを設定"
        description={`${getValues("email")} のパスワードを設定します。`}
      >
        <NewPasswordForm
          email={getValues("email")}
          error={newPasswordError && NEW_PASSWORD_MESSAGES[newPasswordError]}
          onSubmit={setNewPassword}
        >
          <Note>
            はじめてのログインです。管理者から届いた仮のパスワードに代わるパスワードを設定してください。
          </Note>
        </NewPasswordForm>
        <Link
          as="button"
          type="button"
          fontSize="sm"
          alignSelf="center"
          onClick={() => backToSignIn(null)}
        >
          ログインに戻る
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="ログイン"
      footer="アカウントの作成は、このサーバーの管理者に依頼してください。"
    >
      <Stack
        as="form"
        gap="4"
        onSubmit={handleSubmit((values) =>
          signIn(values.email, values.password),
        )}
      >
        <TextField
          label="メールアドレス"
          type="email"
          autoComplete="username"
          required
          {...register("email")}
        />
        <TextField
          label="パスワード"
          aside={
            <Link asChild fontSize="13px">
              <NextLink href="/password/reset/">
                パスワードを忘れた場合
              </NextLink>
            </Link>
          }
          type="password"
          autoComplete="current-password"
          required
          {...register("password")}
        />
        {error ? (
          <Alert status="error" role="alert" title={MESSAGES[error]} />
        ) : (
          notice && <Alert status="info" role="status" title={notice} />
        )}
        <Button
          type="submit"
          size={{ base: "xl", md: "md" }}
          loading={isSubmitting}
        >
          ログイン
        </Button>
        {/* Checked against the build flag too, so a production build drops the button's copy. */}
        {process.env.NEXT_PUBLIC_PORTS === "memory" && demoUser && (
          <Button
            type="button"
            variant="outline"
            size={{ base: "xl", md: "md" }}
            borderColor="border.emphasized"
            disabled={isSubmitting}
            // Through the form, so it is busy while this signs in too.
            onClick={handleSubmit(() =>
              signIn(demoUser.email, demoUser.password),
            )}
          >
            デモユーザーでログイン
          </Button>
        )}
      </Stack>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}
