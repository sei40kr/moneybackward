import { Badge, Spinner, Status } from "@chakra-ui/react";
import type { Tone } from "../connections";

/** A Connection's status, as describeStatus words and colors it. */
export function StatusBadge({
  label,
  tone,
  syncing,
}: {
  label: string;
  tone: Tone;
  syncing?: boolean;
}) {
  return (
    <Badge
      colorPalette={tone}
      gap="1.5"
      px="2.5"
      py="0.5"
      lineHeight="1.5"
      fontWeight="semibold"
    >
      {syncing ? (
        <Spinner boxSize="10px" borderWidth="1.5px" color="colorPalette.500" />
      ) : (
        <Status.Root>
          <Status.Indicator boxSize="6px" bg="colorPalette.500" />
        </Status.Root>
      )}
      {label}
    </Badge>
  );
}
