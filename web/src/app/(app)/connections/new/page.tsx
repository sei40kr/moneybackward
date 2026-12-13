"use client";

import {
  Button,
  Field,
  Fieldset,
  Flex,
  Heading,
  Input,
  type InputProps,
  Link,
  RadioCard,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Alert } from "../../../../components/ui/alert";
import {
  CONNECTION_NAME_MAX_LENGTH,
  CREDENTIAL_MAX_LENGTH,
} from "@moneybackward/domain";
import { useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import type { AddConnectionError, Institution } from "../../../../ports";
import { CONNECTIONS } from "../../../../routes";
import { usePorts } from "../../../../session";
import { PasswordInput } from "../../../../components/ui/password-input";
import { SegmentedControl } from "../../../../components/ui/segmented-control";
import { BackHeader } from "../../../../ui/BackHeader";
import { InstitutionMark } from "../../../../ui/InstitutionMark";
import {
  type ConnectionsData,
  useConnections,
} from "../../../../useConnections";

const MESSAGES: Record<AddConnectionError, string> = {
  institutionNotOffered:
    "この金融機関は追加できなくなりました。ページを再読み込みして、選び直してください。",
  nameTooLong: `接続の名前は${CONNECTION_NAME_MAX_LENGTH}文字以内で入力してください。`,
  unknownSignInMethod:
    "この金融機関のログイン方法が変わりました。ページを再読み込みしてください。",
  missingCredential: "ログイン情報をすべて入力してください。",
  unknownCredential:
    "この金融機関のログイン情報の項目が変わりました。ページを再読み込みしてください。",
  credentialTooLong: `ログイン情報は${CREDENTIAL_MAX_LENGTH}文字以内で入力してください。`,
  invalidRequestId:
    "保存できませんでした。ページを再読み込みして、もう一度お試しください。",
  failed: "保存できませんでした。時間をおいて、もう一度お試しください。",
};

const SECRECY =
  "ログイン情報は暗号化して保存し、この画面や連携アプリからは二度と表示されません。";

const tooLong = (value: string, max: number) => [...value].length > max;

/** What the list says beside an Institution: how many Connections the User has there already. */
const Tag = ({ count }: { count: number }) =>
  count > 0 ? (
    <Text as="span" fontSize="12px" color="fg">
      接続済み {count}件
    </Text>
  ) : (
    <Text as="span" fontSize="12px" color="green.700">
      自動取得
    </Text>
  );

const look = {
  h: { base: "48px", md: "44px" },
  borderColor: "border.emphasized",
  borderRadius: { base: "l3", md: "l2" },
  fontSize: { base: "16px", md: "14px" },
} as const;

function TextField({
  label,
  hint,
  error,
  ...input
}: {
  label: string;
  hint?: ReactNode;
  error: string | null;
} & InputProps) {
  return (
    <Field.Root invalid={error !== null}>
      <Field.Label
        fontSize={{ base: "14px", md: "13px" }}
        lineHeight="1.5"
        fontWeight="semibold"
      >
        {label}
      </Field.Label>
      {input.type === "password" ? (
        <PasswordInput
          {...look}
          // The end stays clear for the button that shows the password.
          ps="3"
          {...input}
        />
      ) : (
        <Input {...look} px="3" {...input} />
      )}
      {hint && (
        <Field.HelperText fontSize="12px" lineHeight="1.5">
          {hint}
        </Field.HelperText>
      )}
      <Field.ErrorText fontSize="12px" lineHeight="1.5" fontWeight="normal">
        {error}
      </Field.ErrorText>
    </Field.Root>
  );
}

type FormValues = {
  institution: string;
  name: string;
  signInMethod: string;
  credentials: Record<string, string>;
};

function AddConnectionForm({
  institutions,
  connections,
}: ConnectionsData & { institutions: [Institution, ...Institution[]] }) {
  const ports = usePorts();
  const router = useRouter();
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isValid, isSubmitting },
  } = useForm<FormValues>({
    mode: "onChange",
    // Another Institution or Sign-in Method asks for other Credential Fields: those of the last one
    // go with it, but a field both ask for, such as the password, stays as typed.
    shouldUnregister: true,
    defaultValues: {
      institution: institutions[0].id,
      name: "",
      signInMethod: institutions[0].signInMethods[0]?.id ?? "",
      credentials: {},
    },
  });
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<AddConnectionError | null>(null);
  // The requestId of the last submission, kept for a retry of the very same input.
  const attempt = useRef<{ input: string; requestId: string } | null>(null);

  const chosen = useWatch({ control, name: "institution" });
  const selected = institutions.find((i) => i.id === chosen) ?? institutions[0];
  const count = (id: string) =>
    connections.filter((c) => c.institution === id).length;
  const listed = institutions.filter((i) => i.name.includes(query.trim()));
  const methodId = useWatch({ control, name: "signInMethod" });
  // The Institution's first, until the User picks one it offers.
  const method =
    selected.signInMethods.find((m) => m.id === methodId) ??
    selected.signInMethods[0];
  const fields = method?.credentialFields ?? [];

  const submit = handleSubmit(async ({ name, credentials: entered }) => {
    if (!method) return;
    const credentials = Object.fromEntries(
      fields.map(({ name }) => [name, entered[name] ?? ""]),
    );
    const input = JSON.stringify([selected.id, name, method.id, credentials]);
    if (attempt.current?.input !== input) {
      attempt.current = { input, requestId: crypto.randomUUID() };
    }
    const result = await ports.connections.add({
      requestId: attempt.current.requestId,
      institution: selected.id,
      name,
      signInMethod: method.id,
      credentials,
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    attempt.current = null;
    reset({
      institution: selected.id,
      name: "",
      signInMethod: method.id,
      credentials: {},
    });
    router.push(CONNECTIONS);
  });

  const inputStyle = {
    h: { base: "48px", md: "44px" },
    px: "3",
    borderColor: "border.emphasized",
    fontSize: { base: "16px", md: "14px" },
  };

  return (
    <Flex
      direction={{ base: "column", md: "row" }}
      wrap={{ md: "wrap" }}
      align={{ base: "stretch", md: "flex-start" }}
      gap="6"
      p={{ base: "5", md: "0" }}
    >
      <Fieldset.Root
        size="sm"
        display={{ base: picking ? "flex" : "none", md: "flex" }}
        flex={{ md: "1 1 320px" }}
        minW="0"
      >
        <Fieldset.Legend
          lineHeight="1.5"
          fontSize="13px"
          fontWeight="semibold"
          color="fg.muted"
        >
          金融機関
        </Fieldset.Legend>
        <Fieldset.Content gap="2">
          <Input
            type="search"
            aria-label="金融機関を検索"
            placeholder="名前で検索"
            bg="bg"
            {...inputStyle}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Controller
            control={control}
            name="institution"
            render={({ field }) => (
              <RadioCard.Root
                ref={field.ref}
                name={field.name}
                value={field.value}
                onValueChange={({ value }) => {
                  if (!value) return;
                  field.onChange(value);
                  setError(null);
                }}
                variant="row"
                gap="2"
              >
                {listed.map((institution) => (
                  <RadioCard.Item key={institution.id} value={institution.id}>
                    <RadioCard.ItemHiddenInput
                      // Picking the one already picked changes nothing, yet ends the picking.
                      onClick={() => setPicking(false)}
                    />
                    <RadioCard.ItemControl>
                      <RadioCard.ItemIndicator />
                      <InstitutionMark
                        institution={institution}
                        boxSize="24px"
                        borderRadius="6px"
                      />
                      <RadioCard.ItemText>
                        {institution.name}
                      </RadioCard.ItemText>
                      <Tag count={count(institution.id)} />
                    </RadioCard.ItemControl>
                  </RadioCard.Item>
                ))}
              </RadioCard.Root>
            )}
          />
        </Fieldset.Content>
      </Fieldset.Root>

      <Flex
        display={{ base: picking ? "none" : "flex", md: "none" }}
        align="center"
        gap="3"
        px="3.5"
        py="3"
        borderWidth="1px"
        borderColor="gray.900"
        borderRadius="l3"
        bg="bg.muted"
      >
        <InstitutionMark
          institution={selected}
          boxSize="36px"
          borderRadius="9px"
        />
        <Flex flex="1" direction="column" gap="2px">
          <Text as="span" fontSize="16px" fontWeight="semibold">
            {selected.name}
          </Text>
          <Tag count={count(selected.id)} />
        </Flex>
        <Link
          as="button"
          type="button"
          minH="44px"
          px="2"
          fontSize="sm"
          fontWeight="semibold"
          aria-label="金融機関を変更"
          onClick={() => setPicking(true)}
        >
          変更
        </Link>
      </Flex>

      <Stack
        as="form"
        display={{ base: picking ? "none" : "flex", md: "flex" }}
        // The design's basis is content-box: 400px, the padding and the borders.
        flex={{ md: "1.4 1 450px" }}
        gap="4"
        p={{ md: "6" }}
        borderWidth={{ md: "1px" }}
        borderRadius="l3"
        bg="bg"
        onSubmit={submit}
      >
        <Heading as="h2" hideBelow="md" fontSize="17px" lineHeight="1.4">
          {selected.name}
        </Heading>
        <TextField
          label="接続の名前"
          placeholder={selected.name}
          error={errors.name?.message ?? null}
          hint={
            <>
              <Text as="span" hideBelow="md">
                一覧や同意画面に表示します。例: 生活費用、事業用。
              </Text>
              空欄なら金融機関名になります。
            </>
          }
          {...register("name", {
            validate: (name) =>
              !tooLong(name.trim(), CONNECTION_NAME_MAX_LENGTH) ||
              `${CONNECTION_NAME_MAX_LENGTH}文字以内で入力してください。`,
          })}
        />
        {selected.signInMethods.length > 1 && method && (
          <Fieldset.Root size="sm">
            <Fieldset.Legend
              fontSize={{ base: "14px", md: "13px" }}
              lineHeight="1.5"
              fontWeight="semibold"
            >
              ログイン方法
            </Fieldset.Legend>
            <Controller
              control={control}
              name="signInMethod"
              render={({ field }) => (
                <SegmentedControl
                  ref={field.ref}
                  name={field.name}
                  size={{ base: "lg", md: "md" }}
                  alignSelf="flex-start"
                  value={method.id}
                  onValueChange={({ value }) => {
                    if (!value) return;
                    field.onChange(value);
                    setError(null);
                  }}
                  items={selected.signInMethods.map((m) => ({
                    value: m.id,
                    label: m.label,
                  }))}
                />
              )}
            />
          </Fieldset.Root>
        )}
        {fields.map((field) => (
          <TextField
            // Kept across Sign-in Methods, so a field both ask for keeps its value.
            key={`${selected.id}-${field.name}`}
            label={field.label}
            type={field.secret ? "password" : "text"}
            autoComplete="off"
            required
            // An empty one only keeps the form from being sent; it is not marked as wrong.
            error={errors.credentials?.[field.name]?.message || null}
            {...register(`credentials.${field.name}`, {
              validate: {
                filled: (value) => value.trim() !== "",
                fits: (value) =>
                  !tooLong(value, CREDENTIAL_MAX_LENGTH) ||
                  `${CREDENTIAL_MAX_LENGTH}文字以内で入力してください。`,
              },
            })}
          />
        ))}
        <Text hideFrom="md" fontSize="12px" lineHeight="1.6" color="fg.muted">
          {SECRECY}
        </Text>
        {error && <Alert status="error" role="alert" title={MESSAGES[error]} />}
        <Button
          type="submit"
          h={{ base: "52px", md: "46px" }}
          borderRadius="l3"
          fontSize={{ base: "16px", md: "15px" }}
          fontWeight="semibold"
          loading={isSubmitting}
          disabled={!isValid}
        >
          保存して最初の取得を始める
        </Button>
      </Stack>
    </Flex>
  );
}

export default function AddConnectionPage() {
  const data = useConnections();

  let body = null;
  if (data === "failed") {
    body = (
      <Alert
        status="error"
        role="alert"
        title="読み込めませんでした。時間をおいて、このページを再読み込みしてください。"
      />
    );
  } else if (data) {
    const [first, ...rest] = data.institutions;
    body = first ? (
      <AddConnectionForm {...data} institutions={[first, ...rest]} />
    ) : (
      <Text fontSize="sm" color="fg.muted">
        追加できる金融機関がありません。
      </Text>
    );
  }

  return (
    <Flex direction="column" flex="1" bg={{ base: "bg", md: "transparent" }}>
      <BackHeader
        href={CONNECTIONS}
        label="接続一覧に戻る"
        title="接続を追加"
      />
      <Stack as="section" aria-labelledby="add-connection" gap="4">
        <Stack gap="1.5" hideBelow="md">
          <Heading as="h1" id="add-connection" fontSize="24px" lineHeight="1.4">
            接続を追加
          </Heading>
          <Text fontSize="sm" lineHeight="24px" color="fg.muted">
            {SECRECY}
            同じ金融機関でも、ログインIDごとに別の接続として追加できます。
          </Text>
        </Stack>
        {body}
      </Stack>
    </Flex>
  );
}
