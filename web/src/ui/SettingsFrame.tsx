"use client";

import { Flex, Stack } from "@chakra-ui/react";
import NextLink from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeading } from "./PageHeading";

const TABS = [{ href: "/settings/", label: "アカウント" }];

/** 設定 and its tabs on a PC, above their pages. A phone lists the tabs' entries on 設定 itself. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // パスワードを変更 belongs to アカウント.
  const current = "/settings/";

  return (
    <Flex direction="column" flex="1" gap={{ md: "6" }}>
      <Stack
        gap="4"
        // A phone shows the page's own title bar below 設定.
        display={{
          base: pathname === "/settings/" ? "flex" : "none",
          md: "flex",
        }}
      >
        <PageHeading>設定</PageHeading>
        <Flex
          as="nav"
          aria-label="設定のメニュー"
          hideBelow="md"
          gap="1"
          borderBottomWidth="1px"
        >
          {TABS.map(({ href, label }) => (
            <Flex
              key={href}
              asChild
              align="center"
              // The design's tabs are content-box: 40px and the 2px underline.
              minH="42px"
              px="3.5"
              mb="-1px"
              fontSize="sm"
              fontWeight="medium"
              borderBottomWidth="2px"
              borderColor={href === current ? "gray.900" : "transparent"}
              color={href === current ? "fg" : "fg.muted"}
            >
              <NextLink
                href={href}
                aria-current={href === current ? "page" : undefined}
              >
                {label}
              </NextLink>
            </Flex>
          ))}
        </Flex>
      </Stack>
      {children}
    </Flex>
  );
}
