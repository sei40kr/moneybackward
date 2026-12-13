import type { MetadataRoute } from "next";

// Static, for the export.
export const dynamic = "force-static";

/** Lets a phone add the app to its home screen, which Web Push on an iPhone needs. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MoneyBackward",
    short_name: "MoneyBackward",
    start_url: "/connections/",
    display: "standalone",
    lang: "ja",
    background_color: "#ffffff",
    theme_color: "#ffffff",
  };
}
