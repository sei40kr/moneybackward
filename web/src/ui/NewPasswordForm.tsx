import { Button, Stack, Text } from "@chakra-ui/react";
import { Alert } from "../components/ui/alert";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { allMet, MISMATCH, newPasswordChecks } from "../passwords";
import { PasswordChecklist } from "./PasswordChecklist";
import { TextField } from "./TextField";

/** Sets a password for `email`, which can be submitted once every check is met. */
export function NewPasswordForm({
  email,
  error,
  onSubmit,
  children,
}: {
  email: string;
  error: string | null;
  onSubmit: (password: string) => Promise<void>;
  /** Notes shown above the button. */
  children?: ReactNode;
}) {
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isValid, isSubmitting },
  } = useForm({
    mode: "onChange",
    defaultValues: { password: "", confirmation: "" },
  });
  // Watched only to tick the checklist off as the User types.
  const checks = newPasswordChecks(watch("password"), email);

  return (
    <Stack
      as="form"
      gap="4"
      onSubmit={handleSubmit((values) => onSubmit(values.password))}
    >
      <TextField
        label="新しいパスワード"
        type="password"
        autoComplete="new-password"
        required
        {...register("password", {
          validate: (password) => allMet(newPasswordChecks(password, email)),
          deps: "confirmation",
        })}
      />
      <PasswordChecklist checks={checks} />
      <TextField
        label="新しいパスワード(確認)"
        type="password"
        autoComplete="new-password"
        required
        {...register("confirmation", {
          required: true,
          validate: (confirmation, { password }) =>
            confirmation === password || MISMATCH,
        })}
      />
      {errors.confirmation?.message && (
        <Text fontSize="13px" color="fg.error">
          {errors.confirmation.message}
        </Text>
      )}
      {children}
      {error && <Alert status="error" role="alert" title={error} />}
      <Button
        type="submit"
        size={{ base: "xl", md: "md" }}
        loading={isSubmitting}
        disabled={!isValid}
      >
        設定してログイン
      </Button>
    </Stack>
  );
}
