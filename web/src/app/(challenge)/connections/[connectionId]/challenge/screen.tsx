"use client";

import {
  Box,
  Button,
  Field,
  Flex,
  Heading,
  Image,
  type ImageProps,
  Input,
  Link,
  Progress,
  Text,
  VisuallyHidden,
} from "@chakra-ui/react";
import {
  CHALLENGE_ANSWER_MAX_LENGTH,
  challengeAnswer,
} from "@moneybackward/domain";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import {
  CHALLENGES,
  challengeRefusal,
  countdown,
  windowLeft,
} from "../../../../../connections";
import type {
  AnswerChallengeError,
  Challenge,
  Connection,
  Institution,
  Result,
} from "../../../../../ports";
import {
  CONNECTIONS,
  loginHref,
  parseChallengeRoute,
} from "../../../../../routes";
import { usePorts, useSession } from "../../../../../session";
import { BackHeader } from "../../../../../ui/BackHeader";
import { InstitutionMark } from "../../../../../ui/InstitutionMark";
import { useConnectionList } from "../../../../../useConnectionList";
import { useNow } from "../../../../../useNow";

const BACK = "接続一覧に戻る";

/** A message in place of the form, with the way back. */
function Notice({ children }: { children: ReactNode }) {
  return (
    <Flex direction="column" gap="4" fontSize="sm" lineHeight="1.7">
      <Text role="alert">{children}</Text>
      <Link asChild alignSelf="flex-start" fontWeight="medium">
        <NextLink href={CONNECTIONS}>{BACK}</NextLink>
      </Link>
    </Flex>
  );
}

type ChallengeImageProps = { url: string; reload: () => Promise<void> } & Omit<
  ImageProps,
  "src" | "onError"
>;

/**
 * A CAPTCHA's image or an approval's QR code. Each image gets its own try at loading again: a URL
 * signed anew for the same image keeps the one it had, and a renewed QR code, at a URL of its own
 * apart from the signature, starts afresh.
 */
function ChallengeImage(props: ChallengeImageProps) {
  return <ImageOnce key={props.url.split("?")[0]} {...props} />;
}

/**
 * Its URL works for minutes only, so after a failure the list is read again for a freshly signed
 * one, once. It stays broken if that one fails too, or if the same URL comes back.
 */
function ImageOnce({ url, reload, ...props }: ChallengeImageProps) {
  const [failed, setFailed] = useState<{
    url: string;
    reloaded: boolean;
    again: boolean;
  } | null>(null);
  if (failed && (failed.again || (failed.reloaded && failed.url === url))) {
    return (
      <Text fontSize="13px" color="fg.error">
        画像を読み込めませんでした。今回はスキップしてください。
      </Text>
    );
  }
  return (
    <Image
      src={url}
      borderWidth="1px"
      borderRadius="l3"
      objectFit="contain"
      {...props}
      onError={async () => {
        if (failed) {
          setFailed((f) => f && { ...f, again: true });
          return;
        }
        setFailed({ url, reloaded: false, again: false });
        await reload();
        setFailed((f) => f && { ...f, reloaded: true });
      }}
    />
  );
}

/**
 * What an approval shows in place of an answer field: its QR code, kept current as the sync renews
 * it, or the Institution's word on the notification its app got.
 */
function Approval({
  challenge,
  reload,
  message,
}: {
  challenge: Extract<Challenge, { kind: "approval" }>;
  reload: () => Promise<void>;
  message: string | null;
}) {
  const ask = challenge.hint ?? CHALLENGES.approval.ask;
  return (
    <Flex direction="column" gap="3">
      {challenge.imageUrl && (
        <>
          <ChallengeImage
            url={challenge.imageUrl}
            reload={reload}
            alt="金融機関のサイトに表示されたQRコード"
            boxSize={{ base: "200px", md: "220px" }}
            alignSelf="center"
            p="2"
            bg="white"
          />
          <Text
            hideFrom="md"
            p="3"
            borderRadius="l2"
            bg="bg.muted"
            fontSize="13px"
            lineHeight="1.6"
          >
            QRコードは、金融機関のアプリを入れたスマートフォンで読み取ります。このスマートフォンで見ている場合は、パソコンなど別の画面でこのページを開いてください。
          </Text>
        </>
      )}
      <Text fontSize={{ base: "15px", md: "14px" }} lineHeight="1.6">
        {ask}
      </Text>
      {challenge.imageUrl && (
        <Text fontSize="12px" lineHeight="1.6" color="fg.muted">
          QRコードの有効期限が切れると、この画面のコードも新しいものに替わります。
        </Text>
      )}
      {message && (
        <Text role="alert" fontSize="13px" color="fg.error">
          {message}
        </Text>
      )}
    </Flex>
  );
}

function ChallengeForm({
  connection,
  institution,
  challenge,
  now,
  reload,
  sent,
  onSent,
}: {
  connection: Connection;
  institution: Institution | undefined;
  challenge: Challenge;
  now: Date;
  reload: () => Promise<void>;
  /** Whether it was answered or skipped here, and the sync has yet to take that. */
  sent: boolean;
  onSent: () => void;
}) {
  const { connections } = usePorts();
  const kind = CHALLENGES[challenge.kind];
  // The answer stays in this form alone, which empties once it is sent.
  const { register, handleSubmit, reset, setError, setFocus, formState } =
    useForm({ defaultValues: { answer: "" } });
  const [skipping, setSkipping] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const expired = now.getTime() >= challenge.expiresAt.getTime();
  const otp = challenge.kind === "oneTimePassword";
  const approval = challenge.kind === "approval";
  const question = challenge.kind === "question";
  const busy = sent || formState.isSubmitting || skipping;

  async function sendWith(
    step: () => Promise<Result<Connection, AnswerChallengeError>>,
  ) {
    setRefusal(null);
    const result = await step();
    reset();
    if (result.ok) {
      onSent();
      return;
    }
    setRefusal(challengeRefusal(challenge.kind, result.error));
    setFocus("answer");
    if (result.error !== "failed") reload();
  }

  const submit = handleSubmit(async ({ answer }) => {
    if (approval) {
      await sendWith(() => connections.approveChallenge(connection.id));
      return;
    }
    const checked = challengeAnswer(answer);
    if (!checked.ok) {
      setError(
        "answer",
        { message: challengeRefusal(challenge.kind, checked.error) },
        { shouldFocus: true },
      );
      return;
    }
    await sendWith(() => connections.answerChallenge(connection.id, answer));
  });

  async function skip() {
    setSkipping(true);
    await sendWith(() => connections.skipChallenge(connection.id));
    setSkipping(false);
  }

  const named = institution && institution.name !== connection.name;
  const message = expired
    ? challengeRefusal(challenge.kind, "challengeExpired")
    : (formState.errors.answer?.message ?? refusal);
  const msLeft = challenge.expiresAt.getTime() - now.getTime();
  // The countdown is not read aloud each second; its last minute is, and expiry by the alert below.
  const lastMinute = !expired && msLeft <= 60_000;

  return (
    <>
      <Flex direction="column" gap="1.5">
        <Text fontSize="13px" fontWeight="semibold" color="fg.muted">
          {[kind.name, named ? institution.name : null]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Heading
          as="h1"
          display="flex"
          alignItems="center"
          gap="3"
          fontSize={{ base: "24px", md: "26px" }}
          fontWeight="semibold"
          lineHeight="1.4"
        >
          <InstitutionMark
            institution={institution}
            boxSize="32px"
            borderRadius="l2"
          />
          {connection.name}
        </Heading>
        <Text fontSize="14px" lineHeight="1.6" color="fg.muted">
          {kind.lead}
          <Box as="span" hideBelow="md">
            期限を過ぎた場合は、次回の定期取得で再挑戦します。
          </Box>
        </Text>
      </Flex>

      <Flex
        as="form"
        aria-label={
          otp
            ? "コードの入力"
            : approval
              ? "ログインの承認"
              : question
                ? "質問への回答"
                : "画像の文字の入力"
        }
        onSubmit={submit}
        direction="column"
        flex={{ base: "1", md: "none" }}
        gap={{ base: "6", md: "5" }}
        p={{ md: "7" }}
        borderWidth={{ md: "1px" }}
        borderRadius={{ md: "l3" }}
        bg={{ md: "bg" }}
      >
        <Progress.Root
          value={windowLeft(challenge, now) * 100}
          translations={{ value: () => "入力期限" }}
          size="xs"
          colorPalette="orange"
          display="flex"
          flexDirection="column"
          gap="2"
        >
          <Flex justify="space-between" align="baseline">
            <Progress.Label
              m="0"
              fontSize="13px"
              lineHeight="20px"
              fontWeight="normal"
              color="fg.muted"
            >
              入力期限
            </Progress.Label>
            <Progress.ValueText
              aria-live="off"
              fontSize="13px"
              lineHeight="20px"
              fontWeight="semibold"
              color="orange.700"
              fontVariantNumeric="tabular-nums"
            >
              {`残り ${countdown(challenge, now)}`}
            </Progress.ValueText>
          </Flex>
          <Progress.Track h="4px" borderRadius="2px" bg="border.muted">
            <Progress.Range bg="orange.500" />
          </Progress.Track>
        </Progress.Root>
        <VisuallyHidden aria-live="polite">
          {lastMinute ? "入力期限まで残り1分を切りました。" : ""}
        </VisuallyHidden>

        {challenge.kind === "approval" ? (
          <Approval challenge={challenge} reload={reload} message={message} />
        ) : (
          <Field.Root invalid={!!message} disabled={expired} gap="2">
            {question && (
              // The answer field's description, read out with it.
              <Field.HelperText
                fontSize={{ base: "17px", md: "16px" }}
                fontWeight="semibold"
                lineHeight="1.6"
                color="fg"
                mb="2"
              >
                {challenge.hint}
              </Field.HelperText>
            )}
            {challenge.kind === "captcha" && (
              <ChallengeImage
                url={challenge.imageUrl}
                reload={reload}
                alt="金融機関のサイトに表示された認証画像"
                w="full"
                h="98px"
                bg="bg.muted"
              />
            )}
            <Field.Label
              fontSize={{ base: "15px", md: "14px" }}
              fontWeight="semibold"
            >
              {kind.label}
            </Field.Label>
            <Input
              type="text"
              maxLength={CHALLENGE_ANSWER_MAX_LENGTH}
              borderWidth="2px"
              borderColor="gray.900"
              borderRadius="l3"
              color="fg"
              bg="bg"
              {...(otp
                ? {
                    inputMode: "numeric",
                    autoComplete: "one-time-code",
                    placeholder: "000000",
                    h: { base: "64px", md: "60px" },
                    px: "4",
                    fontSize: { base: "30px", md: "28px" },
                    letterSpacing: "0.45em",
                    textAlign: "center",
                    fontVariantNumeric: "tabular-nums",
                  }
                : {
                    // A CAPTCHA tells letter case apart: nothing may change what is typed.
                    autoComplete: "off",
                    autoCapitalize: "off",
                    autoCorrect: "off",
                    spellCheck: false,
                    h: { base: "56px", md: "52px" },
                    px: "3.5",
                    fontSize: "20px",
                  })}
              {...register("answer")}
            />
            {question ? (
              <Text fontSize="12px" lineHeight="1.6" color="fg.muted">
                回答はこの取得にだけ使い、保存しません。
              </Text>
            ) : (
              <Field.HelperText
                fontSize="12px"
                lineHeight="1.6"
                color="fg.muted"
              >
                {challenge.hint}
                {otp ? (
                  <Box as="span" hideFrom="md">
                    SMSの候補からそのまま入力できます。
                  </Box>
                ) : (
                  "読み取れない場合はスキップしてください。"
                )}
              </Field.HelperText>
            )}
            <Field.ErrorText role="alert" fontSize="13px">
              {message}
            </Field.ErrorText>
          </Field.Root>
        )}

        <Box hideFrom="md" flex="1" />

        <Flex direction="column" gap="2.5" pb={{ base: "3", md: "0" }}>
          <Button
            type="submit"
            h={{ base: "52px", md: "48px" }}
            borderRadius="l3"
            fontSize={{ base: "16px", md: "15px" }}
            fontWeight="semibold"
            loading={sent || formState.isSubmitting}
            loadingText="送信中"
            disabled={busy || expired}
          >
            {approval ? "承認しました" : "送信して取得を続ける"}
          </Button>
          <Button
            type="button"
            variant="outline"
            h={{ base: "48px", md: "44px" }}
            borderColor="border.emphasized"
            borderRadius="l3"
            bg="bg"
            fontSize={{ base: "15px", md: "14px" }}
            fontWeight="normal"
            loading={skipping}
            disabled={busy || expired}
            onClick={skip}
          >
            今回はスキップ
          </Button>
          <Text
            hideFrom="md"
            mt="1"
            fontSize="12px"
            lineHeight="1.6"
            color="fg.muted"
            textAlign="center"
          >
            スキップすると、次回の定期取得で再挑戦します。
          </Text>
        </Flex>
      </Flex>
    </>
  );
}

function ChallengeBody() {
  const router = useRouter();
  const id = parseChallengeRoute(usePathname());
  const { data, reload } = useConnectionList({ accounts: false });
  const now = useNow(1_000);
  // The Challenge answered or skipped here, until the list shows the sync took it.
  const [sent, setSent] = useState<string | null>(null);

  const connection =
    data && data !== "failed"
      ? data.connections.find((c) => c.id === id)
      : undefined;
  const challenge =
    connection?.status.kind === "awaitingChallenge"
      ? connection.status.challenge
      : null;
  const taken = sent !== null && challenge?.id !== sent;

  // Back to 接続, to see the sync go on and end.
  useEffect(() => {
    if (taken) router.replace(CONNECTIONS);
  }, [taken, router]);

  if (data === "failed") {
    return (
      <Notice>
        読み込めませんでした。時間をおいて、このページを再読み込みしてください。
      </Notice>
    );
  }
  if (!data || taken) return null;
  if (!connection) {
    return <Notice>この接続が見つかりませんでした。</Notice>;
  }
  if (!challenge) {
    return (
      <Notice>
        この接続は今、入力を待っていません。取得の結果は接続一覧に表示します。
      </Notice>
    );
  }
  return (
    <ChallengeForm
      // A new Challenge starts with an empty form.
      key={challenge.id}
      connection={connection}
      institution={data.institutions.find(
        (i) => i.id === connection.institution,
      )}
      challenge={challenge}
      now={now}
      reload={reload}
      sent={sent === challenge.id}
      onSent={() => setSent(challenge.id)}
    />
  );
}

/**
 * Where the User answers the Challenge a sync of the Connection waits on, or skips it. A frame of
 * its own, without the app's menu, as the User comes from a banner or a notification to do one
 * thing.
 */
export function ChallengeScreen() {
  const { session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session === null) {
      router.replace(loginHref(location.pathname));
    }
  }, [session, router]);

  if (!session) return null;
  return (
    <Flex direction="column" minH="100dvh" bg={{ base: "bg", md: "bg.subtle" }}>
      <Flex
        as="header"
        hideBelow="md"
        align="center"
        justify="space-between"
        px="8"
        py="14px"
        bg="bg"
        borderBottomWidth="1px"
      >
        <Text fontSize="15px" fontWeight="semibold">
          MoneyBackward
        </Text>
        <Link asChild fontSize="sm" fontWeight="medium">
          <NextLink href={CONNECTIONS}>{BACK}</NextLink>
        </Link>
      </Flex>
      <BackHeader href={CONNECTIONS} label={BACK} title="追加認証" />
      <Flex
        as="main"
        direction="column"
        flex="1"
        w="full"
        maxW={{ md: "520px" }}
        mx="auto"
        px={{ base: "5", md: "6" }}
        py={{ base: "6", md: "56px" }}
        gap="6"
      >
        <ChallengeBody />
      </Flex>
    </Flex>
  );
}
