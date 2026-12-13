import type { ReactNode } from "react";
import { SettingsFrame } from "../../../ui/SettingsFrame";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <SettingsFrame>{children}</SettingsFrame>;
}
