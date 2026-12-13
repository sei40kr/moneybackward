import type { Institution } from "@moneybackward/domain";
import type { Scraper } from "@moneybackward/usecase";
import { DemoScraper } from "./demo";

export { probeBrowser } from "./browser";

/** The Scraper for each Institution; the type refuses an Institution without one. */
export const SCRAPERS: Readonly<Record<Institution, () => Scraper>> = {
  demo: () => new DemoScraper(),
};
