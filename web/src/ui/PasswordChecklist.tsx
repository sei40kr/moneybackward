import { Icon, List, VisuallyHidden } from "@chakra-ui/react";
import { LuCheck, LuCircle } from "react-icons/lu";
import type { PasswordCheck } from "../passwords";

const Met = () => (
  <Icon boxSize="16px" color="green.600">
    <LuCheck strokeWidth="2.4" />
  </Icon>
);

const Unmet = () => (
  <Icon boxSize="16px" color="gray.400">
    <LuCircle strokeWidth="2.4" />
  </Icon>
);

export function PasswordChecklist({ checks }: { checks: PasswordCheck[] }) {
  return (
    <List.Root
      aria-label="パスワードの条件"
      listStyleType="none"
      gap="1.5"
      px="3.5"
      py="3"
      borderRadius="l2"
      bg="bg.muted"
      fontSize="13px"
    >
      {checks.map(({ label, met }) => (
        <List.Item
          key={label}
          display="flex"
          alignItems="center"
          gap="2"
          color={met ? undefined : "fg.muted"}
        >
          {met ? <Met /> : <Unmet />}
          {label}
          <VisuallyHidden>{met ? "(達成)" : "(未達成)"}</VisuallyHidden>
        </List.Item>
      ))}
    </List.Root>
  );
}
