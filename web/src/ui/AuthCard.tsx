import { Box, Flex, Heading, Stack, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";

/**
 * The frame of every screen a signed-out User sees: a card on a PC, the whole screen on a phone.
 * `footer` sits under the card, or at the bottom of a phone's screen.
 */
export function AuthCard({
  title,
  description,
  footer,
  children,
}: {
  title: string;
  description?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Flex
      direction="column"
      align={{ md: "center" }}
      gap={{ base: "8", md: "6" }}
      minH="100dvh"
      px="6"
      pt={{ base: "14", md: "20" }}
      pb={{ base: "8", md: "20" }}
      bg={{ base: "bg", md: "bg.subtle" }}
    >
      <Text fontSize="17px" fontWeight="semibold">
        MoneyBackward
      </Text>
      <Stack
        as="main"
        gap="5"
        w="full"
        maxW={{ md: "400px" }}
        p={{ md: "8" }}
        borderWidth={{ md: "1px" }}
        borderRadius="l3"
        bg="bg"
      >
        <Stack gap="1.5">
          <Heading
            as="h1"
            fontSize={{ base: "22px", md: "20px" }}
            lineHeight="1.4"
          >
            {title}
          </Heading>
          {description && (
            <Text fontSize="sm" lineHeight="1.6" color="fg.muted">
              {description}
            </Text>
          )}
        </Stack>
        {children}
      </Stack>
      {footer && (
        <>
          <Box flex="1" hideFrom="md" />
          <Box maxW={{ md: "400px" }} textAlign="center">
            <Note>{footer}</Note>
          </Box>
        </>
      )}
    </Flex>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <Text fontSize="13px" color="fg.muted" lineHeight="1.6">
      {children}
    </Text>
  );
}
