"use client";

import {
  Box,
  Button,
  Flex,
  Heading,
  Icon,
  IconButton,
  Link,
  LinkBox,
  LinkOverlay,
  List,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { LinkButton } from "../../../components/ui/link-button";
import { Alert } from "../../../components/ui/alert";
import NextLink from "next/link";
import { LuChevronRight, LuPlus, LuRotateCw } from "react-icons/lu";
import { useState } from "react";
import {
  accountCount,
  accountNames,
  ago,
  byAttention,
  CHALLENGES,
  describeStatus,
  minutesLeft,
  needsAttention,
  nextSync,
  openChallenge,
  stamp,
  syncAction,
} from "../../../connections";
import type { Challenge, Connection, Institution } from "../../../ports";
import { challengeHref, connectionHref, NEW_CONNECTION } from "../../../routes";
import { ChallengeBanner } from "../../../ui/ChallengeBanner";
import { InstitutionMark } from "../../../ui/InstitutionMark";
import { StatusBadge } from "../../../ui/StatusBadge";
import { useConnectionList } from "../../../useConnectionList";
import { useNow } from "../../../useNow";

const FILTERS = [
  { label: "すべて", test: () => true, empty: "" },
  {
    label: "対応が必要",
    test: needsAttention,
    empty: "対応が必要な接続はありません。",
  },
  {
    label: "正常",
    test: (c: Connection) => c.status.kind === "healthy",
    empty: "正常な接続はありません。",
  },
] as const;

const SCHEDULE = "取得は1日1回、接続ごとに時刻をずらして実行します。";

/** One Connection as the PC's table and the phone's list show it. */
type Row = {
  connection: Connection;
  /** Its Institution; undefined once the deploy no longer offers it. */
  offered: Institution | undefined;
  /** The Institution's name, when the Connection is not named after it. */
  institution: string | null;
  /** Its Accounts: their names on a PC, how many on a phone. */
  accounts: { names: string | null; count: string | null };
  status: ReturnType<typeof describeStatus>;
  synced: string | null;
  next: ReturnType<typeof nextSync>;
  running: boolean;
  action: ReturnType<typeof syncAction>;
  /** The Challenge it waits on, while it can be answered, and the whole minutes left. */
  challenge: { challenge: Challenge; minutes: number } | null;
};

type SyncNow = (connection: Connection) => void;

/** Where the row's link to its Connection's page leads: the Credentials, when they were rejected. */
const settingsLabel = ({ status }: Connection) =>
  status.kind === "paused" && status.reason === "credentialsRejected"
    ? "認証情報を更新"
    : "設定";

function ConnectionTable({ rows, syncNow }: { rows: Row[]; syncNow: SyncNow }) {
  return (
    <Table.ScrollArea
      hideBelow="md"
      borderWidth="1px"
      rounded="l3"
      whiteSpace="normal"
    >
      <Table.Root variant="panel" size="md" minW="760px">
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeader w="36%">接続</Table.ColumnHeader>
            <Table.ColumnHeader w="24%">状態</Table.ColumnHeader>
            <Table.ColumnHeader w="26%" whiteSpace="nowrap">
              取得
            </Table.ColumnHeader>
            <Table.ColumnHeader w="14%" textAlign="right" whiteSpace="nowrap">
              操作
            </Table.ColumnHeader>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.map((row) => {
            const { connection, status, synced, next, running, action } = row;
            const sub = [row.institution, row.accounts.names]
              .filter(Boolean)
              .join(" · ");
            return (
              <LinkBox asChild key={connection.id}>
                <Table.Row>
                  <Table.Cell as="th" scope="row" fontWeight="normal">
                    <Flex align="center" gap="3">
                      <InstitutionMark
                        institution={row.offered}
                        boxSize="28px"
                        borderRadius="7px"
                      />
                      <Flex direction="column" gap="2px">
                        <LinkOverlay asChild>
                          <Link asChild fontWeight="semibold" color="fg">
                            <NextLink href={connectionHref(connection.id)}>
                              {connection.name}
                            </NextLink>
                          </Link>
                        </LinkOverlay>
                        {sub && (
                          <Text as="span" fontSize="12px" color="fg.muted">
                            {sub}
                          </Text>
                        )}
                      </Flex>
                    </Flex>
                  </Table.Cell>
                  <Table.Cell>
                    {row.challenge || status.reason ? (
                      <Flex direction="column" align="flex-start" gap="1">
                        <StatusBadge {...status} />
                        <Text as="span" fontSize="12px" color="fg.muted">
                          {row.challenge
                            ? `残り${row.challenge.minutes}分`
                            : status.reason}
                        </Text>
                      </Flex>
                    ) : (
                      <StatusBadge {...status} />
                    )}
                  </Table.Cell>
                  <Table.Cell whiteSpace="nowrap">
                    <Flex
                      direction="column"
                      gap="2px"
                      fontVariantNumeric="tabular-nums"
                    >
                      {connection.lastSucceededAt ? (
                        <Text
                          asChild
                          title={stamp(connection.lastSucceededAt)}
                          position="relative"
                          zIndex="1"
                          color="gray.700"
                        >
                          <time
                            dateTime={connection.lastSucceededAt.toISOString()}
                          >
                            最終 {synced}
                          </time>
                        </Text>
                      ) : (
                        <Text as="span" color="gray.700">
                          最終 —
                        </Text>
                      )}
                      {next.at ? (
                        <Text
                          asChild
                          title={stamp(next.at)}
                          position="relative"
                          zIndex="1"
                          fontSize="12px"
                          color="fg.muted"
                        >
                          <time dateTime={next.at.toISOString()}>
                            次回 {next.label}
                          </time>
                        </Text>
                      ) : (
                        <Text as="span" fontSize="12px" color="fg.muted">
                          次回 {next.label}
                        </Text>
                      )}
                    </Flex>
                  </Table.Cell>
                  <Table.Cell textAlign="right" whiteSpace="nowrap">
                    <Flex justify="flex-end" gap="2">
                      {row.challenge && (
                        <LinkButton
                          href={challengeHref(connection.id)}
                          variant="outline"
                          h="9"
                          minW="0"
                          px="3"
                          borderColor="border.emphasized"
                          bg="bg"
                          color="fg"
                          fontSize="13px"
                          fontWeight="medium"
                          position="relative"
                          zIndex="1"
                          aria-label={`${connection.name}の${CHALLENGES[row.challenge.challenge.kind].action}`}
                        >
                          {CHALLENGES[row.challenge.challenge.kind].action}
                        </LinkButton>
                      )}
                      {action && (
                        <Button
                          variant="outline"
                          h="9"
                          minW="0"
                          px="3"
                          borderColor="border.emphasized"
                          bg="bg"
                          fontSize="13px"
                          fontWeight="medium"
                          position="relative"
                          zIndex="1"
                          loading={running}
                          loadingText="取得中"
                          aria-label={`${connection.name}を${running ? "取得中" : action}`}
                          onClick={() => syncNow(connection)}
                        >
                          {action}
                        </Button>
                      )}
                      <LinkButton
                        href={connectionHref(connection.id)}
                        variant="outline"
                        h="9"
                        minW="0"
                        px="3"
                        borderColor="border.emphasized"
                        bg="bg"
                        color="fg"
                        fontSize="13px"
                        fontWeight="medium"
                        aria-label={`${connection.name}の${settingsLabel(connection)}`}
                      >
                        {settingsLabel(connection)}
                      </LinkButton>
                    </Flex>
                  </Table.Cell>
                </Table.Row>
              </LinkBox>
            );
          })}
        </Table.Body>
      </Table.Root>
    </Table.ScrollArea>
  );
}

function ConnectionList({ rows, syncNow }: { rows: Row[]; syncNow: SyncNow }) {
  return (
    <List.Root
      variant="plain"
      align="center"
      hideFrom="md"
      borderWidth="1px"
      borderRadius="l3"
      bg="bg"
      overflow="hidden"
    >
      {rows.map(
        ({
          connection,
          offered,
          institution,
          accounts,
          status,
          synced,
          running,
          action,
        }) => {
          // A paused Connection's reason says all; its last sync is long past.
          const details =
            connection.status.kind === "paused"
              ? [status.reason]
              : status.reason
                ? [status.reason, synced]
                : [institution, accounts.count, synced];
          return (
            <LinkBox asChild key={connection.id}>
              <List.Item
                gap="3"
                px="3.5"
                py="3"
                borderBottomWidth="1px"
                borderColor="border.muted"
                _last={{ borderBottomWidth: "0" }}
              >
                <InstitutionMark
                  institution={offered}
                  boxSize="32px"
                  borderRadius="l2"
                />
                <Flex flex="1" minW="0" direction="column" gap="3px">
                  <LinkOverlay asChild>
                    <Link
                      asChild
                      fontSize="15px"
                      fontWeight="semibold"
                      color="fg"
                    >
                      <NextLink
                        href={connectionHref(connection.id)}
                        aria-label={`${connection.name}の設定`}
                      >
                        {connection.name}
                      </NextLink>
                    </Link>
                  </LinkOverlay>
                  <Text as="span" fontSize="12px" color="fg.muted">
                    {details.filter(Boolean).join(" · ")}
                  </Text>
                </Flex>
                <StatusBadge {...status} />
                {action && (
                  <IconButton
                    variant="ghost"
                    size="lg"
                    ml="-1.5"
                    mr="-3"
                    color="fg.subtle"
                    position="relative"
                    zIndex="1"
                    loading={running}
                    aria-label={`${connection.name}を${running ? "取得中" : action}`}
                    onClick={() => syncNow(connection)}
                  >
                    <Icon boxSize="18px">
                      <LuRotateCw />
                    </Icon>
                  </IconButton>
                )}
                <Icon
                  boxSize="18px"
                  ml="7px"
                  mr="1px"
                  color="fg.subtle"
                  aria-hidden
                >
                  <LuChevronRight />
                </Icon>
              </List.Item>
            </LinkBox>
          );
        },
      )}
    </List.Root>
  );
}

function Message({ children }: { children: string }) {
  return (
    <Box
      px="5"
      py="8"
      borderWidth="1px"
      borderRadius="l3"
      bg="bg"
      fontSize="sm"
      color="fg.muted"
      textAlign="center"
    >
      {children}
    </Box>
  );
}

export default function ConnectionsPage() {
  const { data, running, syncNow, refusal } = useConnectionList();
  // Each second while a Challenge waits, for its time left; relative times need only minutes.
  const now = useNow(
    data &&
      data !== "failed" &&
      data.connections.some((c) => c.status.kind === "awaitingChallenge")
      ? 1_000
      : 60_000,
  );
  const [filter, setFilter] = useState(0);

  let body = null;
  if (data === "failed") {
    body = (
      <Alert
        status="error"
        role="alert"
        title="読み込めませんでした。時間をおいて、このページを再読み込みしてください。"
      />
    );
  } else if (data?.connections.length === 0) {
    body = (
      <Stack
        gap="1.5"
        px="5"
        py="8"
        borderWidth="1px"
        borderRadius="l3"
        bg="bg"
        textAlign="center"
      >
        <Text fontSize="15px" fontWeight="semibold">
          まだ接続がありません
        </Text>
        <Text fontSize="sm" color="fg.muted" lineHeight="1.6">
          金融機関のログイン情報を登録すると、口座の残高と明細を1日1回取得します。「接続を追加」から始めてください。
        </Text>
      </Stack>
    );
  } else if (data) {
    const institutions = new Map(data.institutions.map((i) => [i.id, i]));
    const sorted = byAttention(data.connections);
    const shown = FILTERS[filter] ?? FILTERS[0];
    const toRow = (connection: Connection): Row => {
      const offered = institutions.get(connection.institution);
      const accounts = data.accounts.filter(
        (a) => a.connectionId === connection.id,
      );
      const isRunning = running(connection);
      const challenge = openChallenge(connection, now);
      return {
        connection,
        offered,
        institution:
          offered && offered.name !== connection.name ? offered.name : null,
        accounts: {
          names: accountNames(accounts),
          count: accountCount(accounts),
        },
        status: describeStatus(connection.status, isRunning),
        synced: connection.lastSucceededAt
          ? ago(connection.lastSucceededAt, now)
          : null,
        next: nextSync(connection, isRunning, now),
        running: isRunning,
        action: syncAction(connection.status),
        challenge: challenge && {
          challenge,
          minutes: minutesLeft(challenge, now),
        },
      };
    };
    const rows = sorted.filter(shown.test).map(toRow);
    // The banners stay whichever filter is on.
    const banners = sorted.map(toRow).filter((row) => row.challenge);
    body = (
      <>
        {banners.map(
          ({ connection, institution, challenge }) =>
            challenge && (
              <ChallengeBanner
                key={connection.id}
                connection={connection}
                institution={institution}
                {...challenge}
              />
            ),
        )}
        {refusal && <Alert status="warning" role="alert" title={refusal} />}
        <Flex
          role="group"
          aria-label="絞り込み"
          wrap={{ md: "wrap" }}
          gap="2"
          overflow={{ base: "hidden", md: "visible" }}
        >
          {FILTERS.map(({ label, test }, i) => {
            const current = i === filter;
            return (
              <Button
                key={label}
                flex="none"
                h="9"
                px={{ base: "3", md: "3.5" }}
                variant={current ? "solid" : "outline"}
                borderColor={current ? "gray.900" : "border.emphasized"}
                bg={current ? undefined : "bg"}
                fontSize="13px"
                fontWeight={
                  current ? { base: "normal", md: "medium" } : "normal"
                }
                aria-pressed={current}
                onClick={() => setFilter(i)}
              >
                {`${label} ${sorted.filter(test).length}`}
              </Button>
            );
          })}
        </Flex>
        {rows.length === 0 ? (
          <Message>{shown.empty}</Message>
        ) : (
          <>
            <ConnectionTable rows={rows} syncNow={syncNow} />
            <ConnectionList rows={rows} syncNow={syncNow} />
          </>
        )}
        <Text hideFrom="md" fontSize="12px" lineHeight="24px" color="fg.muted">
          {SCHEDULE}
        </Text>
      </>
    );
  }

  return (
    <Flex direction="column" gap={{ md: "5" }}>
      <Flex
        wrap="wrap"
        align={{ base: "center", md: "flex-end" }}
        justify="space-between"
        gap="4"
        px={{ base: "4", md: "0" }}
        pt={{ base: "4", md: "0" }}
        pb={{ base: "3", md: "0" }}
        bg={{ base: "bg", md: "transparent" }}
        borderBottomWidth={{ base: "1px", md: "0" }}
      >
        <Stack gap="1.5">
          <Heading
            as="h1"
            fontSize={{ base: "20px", md: "24px" }}
            lineHeight="1.4"
          >
            接続
          </Heading>
          <Text hideBelow="md" fontSize="sm" lineHeight="24px" color="fg.muted">
            対応が必要な接続を上に並べています。{SCHEDULE}
          </Text>
        </Stack>
        <LinkButton
          href={NEW_CONNECTION}
          aria-label="接続を追加"
          h={{ base: "11", md: "10" }}
          w={{ base: "11", md: "auto" }}
          minW="0"
          px={{ base: "0", md: "4" }}
          borderRadius={{ base: "l3", md: "l2" }}
          fontSize="sm"
          fontWeight="semibold"
        >
          <Icon hideFrom="md" boxSize="20px">
            <LuPlus />
          </Icon>
          <Box as="span" hideBelow="md">
            接続を追加
          </Box>
        </LinkButton>
      </Flex>
      {body && (
        <Flex
          direction="column"
          gap={{ base: "14px", md: "5" }}
          p={{ base: "4", md: "0" }}
        >
          {body}
        </Flex>
      )}
    </Flex>
  );
}
