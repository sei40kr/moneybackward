"use client";

import {
  Badge,
  Box,
  createListCollection,
  DataList,
  Flex,
  Heading,
  Icon,
  IconButton,
  List,
  Portal,
  Select,
  Stack,
  Table,
  Text,
  Timeline,
} from "@chakra-ui/react";
import { Alert } from "../../../../../../../components/ui/alert";
import {
  LuArrowRightLeft,
  LuChevronLeft,
  LuChevronRight,
  LuCreditCard,
} from "react-icons/lu";
import NextLink from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { type Held, useHeld } from "../../../../../../../held";
import type {
  Account,
  Connection,
  Institution,
  Offset,
  Transaction,
} from "../../../../../../../ports";
import {
  CONNECTIONS,
  parseTransactionsRoute,
  transactionHref,
  transactionsHref,
} from "../../../../../../../routes";
import { usePorts } from "../../../../../../../session";
import {
  currentMonth,
  history,
  jstStamp,
  monthLabel,
  monthPeriod,
  parseMonth,
  STATUS,
  shiftMonth,
  shortDay,
  shortId,
  shortStamp,
  statementLabel,
  yen,
} from "../../../../../../../transactions";
import { BackHeader } from "../../../../../../../ui/BackHeader";
import { InstitutionMark } from "../../../../../../../ui/InstitutionMark";

/** The Account's Transactions used in the month; null while they load. */
function useTransactions(
  accountId: string | undefined,
  month: string,
): Transaction[] | "failed" | null {
  const { accounts } = usePorts();
  const key = `${accountId}/${month}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    value: Transaction[] | "failed";
  } | null>(null);

  useEffect(() => {
    if (!accountId) return;
    // A later pick of Account or month wins over an answer still on its way.
    let current = true;
    accounts.transactions(accountId, monthPeriod(month)).then((result) => {
      if (current) {
        setLoaded({ key, value: result.ok ? result.value : "failed" });
      }
    });
    return () => {
      current = false;
    };
  }, [accounts, accountId, month, key]);

  return loaded?.key === key ? loaded.value : null;
}

/** The Account and month shown. */
type Place = { account: Account; month: string };

function StatusBadge({
  transaction,
  small,
  withVersion,
}: {
  transaction: Transaction;
  small?: boolean;
  withVersion?: boolean;
}) {
  const { label, palette } = STATUS[transaction.status.kind];
  const { length } = transaction.revisions;
  return (
    <Badge
      colorPalette={palette}
      alignSelf="flex-start"
      px={small ? "7px" : "2"}
      py={small ? "1px" : "0.5"}
      color="colorPalette.700"
      fontSize={small ? "11px" : "xs"}
      lineHeight={small ? "1.5" : undefined}
      fontWeight="semibold"
    >
      {withVersion && length > 1 ? `${label} · 版${length}` : label}
    </Badge>
  );
}

/** 相殺済み: a bank debit matched to the card Statement it pays. */
function OffsetBadge({ small }: { small?: boolean }) {
  return (
    <Badge
      colorPalette="blue"
      alignSelf="flex-start"
      gap="1"
      px={small ? "7px" : "2"}
      py={small ? "1px" : "0.5"}
      color="colorPalette.700"
      fontSize={small ? "11px" : "xs"}
      lineHeight={small ? "1.5" : undefined}
      fontWeight="semibold"
      whiteSpace="nowrap"
    >
      <Icon as={LuArrowRightLeft} boxSize="3" />
      相殺済み
    </Badge>
  );
}

/** The card an Offset pays, as 明細 names it, with its Institution. */
type PaidCard = { name: string; institution: Institution | undefined };

/** The paid card's Brand Color, with a card drawn on it. */
function CardMark({ card, size }: { card: PaidCard; size: string }) {
  return (
    <InstitutionMark
      institution={card.institution}
      boxSize={size}
      borderRadius="l2"
      display="inline-flex"
      alignItems="center"
      justifyContent="center"
      color="bg"
    >
      <Icon as={LuCreditCard} boxSize="1/2" />
    </InstitutionMark>
  );
}

const Time = ({ at, children }: { at: Date; children: ReactNode }) => (
  <Text asChild title={jstStamp(at)}>
    <time dateTime={at.toISOString()}>{children}</time>
  </Text>
);

function Synced({ connection }: { connection: Connection }) {
  const at = connection.lastSucceededAt;
  return <>最終取得 {at ? <Time at={at}>{shortStamp(at)}</Time> : "—"}</>;
}

/** Picks the Account shown. `children` draws the chosen one in the trigger; by default, its name. */
function AccountSelect({
  held,
  current,
  onPick,
  hideLabel = false,
  trigger,
  children,
  ...root
}: {
  held: Held[];
  current: Held;
  onPick: (held: Held) => void;
  /** Where the design shows no label, it is still read out. */
  hideLabel?: boolean;
  trigger?: Select.TriggerProps;
  children?: ReactNode;
} & Omit<Select.RootProps, "collection">) {
  const accounts = useMemo(
    () =>
      createListCollection({
        items: held,
        itemToValue: (h) => h.account.id,
        itemToString: (h) => `${h.connection.name} · ${h.account.name}`,
      }),
    [held],
  );
  return (
    <Select.Root
      collection={accounts}
      value={[current.account.id]}
      onValueChange={({ items: [h] }) => h && onPick(h)}
      {...root}
    >
      <Select.HiddenSelect />
      <Select.Label
        srOnly={hideLabel}
        fontSize="12px"
        lineHeight="1.5"
        fontWeight="normal"
        color="fg.muted"
      >
        口座
      </Select.Label>
      <Select.Control>
        {/* The design shows the whole name, which Chakra cuts at 80%; it stays clear of the indicator. */}
        <Select.Trigger borderColor="border.emphasized" pe="10" {...trigger}>
          <Select.ValueText maxW="none">{children}</Select.ValueText>
        </Select.Trigger>
        <Select.IndicatorGroup>
          <Select.Indicator />
        </Select.IndicatorGroup>
      </Select.Control>
      <Portal>
        <Select.Positioner>
          <Select.Content>
            {accounts.items.map((h) => (
              <Select.Item item={h} key={h.account.id}>
                {accounts.stringifyItem(h)}
                <Select.ItemIndicator />
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Positioner>
      </Portal>
    </Select.Root>
  );
}

/** The month shown, with a step to the one before and, up to this month, the one after. */
function MonthStepper({ place }: { place: Place }) {
  const step = (by: number, label: string, icon: ReactNode) => {
    const month = shiftMonth(place.month, by);
    const glyph = <Icon boxSize="18px">{icon}</Icon>;
    return month > currentMonth(new Date()) ? (
      <IconButton variant="ghost" size="sm" disabled aria-hidden="true">
        {glyph}
      </IconButton>
    ) : (
      <IconButton asChild variant="ghost" size="sm" aria-label={label}>
        <NextLink href={transactionsHref(place.account, month)}>
          {glyph}
        </NextLink>
      </IconButton>
    );
  };
  return (
    <Flex role="group" aria-label="期間" align="center" gap="1">
      {step(-1, "前の月", <LuChevronLeft />)}
      <Text
        as="span"
        minW="6.5em"
        textAlign="center"
        fontSize="14px"
        fontVariantNumeric="tabular-nums"
        aria-live="polite"
      >
        {monthLabel(place.month)}
      </Text>
      {step(1, "次の月", <LuChevronRight />)}
    </Flex>
  );
}

function TransactionTable({
  transactions,
  place,
  selected,
  cardOf,
}: {
  transactions: Transaction[];
  place: Place;
  selected: string | undefined;
  cardOf: (offset: Offset) => PaidCard;
}) {
  const router = useRouter();
  return (
    <Table.ScrollArea
      hideBelow="md"
      minW="0"
      borderWidth="1px"
      rounded="l3"
      whiteSpace="normal"
    >
      <Table.Root variant="panel" size="sm" mutedFirstColumn minW="560px">
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeader w="13%">利用日</Table.ColumnHeader>
            <Table.ColumnHeader w="39%">内容</Table.ColumnHeader>
            <Table.ColumnHeader w="17%" textAlign="right">
              金額
            </Table.ColumnHeader>
            <Table.ColumnHeader w="14%">状態</Table.ColumnHeader>
            <Table.ColumnHeader w="17%">取得元</Table.ColumnHeader>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {transactions.map((t) => {
            const [current] = t.revisions;
            const to = transactionHref(place.account, t.id, place.month);
            const isSelected = t.id === selected;
            const cancelled = t.status.kind === "cancelled";
            const struck = cancelled
              ? ({ color: "gray.500", textDecoration: "line-through" } as const)
              : {};
            const card = t.offset && cardOf(t.offset);
            const link = (
              <NextLink
                href={to}
                aria-current={isSelected || undefined}
                onClick={(e) => e.stopPropagation()}
              >
                {t.offset && card
                  ? `${statementLabel(card.name, t.offset.month)}の引き落とし`
                  : current.description}
              </NextLink>
            );
            return (
              <Table.Row
                key={t.id}
                data-selected={isSelected || undefined}
                cursor="pointer"
                onClick={() => router.push(to)}
                {...(card && { bg: "bg.subtle" })}
              >
                <Table.Cell
                  color={cancelled ? "gray.500" : undefined}
                  fontVariantNumeric="tabular-nums"
                  whiteSpace="nowrap"
                >
                  {shortDay(current.usedOn)}
                </Table.Cell>
                <Table.Cell {...struck}>
                  {card ? (
                    <Flex align="center" gap="3">
                      <CardMark card={card} size="32px" />
                      <Stack gap="2px" minW="0">
                        <Text as="span" fontWeight="semibold">
                          {link}
                        </Text>
                        <Text as="span" fontSize="12px" color="fg.muted">
                          {current.description} · カードの利用と相殺
                        </Text>
                      </Stack>
                    </Flex>
                  ) : (
                    link
                  )}
                </Table.Cell>
                <Table.Cell
                  {...struck}
                  textAlign="right"
                  fontVariantNumeric="tabular-nums"
                  whiteSpace="nowrap"
                >
                  {card ? (
                    <Stack gap="2px" align="flex-end" color="fg.muted">
                      <span>{yen(current.amount)}</span>
                      <Text as="span" fontSize="11px">
                        支出に数えない
                      </Text>
                    </Stack>
                  ) : (
                    yen(current.amount)
                  )}
                </Table.Cell>
                <Table.Cell>
                  {card ? <OffsetBadge /> : <StatusBadge transaction={t} />}
                </Table.Cell>
                <Table.Cell
                  color="fg.muted"
                  fontWeight="normal"
                  whiteSpace="nowrap"
                >
                  {t.revisions.length > 1
                    ? `自動 · 版${t.revisions.length}`
                    : "自動"}
                </Table.Cell>
              </Table.Row>
            );
          })}
        </Table.Body>
      </Table.Root>
    </Table.ScrollArea>
  );
}

function TransactionList({
  transactions,
  place,
  cardOf,
}: {
  transactions: Transaction[];
  place: Place;
  cardOf: (offset: Offset) => PaidCard;
}) {
  return (
    <List.Root hideFrom="md" variant="plain" gap="0">
      {transactions.map((t) => {
        const [current] = t.revisions;
        const cancelled = t.status.kind === "cancelled";
        const struck = cancelled
          ? ({ color: "gray.500", textDecoration: "line-through" } as const)
          : {};
        const card = t.offset && cardOf(t.offset);
        return (
          <List.Item key={t.id} {...(card && { bg: "bg.subtle" })}>
            <Flex
              asChild
              flex="1"
              align="center"
              gap="3"
              // The design's 60px leaves out the padding and border.
              minH="77px"
              px="14px"
              py="2"
              borderBottomWidth="1px"
              borderColor="border.muted"
            >
              <NextLink
                href={transactionHref(place.account, t.id, place.month)}
              >
                <Text
                  as="span"
                  w="10"
                  fontSize="13px"
                  color={cancelled ? "gray.500" : "fg.muted"}
                  fontVariantNumeric="tabular-nums"
                >
                  {shortDay(current.usedOn)}
                </Text>
                {card && <CardMark card={card} size="36px" />}
                <Flex flex="1" minW="0" direction="column" gap="3px">
                  <Text
                    as="span"
                    fontSize="14px"
                    truncate
                    {...(card && { fontWeight: "semibold" })}
                    {...struck}
                  >
                    {t.offset && card
                      ? statementLabel(card.name, t.offset.month)
                      : current.description}
                  </Text>
                  {card ? (
                    <Flex align="center" gap="6px">
                      <OffsetBadge small />
                      <Text as="span" fontSize="12px" color="fg.muted" truncate>
                        カード利用と相殺
                      </Text>
                    </Flex>
                  ) : (
                    <StatusBadge transaction={t} small withVersion />
                  )}
                </Flex>
                <Text
                  as="span"
                  fontSize="15px"
                  fontWeight="semibold"
                  fontVariantNumeric="tabular-nums"
                  {...(card && { color: "fg.muted" })}
                  {...struck}
                >
                  {yen(current.amount)}
                </Text>
              </NextLink>
            </Flex>
          </List.Item>
        );
      })}
    </List.Root>
  );
}

function Row({
  label,
  children,
  only,
}: {
  label: string;
  children: ReactNode;
  /** Shown on a phone or on a PC only. */
  only?: "phone" | "pc";
}) {
  const shown =
    only === "phone"
      ? ({ hideFrom: "md" } as const)
      : only === "pc"
        ? ({ hideBelow: "md" } as const)
        : {};
  return (
    <DataList.Item
      {...shown}
      alignItems="flex-start"
      gap="3"
      fontSize={{ base: "sm", md: "dense" }}
      lineHeight="1.5"
    >
      <DataList.ItemLabel
        w={{ base: "104px", md: "88px" }}
        minW="0"
        flex="none"
      >
        {label}
      </DataList.ItemLabel>
      <DataList.ItemValue>{children}</DataList.ItemValue>
    </DataList.Item>
  );
}

/** The Institutions the deploy offers; empty while they load. */
function useInstitutions(): Institution[] {
  const { connections } = usePorts();
  const [institutions, setInstitutions] = useState<Institution[]>([]);

  useEffect(() => {
    let current = true;
    connections.institutions().then((result) => {
      if (current && result.ok) setInstitutions(result.value);
    });
    return () => {
      current = false;
    };
  }, [connections]);

  return institutions;
}

/**
 * The card an Offset pays: its Connection's name, with the card's own when the Connection holds
 * more than one. カード for one no longer held.
 */
function paidCard(
  held: Held[],
  institutions: Institution[],
  { cardAccountId }: Offset,
): PaidCard {
  const card = held.find(({ account }) => account.id === cardAccountId);
  if (!card) return { name: "カード", institution: undefined };
  const { connection, account } = card;
  const cards = held.filter(
    (h) => h.connection.id === connection.id && h.account.kind === "card",
  );
  return {
    name:
      cards.length > 1 ? `${connection.name} ${account.name}` : connection.name,
    institution: institutions.find((i) => i.id === connection.institution),
  };
}

/** One Transaction: a panel beside the table on a PC, a page of its own on a phone. */
function Detail({
  transaction,
  held,
  offered,
}: {
  transaction: Transaction;
  held: Held;
  /** The Institution of the Account's Connection, while it loads undefined. */
  offered: Institution | undefined;
}) {
  const [current] = transaction.revisions;
  const { account, connection } = held;
  // Its name, when the Connection is not named after it.
  const institution =
    offered && offered.name !== connection.name ? offered.name : null;
  const { status } = transaction;
  const tabular = { fontVariantNumeric: "tabular-nums" } as const;
  return (
    <Flex
      as="aside"
      aria-labelledby="transaction-title"
      direction="column"
      gap={{ base: "5", md: "4" }}
      // The design's 300px leaves out the padding and border.
      flex={{ base: "1", md: "1 1 342px" }}
      p="5"
      bg="bg"
      borderWidth={{ md: "1px" }}
      borderRadius={{ md: "l3" }}
    >
      <Flex direction="column" gap={{ base: "1.5", md: "1" }}>
        <Text as="div" fontSize={{ base: "13px", md: "12px" }} color="fg.muted">
          <Flex hideFrom="md" align="center" gap="2">
            <InstitutionMark
              institution={offered}
              boxSize="18px"
              borderRadius="5px"
            />
            {`${connection.name} · ${account.name}`}
          </Flex>
          <Flex hideBelow="md" align="center" gap="2">
            <InstitutionMark
              institution={offered}
              boxSize="16px"
              borderRadius="4px"
            />
            {`${shortDay(current.usedOn)} · ${connection.name}${institution ? `(${institution})` : ""}`}
          </Flex>
        </Text>
        <Heading
          as="h2"
          id="transaction-title"
          fontSize={{ base: "18px", md: "17px" }}
          lineHeight={{ base: "1.5", md: "1.4" }}
        >
          {current.description}
        </Heading>
        <Text
          fontSize={{ base: "30px", md: "24px" }}
          fontWeight="semibold"
          {...tabular}
        >
          {yen(current.amount)}{" "}
          <Text
            as="span"
            fontSize={{ base: "14px", md: "13px" }}
            fontWeight="medium"
            color="fg.muted"
          >
            JPY
          </Text>
        </Text>
      </Flex>
      <DataList.Root
        orientation="horizontal"
        variant="subtle"
        gap={{ base: "10px", md: "2" }}
        p={{ base: "4", md: "0" }}
        borderRadius="l3"
        bg={{ base: "bg.subtle", md: "transparent" }}
      >
        <Row label="状態" only="phone">
          <StatusBadge transaction={transaction} />
        </Row>
        <Row label="状態" only="pc">
          {STATUS[status.kind].label}
        </Row>
        <Row label="利用日">
          <Box as="span" {...tabular}>
            {current.usedOn}
          </Box>
        </Row>
        {status.kind === "posted" && status.postedOn && (
          <Row label="計上日">
            <Box as="span" {...tabular}>
              {status.postedOn}
            </Box>
          </Row>
        )}
        <Row label="加盟店(原文)">{current.description}</Row>
        <Row label="取得元" only="phone">
          自動取得
        </Row>
        <Row label="取引ID">
          <Box
            as="span"
            fontFamily="ui-monospace, Menlo, monospace"
            fontSize="12px"
            title={transaction.id}
          >
            {shortId(transaction.id)}
          </Box>
        </Row>
        <Row label="更新日時" only="pc">
          <Box as="span" {...tabular}>
            <Time at={current.recordedAt}>
              {shortStamp(current.recordedAt)}
            </Time>
          </Box>
        </Row>
      </DataList.Root>
      <Flex
        as="section"
        aria-labelledby="history-title"
        direction="column"
        gap={{ base: "3", md: "10px" }}
        pt={{ md: "14px" }}
        borderTopWidth={{ md: "1px" }}
        borderColor="border.muted"
      >
        <Heading
          as="h3"
          id="history-title"
          fontSize={{ base: "14px", md: "13px" }}
          lineHeight="1.4"
          color="fg.muted"
        >
          変更履歴
        </Heading>
        <Timeline.Root as="ol" variant="plain" gap={{ base: "14px", md: "3" }}>
          {history(transaction).map((entry, i) => (
            <Timeline.Item as="li" key={entry.version} gap="10px">
              <Timeline.Connector>
                <Timeline.Indicator
                  boxSize="8px"
                  mt={{ base: "7px", md: "6px" }}
                  bg={i === 0 ? "gray.900" : "gray.300"}
                />
              </Timeline.Connector>
              <Timeline.Content
                pb="0"
                gap={{ base: "3px", md: "2px" }}
                fontSize={{ base: "sm", md: "dense" }}
              >
                <Timeline.Title fontWeight="semibold">
                  {`版${entry.version} · ${entry.title}`}
                </Timeline.Title>
                {entry.changes.map((change) => (
                  <Text
                    key={change}
                    lineHeight={{ base: "1.6", md: "1.5" }}
                    color="gray.700"
                  >
                    {change}
                  </Text>
                ))}
                <Timeline.Description {...tabular}>
                  <Time at={entry.recordedAt}>
                    {shortStamp(entry.recordedAt)}
                  </Time>
                </Timeline.Description>
              </Timeline.Content>
            </Timeline.Item>
          ))}
        </Timeline.Root>
      </Flex>
    </Flex>
  );
}

function Message({ title, children }: { title?: string; children: string }) {
  return (
    <Stack
      gap="1.5"
      px="5"
      py="8"
      borderWidth={{ md: "1px" }}
      borderRadius={{ md: "l3" }}
      bg="bg"
      textAlign="center"
    >
      {title && (
        <Text fontSize="15px" fontWeight="semibold">
          {title}
        </Text>
      )}
      <Text fontSize="sm" color="fg.muted" lineHeight="1.6">
        {children}
      </Text>
    </Stack>
  );
}

const FAILED = (
  <Alert
    status="error"
    role="alert"
    title="読み込めませんでした。時間をおいて、このページを再読み込みしてください。"
  />
);

/**
 * 明細: an Account's Transactions over a month, the latest first. With a Transaction in the address,
 * that one as well: beside the table on a PC, in place of the list on a phone.
 */
export function TransactionsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const route = parseTransactionsRoute(usePathname());
  const held = useHeld();
  const list = held === "failed" ? null : held;
  const current = list?.find(
    ({ account }) =>
      account.id === route?.accountId &&
      account.connectionId === route.connectionId,
  );
  const institutions = useInstitutions();
  const offered = institutions.find(
    (i) => i.id === current?.connection.institution,
  );
  const month = parseMonth(params.get("month")) ?? currentMonth(new Date());
  const transactions = useTransactions(current?.account.id, month);
  const place: Place | null = current
    ? { account: current.account, month }
    : null;
  const tx = route?.transactionId ?? null;
  const detail = tx !== null;
  // As the layout's menu: every other page here has a way back instead.
  const isMenuPage = route?.transactionId === null;
  const selected =
    detail && Array.isArray(transactions)
      ? transactions.find((t) => t.id === tx)
      : undefined;
  const pick = ({ account }: Held) =>
    router.push(transactionsHref(account, month));

  let body: ReactNode = null;
  if (held === "failed" || transactions === "failed") {
    body = <Box p={{ base: "4", md: "0" }}>{FAILED}</Box>;
  } else if (list?.length === 0) {
    body = (
      <Message title="まだ口座がありません">
        接続を追加すると、最初の取得で見つかった口座とその明細をここに表示します。
      </Message>
    );
  } else if (list && !current) {
    body = <Message>この口座は見つかりませんでした。</Message>;
  } else if (list && current && place && transactions) {
    const cardOf = (offset: Offset) => paidCard(list, institutions, offset);
    const isBank = place.account.kind === "bank";
    const shown =
      transactions.length === 0 ? (
        <Message>{`${monthLabel(month)}の明細はありません。`}</Message>
      ) : (
        <>
          {isBank && (
            <Text hideBelow="md" mb="5" fontSize="12px" color="fg.muted">
              カード引き落としは、カードの請求額・支払日と一致したものを自動で相殺します。相殺した引き落としは、連携アプリに支出として渡しません。
            </Text>
          )}
          <TransactionTable
            transactions={transactions}
            place={place}
            selected={selected?.id}
            cardOf={cardOf}
          />
          <TransactionList
            transactions={transactions}
            place={place}
            cardOf={cardOf}
          />
          {isBank && (
            <Text
              hideFrom="md"
              px="4"
              pt="5"
              fontSize="12px"
              lineHeight="1.6"
              color="fg.muted"
            >
              相殺済みの引き落としは、連携アプリに支出として渡しません。
            </Text>
          )}
        </>
      );
    body = (
      <Flex wrap="wrap" gap="5" align="flex-start" flex={{ base: "1" }}>
        <Flex
          direction="column"
          flex="2 1 560px"
          minW="0"
          {...(detail && { hideBelow: "md" })}
        >
          {shown}
          <Flex hideFrom="md" justify="center" py="3">
            <MonthStepper place={place} />
          </Flex>
        </Flex>
        {selected && (
          <Detail transaction={selected} held={current} offered={offered} />
        )}
        {detail && !selected && (
          <Box flex={{ base: "1", md: "1 1 342px" }}>
            <Message>この明細は見つかりませんでした。</Message>
          </Box>
        )}
      </Flex>
    );
  }

  return (
    <Flex
      direction="column"
      flex={{ base: "1", md: "none" }}
      gap={{ md: "5" }}
      bg={{ base: "bg", md: "transparent" }}
    >
      {!isMenuPage && (
        <BackHeader
          href={
            place ? transactionsHref(place.account, place.month) : CONNECTIONS
          }
          label={place ? "明細に戻る" : "接続に戻る"}
          title={detail ? "取引の詳細" : "明細"}
        />
      )}
      <Stack hideBelow="md" gap="1.5">
        <Heading as="h1" fontSize="24px" lineHeight="1.4">
          明細
        </Heading>
        <Text fontSize="sm" lineHeight="24px" color="fg.muted">
          取得したデータをそのまま表示します。分類や集計は連携先の家計簿アプリで行います。
        </Text>
      </Stack>
      <Flex
        hideFrom="md"
        direction="column"
        gap="3"
        px="4"
        pt="4"
        pb="3"
        bg="bg"
        borderBottomWidth="1px"
        // On a phone, a Transaction's page shows it alone.
        {...(!isMenuPage && { display: "none" })}
      >
        <Heading as="h1" fontSize="20px" lineHeight="1.4">
          明細
        </Heading>
        {current && list && (
          <AccountSelect
            held={list}
            current={current}
            onPick={pick}
            hideLabel
            trigger={{ minH: "12", py: "0", borderRadius: "l3" }}
          >
            <Flex align="center" gap="2.5" minW="0">
              <InstitutionMark
                institution={offered}
                boxSize="28px"
                borderRadius="7px"
              />
              <Flex minW="0" direction="column" gap="1px">
                <Text
                  as="span"
                  fontSize="14px"
                  lineHeight="1.5"
                  fontWeight="semibold"
                  truncate
                >
                  {current.connection.name}
                </Text>
                <Text
                  as="span"
                  fontSize="12px"
                  lineHeight="1.5"
                  color="fg.muted"
                  truncate
                >
                  {current.account.name} ·{" "}
                  <Synced connection={current.connection} />
                </Text>
              </Flex>
            </Flex>
          </AccountSelect>
        )}
      </Flex>
      {current && list && place && (
        <Flex
          hideBelow="md"
          wrap="wrap"
          align="flex-end"
          justify="space-between"
          gap="3"
        >
          <Flex align="flex-end" gap="5">
            <AccountSelect
              held={list}
              current={current}
              onPick={pick}
              w="auto"
              minW="240px"
              gap="1"
            />
            <MonthStepper place={place} />
          </Flex>
          <Text fontSize="13px" color="fg.muted" pb="10px">
            <Synced connection={current.connection} />
          </Text>
        </Flex>
      )}
      {body}
    </Flex>
  );
}
