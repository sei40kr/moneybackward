import { Field, Flex, Input } from "@chakra-ui/react";
import type { ComponentProps, ReactNode } from "react";
import { PasswordInput } from "../components/ui/password-input";

/** `aside`, such as a link, sits at the end of the label's line. */
export function TextField({
  label,
  aside,
  ...input
}: { label: string; aside?: ReactNode } & ComponentProps<typeof Input>) {
  return (
    <Field.Root>
      <Flex w="full" justify="space-between" align="baseline">
        <Field.Label lineHeight="1.5">{label}</Field.Label>
        {aside}
      </Flex>
      {input.type === "password" ? (
        // The end stays clear for the button that shows the password.
        <PasswordInput
          size={{ base: "xl", md: "md" }}
          ps="3"
          borderColor="border.emphasized"
          {...input}
        />
      ) : (
        <Input
          size={{ base: "xl", md: "md" }}
          px="3"
          borderColor="border.emphasized"
          {...input}
        />
      )}
    </Field.Root>
  );
}
