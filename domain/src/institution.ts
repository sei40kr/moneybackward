/**
 * Every Institution MoneyBackward can sign in to. One is added together with its Scraper, so none
 * exists without one.
 */
export const INSTITUTIONS = [] as const;
export type Institution = (typeof INSTITUTIONS)[number];
