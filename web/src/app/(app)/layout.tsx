"use client";

import { Flex, Icon, Link, Text } from "@chakra-ui/react";
import { LuServer, LuSettings, LuText } from "react-icons/lu";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { HeldProvider, useHeld } from "../../held";
import {
  CONNECTIONS,
  parseTransactionsRoute,
  transactionsHref,
} from "../../routes";
import { useSession } from "../../session";

/** The menu's items. `href` is null while 明細 does not know where to go: the Accounts load. */
function useNav(pathname: string) {
  const held = useHeld();
  const route = parseTransactionsRoute(pathname);
  // 明細 opens the first Account, as its picker starts on it; with none, 接続, where they come from.
  const first = Array.isArray(held) ? held[0] : undefined;
  return [
    {
      href: CONNECTIONS,
      label: "接続",
      icon: <LuServer strokeWidth={1.8} />,
      // 接続を追加 is below 接続; an Account's Transactions belong to 明細.
      current: pathname.startsWith(CONNECTIONS) && !route,
      isMenuPage: pathname === CONNECTIONS,
    },
    {
      href:
        held === null
          ? null
          : first
            ? transactionsHref(first.account)
            : CONNECTIONS,
      label: "明細",
      icon: <LuText strokeWidth={1.8} />,
      current: route !== null,
      isMenuPage: route?.transactionId === null,
    },
    {
      href: "/settings/",
      label: "設定",
      icon: <LuSettings strokeWidth={1.8} />,
      // ログイン中の端末 sits at /sessions/, below 設定.
      current:
        pathname.startsWith("/settings/") || pathname.startsWith("/sessions/"),
      isMenuPage: pathname === "/settings/",
    },
  ];
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session === null) router.replace("/login/");
  }, [session, router]);

  if (!session) return null;
  return (
    <HeldProvider>
      <Shell>{children}</Shell>
    </HeldProvider>
  );
}

/** A sidebar on a PC; on a phone, a tab bar at the bottom of the menu's own pages. */
function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const nav = useNav(pathname);

  // A page below one of the menu's, such as パスワードを変更, has a back button on a phone instead.
  const isMenuPage = nav.some((item) => item.isMenuPage);

  return (
    <Flex
      direction={{ base: "column", md: "row" }}
      wrap={{ md: "wrap" }}
      minH="100dvh"
      bg="bg.subtle"
    >
      <Flex
        as="nav"
        aria-label="メインメニュー"
        order={{ base: 1, md: 0 }}
        display={{ base: isMenuPage ? "flex" : "none", md: "flex" }}
        direction={{ md: "column" }}
        justify={{ base: "space-around", md: "flex-start" }}
        gap={{ md: "1" }}
        flex={{ md: "1 1 200px" }}
        position={{ base: "sticky", md: "static" }}
        bottom="0"
        pt={{ base: "1.5", md: "5" }}
        pb={{ base: "22px", md: "5" }}
        px={{ base: "2", md: "3" }}
        bg="bg"
        borderTopWidth={{ base: "1px", md: "0" }}
        borderRightWidth={{ md: "1px" }}
      >
        <Text
          hideBelow="md"
          px="3"
          pt="1"
          pb="5"
          fontSize="15px"
          fontWeight="semibold"
        >
          MoneyBackward
        </Text>
        {nav.map(({ href, label, icon, current }) => {
          const content = (
            <>
              <Icon boxSize={{ base: "22px", md: "18px" }}>{icon}</Icon>
              {label}
            </>
          );
          return (
            <Flex
              key={label}
              asChild
              direction={{ base: "column", md: "row" }}
              align="center"
              justify={{ base: "center", md: "flex-start" }}
              gap={{ base: "0.5", md: "2.5" }}
              minW={{ base: "16", md: "auto" }}
              minH={{ base: "12", md: "10" }}
              px={{ md: "3" }}
              borderRadius="l2"
              fontSize={{ base: "11px", md: "sm" }}
              fontWeight={current ? "semibold" : undefined}
              color={current ? "fg" : { base: "fg.muted", md: "gray.700" }}
              bg={{ md: current ? "bg.muted" : undefined }}
            >
              {href === null ? (
                <Link role="link" aria-disabled="true">
                  {content}
                </Link>
              ) : (
                <NextLink
                  href={href}
                  aria-current={current ? "page" : undefined}
                >
                  {content}
                </NextLink>
              )}
            </Flex>
          );
        })}
      </Flex>
      <Flex
        as="main"
        direction="column"
        flex={{ base: "1", md: "999 1 560px" }}
        minW="0"
        pt={{ md: "8" }}
        pb={{ md: "12" }}
        px={{ md: "10" }}
      >
        {children}
      </Flex>
    </Flex>
  );
}
