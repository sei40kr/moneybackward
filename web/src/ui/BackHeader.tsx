import { Flex, Heading, Icon, IconButton } from "@chakra-ui/react";
import { LuChevronLeft } from "react-icons/lu";
import NextLink from "next/link";

/** A phone's title bar for a page below one of the main menu's, with a button back up. */
export function BackHeader({
  href,
  label,
  title,
}: {
  href: string;
  label: string;
  title: string;
}) {
  return (
    <Flex
      hideFrom="md"
      align="center"
      gap="1"
      px="2"
      py="2.5"
      bg="bg"
      borderBottomWidth="1px"
    >
      <IconButton
        asChild
        variant="ghost"
        size="lg"
        color="fg"
        aria-label={label}
      >
        <NextLink href={href}>
          <Icon boxSize="22px">
            <LuChevronLeft />
          </Icon>
        </NextLink>
      </IconButton>
      <Heading as="h1" fontSize="md" lineHeight="1.4">
        {title}
      </Heading>
    </Flex>
  );
}
