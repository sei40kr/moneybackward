"use client";

import { Button, Flex, Heading, Link, Stack } from "@chakra-ui/react";
import { LinkButton } from "../../../../components/ui/link-button";
import { Alert } from "../../../../components/ui/alert";
import NextLink from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { allMet, changePasswordChecks } from "../../../../passwords";
import type { ChangePasswordError } from "../../../../ports";
import { usePorts, useSession } from "../../../../session";
import { Note } from "../../../../ui/AuthCard";
import { BackHeader } from "../../../../ui/BackHeader";
import { PasswordChecklist } from "../../../../ui/PasswordChecklist";
import { TextField } from "../../../../ui/TextField";

const MESSAGES: Record<ChangePasswordError, string> = {
  "wrong-password": "現在のパスワードが正しくありません。",
  "invalid-password":
    "このパスワードは設定できません。別のパスワードをお試しください。",
  "other-devices-still-signed-in":
    "パスワードは変更しましたが、ほかの端末をログアウトできませんでした。ログアウトさせるには、いま設定したパスワードを現在のパスワードに入力し、さらに別の新しいパスワードに変更してください。",
  failed: "変更できませんでした。時間をおいて、もう一度お試しください。",
};

export default function ChangePasswordPage() {
  const { auth } = usePorts();
  const { setSession } = useSession();
  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { isValid, isSubmitting },
  } = useForm({
    mode: "onChange",
    defaultValues: { current: "", password: "", confirmation: "" },
  });
  const [error, setError] = useState<ChangePasswordError | null>(null);
  const [done, setDone] = useState(false);

  // Watched only to tick the checklist off as the User types.
  const checks = changePasswordChecks(watch("password"), watch("current"));

  async function submit(values: { current: string; password: string }) {
    setDone(false);
    const result = await auth.changePassword({
      currentPassword: values.current,
      newPassword: values.password,
    });
    if (!result.ok) {
      setError(result.error);
    } else if (result.value === "sign-in-again") {
      // A full load, so the app reads this device's session afresh.
      window.location.replace("/login/?password=set");
    } else {
      setSession(result.value);
      setError(null);
      setDone(true);
      reset();
    }
  }

  return (
    <Flex direction="column" flex="1" bg={{ base: "bg", md: "transparent" }}>
      <BackHeader
        href="/settings/"
        label="設定に戻る"
        title="パスワードを変更"
      />
      <Stack
        as="section"
        aria-labelledby="change-password"
        gap="5"
        maxW={{ md: "530px" }}
        p={{ base: "5", md: "6" }}
        borderWidth={{ md: "1px" }}
        borderRadius="l3"
        bg="bg"
      >
        <Stack gap="1" hideBelow="md">
          <Link asChild fontSize="13px" alignSelf="flex-start">
            <NextLink href="/settings/">← アカウント</NextLink>
          </Link>
          <Heading as="h2" id="change-password" fontSize="lg" lineHeight="1.4">
            パスワードを変更
          </Heading>
        </Stack>
        <Stack as="form" gap="4" onSubmit={handleSubmit(submit)}>
          <TextField
            label="現在のパスワード"
            type="password"
            autoComplete="current-password"
            required
            {...register("current", { required: true, deps: "password" })}
          />
          <TextField
            label="新しいパスワード"
            type="password"
            autoComplete="new-password"
            required
            {...register("password", {
              validate: (password, { current }) =>
                allMet(changePasswordChecks(password, current)),
              deps: "confirmation",
            })}
          />
          <PasswordChecklist checks={checks} />
          <TextField
            label="新しいパスワード(確認)"
            type="password"
            autoComplete="new-password"
            required
            {...register("confirmation", {
              required: true,
              validate: (confirmation, { password }) =>
                confirmation === password,
            })}
          />
          <Note>
            変更すると、この端末以外からはログアウトします。登録済みの金融機関のログイン情報には影響しません。
          </Note>
          {error && (
            <Alert status="error" role="alert" title={MESSAGES[error]} />
          )}
          {done && (
            <Alert
              status="success"
              role="status"
              title="パスワードを変更しました。"
            />
          )}
          <Flex gap="2.5" justify="flex-end">
            <LinkButton
              href="/settings/"
              hideBelow="md"
              variant="outline"
              borderColor="border.emphasized"
              bg="bg"
              h="42px"
              fontSize="13px"
            >
              キャンセル
            </LinkButton>
            <Button
              type="submit"
              size={{ base: "xl", md: "md" }}
              h={{ md: "42px" }}
              w={{ base: "full", md: "auto" }}
              px="5"
              loading={isSubmitting}
              disabled={!isValid}
            >
              パスワードを変更
            </Button>
          </Flex>
        </Stack>
      </Stack>
    </Flex>
  );
}
