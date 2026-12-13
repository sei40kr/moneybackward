import type { Page } from "@playwright/test";
import { emailedCode as codeIn } from "../src/adapters/memory/state";

/** The code in the last email the in-memory ports "sent" to `to`. */
export const emailedCode = async (page: Page, to: string) =>
  codeIn(await page.evaluate(() => ({ ...sessionStorage })), to);
