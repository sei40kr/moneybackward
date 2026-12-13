import type { RememberedDevice } from "@moneybackward/domain";
import type { DeviceMemory } from "@moneybackward/usecase";
import { chromium, type Request } from "playwright-core";
import { contextFrom, type OpenBrowser } from "./browser";

/** What a fake site answers a request with; undefined for a 404. */
type Reply =
  { body: string; contentType?: string; status?: number } | undefined;

/**
 * A browser in which every request goes to `serve` instead of the network: a bank's site made of
 * small pages modelled on its markup, for tests until HAR recordings of the real one replace them.
 */
export const fakeSite =
  (
    serve: (
      url: URL,
      request: Request,
      headers: Record<string, string>,
    ) => Reply,
  ): OpenBrowser =>
  async (remembered) => {
    const context = await contextFrom(
      await chromium.launch(),
      { locale: "ja-JP" },
      remembered,
    );
    await context.route("**/*", async (route) => {
      const reply = serve(
        new URL(route.request().url()),
        route.request(),
        await route.request().allHeaders(),
      );
      return route.fulfill(
        reply
          ? {
              status: reply.status,
              contentType: reply.contentType ?? "text/html; charset=utf-8",
              body: reply.body,
            }
          : { status: 404, body: "" },
      );
    });
    return context.newPage();
  };

export const html = (body: string): Reply => ({
  body: `<!doctype html><html lang="ja"><head><meta charset="utf-8"></head><body>${body}</body></html>`,
});

export const json = (value: unknown): Reply => ({
  contentType: "application/json; charset=utf-8",
  body: JSON.stringify(value),
});

/** A QR code's stand-in: any bytes, sent as a data: URL as the banks send theirs. */
export const qrSrc = (text: string) =>
  `data:image/png;base64,${Buffer.from(text).toString("base64")}`;

/** A Connection's Remembered Device, holding `remembered` and keeping what the scraper remembers. */
export function deviceMemory(
  remembered?: RememberedDevice,
): DeviceMemory & { kept: RememberedDevice[] } {
  const kept: RememberedDevice[] = [];
  return {
    remembered,
    remember: async (device) => {
      kept.push(device);
    },
    kept,
  };
}
