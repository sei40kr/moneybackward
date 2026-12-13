import { Heading } from "@chakra-ui/react";
import type { ReactNode } from "react";

/** A page's title: a bar across the top on a phone, a heading above the content on a PC. */
export function PageHeading({ children }: { children: ReactNode }) {
  return (
    <Heading
      as="h1"
      fontSize={{ base: "20px", md: "24px" }}
      lineHeight="1.4"
      px={{ base: "4", md: "0" }}
      pt={{ base: "4", md: "0" }}
      pb={{ base: "3", md: "0" }}
      bg={{ base: "bg", md: "transparent" }}
      borderBottomWidth={{ base: "1px", md: "0" }}
    >
      {children}
    </Heading>
  );
}
