"use client";

import { Button, Flex, Heading, Link, Stack, Text } from "@chakra-ui/react";
import NextLink from "next/link";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "../../../../components/ui/alert";
import { LinkButton } from "../../../../components/ui/link-button";
import type { ChangeEmailError, ConfirmEmailError } from "../../../../ports";
import { usePorts, useSession } from "../../../../session";
import { Note } from "../../../../ui/AuthCard";
import { BackHeader } from "../../../../ui/BackHeader";
import { TextField } from "../../../../ui/TextField";

const MESSAGES: Record<ChangeEmailError | ConfirmEmailError, string> = {
  unavailable:
    "このメールアドレスには変更できません。別のメールアドレスをお試しください。",
  "invalid-code":
    "確認コードが正しくないか、有効期限が切れています。もう一度お試しください。",
  failed: "変更できませんでした。時間をおいて、もう一度お試しください。",
};

const submitProps = {
  type: "submit",
  size: { base: "xl", md: "md" },
  h: { md: "42px" },
  w: { base: "full", md: "auto" },
  px: "5",
} as const;

function Actions({ children }: { children: ReactNode }) {
  return (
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
      {children}
    </Flex>
  );
}

/** Asks for the new address, and has a code sent to it. */
function NewAddress({
  current,
  onSent,
}: {
  current: string;
  onSent: (email: string) => void;
}) {
  const { auth } = usePorts();
  const {
    register,
    handleSubmit,
    formState: { isValid, isSubmitting },
  } = useForm({ mode: "onChange", defaultValues: { email: "" } });
  const [error, setError] = useState<ChangeEmailError | null>(null);

  async function submit({ email }: { email: string }) {
    const result = await auth.changeEmail(email.trim());
    if (result.ok) onSent(email.trim());
    else setError(result.error);
  }

  return (
    <Stack as="form" gap="4" onSubmit={handleSubmit(submit)}>
      <Stack gap="0.5">
        <Text fontSize="13px" color="fg.muted">
          現在のメールアドレス
        </Text>
        <Text fontSize="sm">{current}</Text>
      </Stack>
      <TextField
        label="新しいメールアドレス"
        type="email"
        autoComplete="email"
        required
        {...register("email", {
          validate: (email) =>
            /^[^\s@]+@[^\s@]+$/.test(email.trim()) &&
            email.trim().toLowerCase() !== current.toLowerCase(),
        })}
      />
      <Note>
        新しいメールアドレスに確認コードを送ります。コードを入力するまでは、いまのメールアドレスでログインします。
      </Note>
      {error && <Alert status="error" role="alert" title={MESSAGES[error]} />}
      <Actions>
        <Button {...submitProps} loading={isSubmitting} disabled={!isValid}>
          確認コードを送る
        </Button>
      </Actions>
    </Stack>
  );
}

/** Takes the code sent to the new address, which makes it the User's. */
function Code({
  email,
  onChanged,
  onBack,
}: {
  email: string;
  onChanged: () => void;
  onBack: () => void;
}) {
  const { auth } = usePorts();
  const { setSession } = useSession();
  const {
    register,
    handleSubmit,
    formState: { isValid, isSubmitting },
  } = useForm({ mode: "onChange", defaultValues: { code: "" } });
  const [error, setError] = useState<ConfirmEmailError | null>(null);

  async function submit({ code }: { code: string }) {
    const result = await auth.confirmEmail(code.trim());
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSession({ email });
    onChanged();
  }

  return (
    <Stack as="form" gap="4" onSubmit={handleSubmit(submit)}>
      <Text fontSize="sm" lineHeight="1.7">
        {email}{" "}
        に確認コードを送りました。メールに記載のコードを入力してください。
      </Text>
      <TextField
        label="確認コード"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        {...register("code", { validate: (code) => code.trim() !== "" })}
      />
      <Button
        variant="plain"
        alignSelf="flex-start"
        h="auto"
        p="0"
        fontSize="13px"
        fontWeight="normal"
        textDecoration="underline"
        onClick={onBack}
      >
        メールアドレスを入力しなおす
      </Button>
      {error && <Alert status="error" role="alert" title={MESSAGES[error]} />}
      <Actions>
        <Button {...submitProps} loading={isSubmitting} disabled={!isValid}>
          メールアドレスを変更
        </Button>
      </Actions>
    </Stack>
  );
}

export default function ChangeEmailPage() {
  const { session } = useSession();
  const [step, setStep] = useState<
    { kind: "address" } | { kind: "code"; email: string } | { kind: "done" }
  >({ kind: "address" });

  return (
    <Flex direction="column" flex="1" bg={{ base: "bg", md: "transparent" }}>
      <BackHeader
        href="/settings/"
        label="設定に戻る"
        title="メールアドレスを変更"
      />
      <Stack
        as="section"
        aria-labelledby="change-email"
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
          <Heading as="h2" id="change-email" fontSize="lg" lineHeight="1.4">
            メールアドレスを変更
          </Heading>
        </Stack>
        {step.kind === "address" && (
          <NewAddress
            current={session?.email ?? ""}
            onSent={(email) => setStep({ kind: "code", email })}
          />
        )}
        {step.kind === "code" && (
          <Code
            email={step.email}
            onChanged={() => setStep({ kind: "done" })}
            onBack={() => setStep({ kind: "address" })}
          />
        )}
        {step.kind === "done" && (
          <Stack gap="4">
            <Alert
              status="success"
              role="status"
              title={`メールアドレスを ${session?.email ?? ""} に変更しました。次回から、このメールアドレスでログインします。`}
            />
            <Flex justify="flex-end">
              <LinkButton
                href="/settings/"
                variant="outline"
                borderColor="border.emphasized"
                bg="bg"
                h={{ base: "12", md: "42px" }}
                w={{ base: "full", md: "auto" }}
                fontSize={{ base: "15px", md: "13px" }}
              >
                設定に戻る
              </LinkButton>
            </Flex>
          </Stack>
        )}
      </Stack>
    </Flex>
  );
}
