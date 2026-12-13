import {
  Button,
  Flex,
  Heading,
  List,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { Alert } from "../components/ui/alert";
import { countryName } from "../countries";
import type { OpenSession } from "../ports";
import { shortStamp } from "../transactions";
import type { useSessions } from "../useSessions";

const lastUsed = (s: OpenSession) =>
  s.current ? "現在" : shortStamp(s.lastUsedAt);

const deviceName = (s: OpenSession) => s.device ?? "不明な端末";

const FAILURES = {
  list: "ログイン中の端末を読み込めませんでした。時間をおいて、もう一度お試しください。",
  logOut: "ログアウトできませんでした。時間をおいて、もう一度お試しください。",
};

/** A Session's row action: logs that device out. None for this device's own. */
function LogOutButton({
  session,
  onLogOut,
  ...rest
}: {
  session: OpenSession;
  onLogOut: (id: string) => Promise<void>;
} & Parameters<typeof Button>[0]) {
  return (
    <Button
      variant="plain"
      size="sm"
      minH="8"
      h="auto"
      px="0"
      fontSize="13px"
      color="fg.error"
      // The time tells apart two devices Cognito could not name.
      aria-label={`${deviceName(session)}をログアウト(最終利用 ${lastUsed(session)})`}
      onClick={() => onLogOut(session.id)}
      {...rest}
    >
      ログアウト
    </Button>
  );
}

/** ログイン中の端末: a table on a PC, a list on a phone. */
export function Sessions({
  sessions,
  failed,
  pending,
  logOut,
  logOutOthers,
}: ReturnType<typeof useSessions>) {
  // Enabled while the list loads, so it does not flash disabled.
  const noOthers = sessions?.every((s) => s.current) ?? false;

  const logOutAll = (props: Parameters<typeof Button>[0]) => (
    <Button
      variant="outline"
      borderColor="border.emphasized"
      bg="bg"
      fontSize={{ base: "15px", md: "13px" }}
      disabled={noOthers || pending}
      onClick={logOutOthers}
      {...props}
    >
      ほかの端末をすべてログアウト
    </Button>
  );

  return (
    <Stack
      as="section"
      aria-labelledby="sessions"
      gap={{ base: "4", md: "3" }}
      p={{ base: "4", md: "0" }}
    >
      <Flex justify="space-between" align="center" hideBelow="md">
        <Heading as="h2" id="sessions" fontSize="md" lineHeight="1.4">
          ログイン中の端末
        </Heading>
        {logOutAll({ h: "38px", px: "3" })}
      </Flex>
      {failed && <Alert status="error" role="alert" title={FAILURES[failed]} />}
      {sessions && (
        <>
          <Table.ScrollArea
            hideBelow="md"
            borderWidth="1px"
            rounded="l3"
            whiteSpace="normal"
          >
            <Table.Root variant="panel" size="md">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader w="44%">端末</Table.ColumnHeader>
                  <Table.ColumnHeader w="22%">場所</Table.ColumnHeader>
                  <Table.ColumnHeader w="20%">最終利用</Table.ColumnHeader>
                  <Table.ColumnHeader w="14%" textAlign="right">
                    操作
                  </Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {sessions.map((s) => (
                  <Table.Row key={s.id}>
                    <Table.Cell py="3">
                      <Stack gap="0.5">
                        <Text fontWeight="medium">{deviceName(s)}</Text>
                        {s.current && (
                          <Text fontSize="xs" color="fg.muted">
                            この端末
                          </Text>
                        )}
                      </Stack>
                    </Table.Cell>
                    <Table.Cell py="3">
                      {s.country ? countryName(s.country) : "—"}
                    </Table.Cell>
                    <Table.Cell py="3" fontVariantNumeric="tabular-nums">
                      {lastUsed(s)}
                    </Table.Cell>
                    <Table.Cell py="3" textAlign="right" color="fg.muted">
                      {s.current ? (
                        "—"
                      ) : (
                        <LogOutButton
                          session={s}
                          onLogOut={logOut}
                          disabled={pending}
                        />
                      )}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
          <Stack hideFrom="md" gap="5">
            <List.Root
              aria-label="ログイン中の端末"
              listStyle="none"
              borderWidth="1px"
              borderRadius="l3"
              bg="bg"
              overflow="hidden"
            >
              {sessions.map((s) => (
                <List.Item
                  key={s.id}
                  display="flex"
                  alignItems="center"
                  gap="3"
                  minH="69px"
                  px="4"
                  py="2"
                  borderTopWidth="1px"
                  borderColor="border.muted"
                >
                  <Stack flex="1" gap="0.5">
                    <Text fontSize="15px">{deviceName(s)}</Text>
                    <Text fontSize="xs" color="fg.muted">
                      {[
                        s.current ? "この端末" : `最終利用 ${lastUsed(s)}`,
                        s.country && countryName(s.country),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  </Stack>
                  {!s.current && (
                    <LogOutButton
                      session={s}
                      onLogOut={logOut}
                      disabled={pending}
                    />
                  )}
                </List.Item>
              ))}
            </List.Root>
            {logOutAll({ w: "full", h: "12" })}
          </Stack>
        </>
      )}
    </Stack>
  );
}
