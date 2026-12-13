"use client";

import { Link } from "@chakra-ui/react";
import NextLink from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import type { ResetPasswordError } from "../../../ports";
import { CONNECTIONS } from "../../../routes";
import { usePorts, useSession } from "../../../session";
import { AuthCard, Note } from "../../../ui/AuthCard";
import { NewPasswordForm } from "../../../ui/NewPasswordForm";

const MESSAGES: Record<ResetPasswordError, string> = {
  "invalid-code":
    "リンクの有効期限が切れているか、すでに使われています。もう一度リセットをお申し込みください。",
  "invalid-password":
    "このパスワードは設定できません。別のパスワードをお試しください。",
  failed: "設定できませんでした。時間をおいて、もう一度お試しください。",
};

function ResetForm() {
  const { auth } = usePorts();
  const { setSession } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  // Read once, so the code can leave the address bar and the history.
  const [{ email, code }] = useState(() => ({
    email: params.get("email") ?? "",
    code: params.get("code") ?? "",
  }));
  const [error, setError] = useState<ResetPasswordError | null>(null);

  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  async function submit(newPassword: string) {
    const result = await auth.resetPassword({ email, code, newPassword });
    if (!result.ok) setError(result.error);
    else if (result.value === "sign-in-again") {
      // A full load, so the app reads this device's session afresh.
      window.location.replace("/login/?password=set");
    } else {
      setSession(result.value);
      router.replace(CONNECTIONS);
    }
  }

  if (!email || !code) {
    return (
      <AuthCard
        title="新しいパスワードを設定"
        description="リンクが正しくありません。メールに記載のリンクをそのまま開いてください。"
      >
        <Link asChild fontSize="sm">
          <NextLink href="/password/reset/">パスワードをリセット</NextLink>
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="新しいパスワードを設定"
      description={`${email} のパスワードを設定します。`}
    >
      <NewPasswordForm
        email={email}
        error={error && MESSAGES[error]}
        onSubmit={submit}
      >
        <Note>設定すると、ほかの端末からはすべてログアウトします。</Note>
      </NewPasswordForm>
    </AuthCard>
  );
}

export default function NewPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
