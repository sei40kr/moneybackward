import { Box, type BoxProps } from "@chakra-ui/react";
import type { Institution } from "../ports";

/**
 * An Institution's Brand Color as a square, where a logo would be. Size and corners vary by
 * screen. Grey for an Institution the deploy no longer offers.
 */
export function InstitutionMark({
  institution,
  ...box
}: { institution: Institution | undefined } & BoxProps) {
  return (
    <Box
      aria-hidden="true"
      flex="none"
      bg={institution?.brandColor ?? "gray.400"}
      {...box}
    />
  );
}
