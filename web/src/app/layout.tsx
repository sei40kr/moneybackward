import { Inter, Noto_Sans_JP } from "next/font/google";
import type { ReactNode } from "react";
import { Provider } from "./provider";

export const metadata = { title: "MoneyBackward" };

// Downloaded from Google Fonts at build time and served from this site, so the CSP needs no
// third party.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const notoSansJP = Noto_Sans_JP({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-noto-sans-jp",
  // Its Japanese glyphs come in many small files the browser fetches as a page needs them.
  preload: false,
});

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="ja"
      className={`${inter.variable} ${notoSansJP.variable}`}
      suppressHydrationWarning
    >
      <body>
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}
