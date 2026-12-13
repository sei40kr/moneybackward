"use client";

import { Button, Flex, Icon, Link, Stack, Text } from "@chakra-ui/react";
import { Alert } from "../../../components/ui/alert";
import { LuInfo } from "react-icons/lu";
import NextLink from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { usePorts } from "../../../session";
import { AuthCard } from "../../../ui/AuthCard";
import { TextField } from "../../../ui/TextField";

const InfoIcon = () => (
  <Icon boxSize="16px" mt="3px" color="blue.700">
    <LuInfo />
  </Icon>
);

export default function PasswordResetPage() {
  const { auth } = usePorts();
  const { register, handleSubmit, formState } = useForm({
    defaultValues: { email: "" },
  });
  const [state, setState] = useState<"editing" | "sent" | "failed">("editing");

  async function submit({ email }: { email: string }) {
    const result = await auth.requestPasswordReset(email);
    setState(result.ok ? "sent" : "failed");
  }

  return (
    <AuthCard
      title="パスワードをリセット"
      description="登録したメールアドレスを入力してください。再設定用のリンクを送ります。"
    >
      <Stack as="form" gap="4" onSubmit={handleSubmit(submit)}>
        <TextField
          label="メールアドレス"
          type="email"
          autoComplete="username"
          required
          {...register("email")}
        />
        {/* The same message for any address, so it does not tell which are registered. */}
        {state === "sent" && (
          <Alert
            status="success"
            role="status"
            title="受け付けました。メールをご確認ください。"
          />
        )}
        {state === "failed" && (
          <Alert
            status="error"
            role="alert"
            title="送信できませんでした。時間をおいて、もう一度お試しください。"
          />
        )}
        <Button
          type="submit"
          size={{ base: "xl", md: "md" }}
          loading={formState.isSubmitting}
        >
          リセット用のリンクを送る
        </Button>
      </Stack>
      <Flex
        gap="2.5"
        px="3.5"
        py="3"
        borderWidth="1px"
        borderColor="blue.200"
        borderRadius="l2"
        bg="bg.info"
        fontSize="13px"
        lineHeight="1.6"
        color="blue.800"
      >
        <InfoIcon />
        <Text>
          登録済みのアドレスであれば、1時間有効なリンクが届きます。未登録かどうかはお知らせしません。
        </Text>
      </Flex>
      <Link asChild fontSize="sm" alignSelf="center">
        <NextLink href="/login/">ログインに戻る</NextLink>
      </Link>
    </AuthCard>
  );
}
