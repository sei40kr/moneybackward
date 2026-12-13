import { Box, Flex, Icon, Text } from "@chakra-ui/react";
import { LuClock3 } from "react-icons/lu";
import { LinkButton } from "../components/ui/link-button";
import { CHALLENGES } from "../connections";
import type { Challenge, Connection } from "../ports";
import { challengeHref } from "../routes";

/** That the Connection's sync waits for the User to answer `challenge`, with the way to. */
export function ChallengeBanner({
  connection,
  institution,
  challenge,
  minutes,
}: {
  connection: Connection;
  /** The Institution's name, when the Connection is not named after it. */
  institution: string | null;
  challenge: Challenge;
  /** Whole minutes left to answer. */
  minutes: number;
}) {
  const kind = CHALLENGES[challenge.kind];
  const named = institution
    ? `${connection.name}(${institution})`
    : connection.name;
  return (
    <Flex
      role="region"
      aria-label={`${connection.name}の追加認証`}
      direction={{ base: "column", md: "row" }}
      wrap={{ md: "wrap" }}
      align={{ md: "center" }}
      gap={{ base: "2.5", md: "4" }}
      p={{ base: "3.5", md: "4" }}
      px={{ md: "5" }}
      borderWidth="1px"
      borderColor="orange.200"
      borderRadius="l3"
      bg="bg.warning"
    >
      <Icon hideBelow="md" boxSize="20px" color="orange.800">
        <LuClock3 strokeWidth={1.8} />
      </Icon>
      <Flex direction="column" gap="2px" flex={{ md: "1 1 360px" }}>
        <Text
          as="span"
          fontSize="14px"
          fontWeight="semibold"
          color="orange.800"
        >
          <Box as="span" hideBelow="md">
            {`${named}が${kind.name}を待っています`}
          </Box>
          <Box as="span" hideFrom="md">
            {`${connection.name}が${kind.short}を待っています`}
          </Box>
        </Text>
        <Text as="span" fontSize="13px" color="orange.700">
          <Box as="span" hideBelow="md">
            {`${kind.ask}あと${minutes}分で今回の取得を中止します。`}
          </Box>
          <Box as="span" hideFrom="md">
            {`${kind.askShort}残り${minutes}分。`}
          </Box>
        </Text>
      </Flex>
      <LinkButton
        href={challengeHref(connection.id)}
        h={{ base: "11", md: "10" }}
        px="4"
        borderRadius={{ base: "l3", md: "l2" }}
        fontSize={{ base: "15px", md: "sm" }}
        fontWeight="semibold"
      >
        {kind.action}
      </LinkButton>
    </Flex>
  );
}
