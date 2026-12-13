import { Box, Flex, Stack, Text } from "@chakra-ui/react";
import { Alert } from "../components/ui/alert";
import { Switch } from "../components/ui/switch";
import type { ThisDevice } from "../ports";
import type { useNotifications } from "../useNotifications";

export const NOTIFICATIONS_NOTE =
  "OTPやCAPTCHAの入力依頼は期限が短いため、少なくとも1つの通知先を有効にしてください。";

const DEVICE_REASONS: Partial<Record<ThisDevice, string>> = {
  blocked: "ブラウザの設定で通知が許可されていません",
  unsupported:
    "このブラウザでは使えません。iPhoneではホーム画面に追加して開いてください",
};

const FAILURES = {
  email:
    "メール通知の設定を保存できませんでした。時間をおいて、もう一度お試しください。",
  device:
    "この端末の通知を設定できませんでした。時間をおいて、もう一度お試しください。",
};

/** A PC's card row, or a phone's: what is notified where, with its switch. */
function Row({
  phone,
  label,
  detail,
  reason,
  checked,
  disabled,
  onChange,
}: {
  phone: boolean;
  label: string;
  detail: string | undefined;
  reason?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <Flex
      align="center"
      gap={phone ? "3" : "4"}
      // The design's rows are content-box: 52px on a phone and 56px on a PC, padding and the top
      // border.
      minH={phone ? "69px" : "81px"}
      px={phone ? "4" : "5"}
      py={phone ? "2" : "3"}
      borderTopWidth="1px"
      borderColor="border.muted"
    >
      <Stack flex="1" gap="0.5">
        <Text
          fontSize={phone ? "15px" : "sm"}
          fontWeight={phone ? "normal" : "medium"}
        >
          {label}
        </Text>
        {detail && (
          <Text fontSize={phone ? "xs" : "13px"} color="fg.muted">
            {detail}
          </Text>
        )}
        {reason && (
          <Text fontSize={phone ? "xs" : "13px"} color="fg.warning">
            {reason}
          </Text>
        )}
      </Stack>
      <Switch
        flex="none"
        checked={checked}
        disabled={disabled}
        onCheckedChange={({ checked }) => onChange(checked)}
        inputProps={{ role: "switch", "aria-label": label }}
      />
    </Flex>
  );
}

/**
 * 通知: this device's Web Push and email, each with its switch. Which failures notify is the
 * domain's rule, not a setting (docs/adr/0015).
 */
export function NotificationRows({
  phone,
  deviceName,
  email,
  notifications,
}: {
  phone: boolean;
  /** This device, as its Session names it. */
  deviceName: string | undefined;
  /** The User's address. */
  email: string | undefined;
  notifications: ReturnType<typeof useNotifications>;
}) {
  const { device, failed, pending } = notifications;
  return (
    <>
      <Row
        phone={phone}
        label="Web Push(この端末)"
        detail={deviceName}
        reason={device ? DEVICE_REASONS[device] : undefined}
        checked={device === "on"}
        disabled={
          pending !== null ||
          device === null ||
          device === "blocked" ||
          device === "unsupported"
        }
        onChange={notifications.setThisDevice}
      />
      <Row
        phone={phone}
        label="メール"
        detail={email}
        checked={notifications.email === true}
        disabled={pending !== null || notifications.email === null}
        onChange={notifications.setEmail}
      />
      {failed && (
        <Box px={phone ? "4" : "5"} pb={phone ? "3" : "4"}>
          <Alert status="error" role="alert" title={FAILURES[failed]} />
        </Box>
      )}
    </>
  );
}
