"use client";

import { Flex } from "@chakra-ui/react";
import { BackHeader } from "../../../ui/BackHeader";
import { Sessions } from "../../../ui/Sessions";
import { useSessions } from "../../../useSessions";

/**
 * A phone's page for ログイン中の端末, reached from 設定; a PC shows them on アカウント itself. The
 * URL names no User, so it sits at the top rather than below /settings/.
 */
export default function SessionsPage() {
  const sessions = useSessions();
  return (
    <Flex direction="column" flex="1">
      <BackHeader
        href="/settings/"
        label="設定に戻る"
        title="ログイン中の端末"
      />
      <Sessions {...sessions} />
    </Flex>
  );
}
