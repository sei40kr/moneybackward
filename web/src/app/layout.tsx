import type { ReactNode } from "react";
import { Provider } from "./provider";

export const metadata = { title: "MoneyBackward" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" suppressHydrationWarning>
      <body>
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
