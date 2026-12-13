"use client";

import {
  Box,
  Button,
  Flex,
  Heading,
  Icon,
  Stack,
  Text,
} from "@chakra-ui/react";
import { LinkButton } from "../../../components/ui/link-button";
import { LuChevronRight } from "react-icons/lu";
import NextLink from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { usePorts, useSession } from "../../../session";
import { jstStamp } from "../../../transactions";
import {
  NOTIFICATIONS_NOTE,
  NotificationRows,
} from "../../../ui/NotificationSettings";
import { Sessions } from "../../../ui/Sessions";
import { useNotifications } from "../../../useNotifications";
import { useSessions } from "../../../useSessions";

/** A phone's group of rows under its title. */
function PhoneGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack as="section" gap="2" hideFrom="md">
      <Heading
        as="h2"
        px="1"
        fontSize="13px"
        fontWeight="medium"
        lineHeight="1.4"
        color="fg.muted"
      >
        {title}
      </Heading>
      <Box borderWidth="1px" borderRadius="l3" bg="bg" overflow="hidden">
        {children}
      </Box>
    </Stack>
  );
}

/** A phone's group of rows, each leading to a page. */
function Group({
  title,
  rows,
}: {
  title: string;
  rows: { href: string; label: string; detail?: string }[];
}) {
  return (
    <PhoneGroup title={title}>
      {rows.map(({ href, label, detail }) => (
        <Flex
          key={href}
          asChild
          align="center"
          gap="3"
          // The design's rows are content-box: 52px, padding and the top border.
          minH="69px"
          px="4"
          py="2"
          borderTopWidth="1px"
          borderColor="border.muted"
          color="fg"
        >
          <NextLink href={href}>
            <Stack flex="1" gap="0.5">
              <Text fontSize="15px">{label}</Text>
              {detail && (
                <Text fontSize="xs" color="fg.muted">
                  {detail}
                </Text>
              )}
            </Stack>
            <Chevron />
          </NextLink>
        </Flex>
      ))}
    </PhoneGroup>
  );
}

const Chevron = () => (
  <Icon boxSize="18px" color="gray.400">
    <LuChevronRight />
  </Icon>
);

/** A PC's card of settings, one per row. */
function Card({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  /** What to keep in mind, under the title. */
  note?: string;
  children: ReactNode;
}) {
  return (
    <Flex
      as="section"
      aria-labelledby={id}
      hideBelow="md"
      direction="column"
      borderWidth="1px"
      borderRadius="l3"
      bg="bg"
    >
      <Stack px="5" py="4" gap="0.5">
        <Heading as="h2" id={id} fontSize="md" lineHeight="1.4">
          {title}
        </Heading>
        {note && (
          <Text fontSize="13px" color="fg.muted">
            {note}
          </Text>
        )}
      </Stack>
      {children}
    </Flex>
  );
}

const outline = {
  variant: "outline",
  borderColor: "border.emphasized",
  bg: "bg",
  fontSize: "13px",
} as const;

/** A row of a PC's card: what it is, its value, and a link to change it. */
function Item({
  label,
  value,
  href,
  action,
}: {
  label: string;
  value: string;
  href: string;
  action: string;
}) {
  return (
    <Flex
      align="center"
      gap="4"
      // The design's rows are content-box: 56px, padding and the top border.
      minH="81px"
      px="5"
      py="3"
      borderTopWidth="1px"
      borderColor="border.muted"
    >
      <Stack flex="1" gap="0.5">
        <Text fontSize="13px" color="fg.muted">
          {label}
        </Text>
        <Text fontSize="sm">{value}</Text>
      </Stack>
      <LinkButton
        href={href}
        aria-label={action}
        {...outline}
        size="sm"
        h="38px"
        px="3"
      >
        変更
      </LinkButton>
    </Flex>
  );
}

/**
 * 最終変更 2026/10/02, a dash when MoneyBackward has not seen a change, or a notice when it could
 * not be loaded.
 */
function usePasswordChanged() {
  const { auth } = usePorts();
  const [changedAt, setChangedAt] =
    useState<Awaited<ReturnType<typeof auth.passwordChangedAt>>>();
  useEffect(() => {
    auth.passwordChangedAt().then(setChangedAt);
  }, [auth]);
  if (!changedAt) return undefined;
  if (!changedAt.ok) return "最終変更日を読み込めませんでした";
  return `最終変更 ${changedAt.value ? jstStamp(changedAt.value).slice(0, 10) : "—"}`;
}

export default function AccountSettingsPage() {
  const { auth, notifications: notificationsPort } = usePorts();
  const { session, setSession } = useSession();
  const passwordChanged = usePasswordChanged();
  const sessions = useSessions();
  const notifications = useNotifications();
  const notificationRows = (phone: boolean) => (
    <NotificationRows
      phone={phone}
      deviceName={
        sessions.sessions?.find((s) => s.current)?.device ?? undefined
      }
      email={session?.email}
      notifications={notifications}
    />
  );

  async function signOut() {
    // While the token still lets the server forget this device; signing out goes on regardless.
    await notificationsPort.setThisDevice(false);
    await notificationsPort.dropThisDevice();
    await auth.signOut();
    setSession(null);
  }

  return (
    <Stack gap={{ base: "5", md: "6" }} p={{ base: "4", md: "0" }}>
      <Card id="account" title="アカウント">
        <Item
          label="メールアドレス"
          value={session?.email ?? ""}
          href="/settings/email/"
          action="メールアドレスを変更"
        />
        <Item
          label="パスワード"
          value={passwordChanged ?? ""}
          href="/settings/password/"
          action="パスワードを変更"
        />
      </Card>
      <Group
        title="アカウント"
        rows={[
          {
            href: "/settings/email/",
            label: "メールアドレス",
            detail: session?.email,
          },
          {
            href: "/settings/password/",
            label: "パスワードを変更",
            detail: passwordChanged,
          },
        ]}
      />
      <Card id="notifications" title="通知" note={NOTIFICATIONS_NOTE}>
        {notificationRows(false)}
      </Card>
      <PhoneGroup title="通知">{notificationRows(true)}</PhoneGroup>
      <Group
        title="セキュリティ"
        rows={[
          {
            href: "/sessions/",
            label: "ログイン中の端末",
            detail: sessions.sessions
              ? `${sessions.sessions.length}台`
              : undefined,
          },
        ]}
      />
      <Box hideBelow="md">
        <Sessions {...sessions} />
      </Box>
      <Box>
        <Button
          {...outline}
          w={{ base: "full", md: "auto" }}
          h={{ base: "12", md: "9" }}
          px="3"
          fontSize={{ base: "15px", md: "13px" }}
          color="fg.error"
          onClick={signOut}
        >
          ログアウト
        </Button>
      </Box>
    </Stack>
  );
}
