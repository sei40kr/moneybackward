const REGIONS = new Intl.DisplayNames("ja", { type: "region" });

/**
 * A country as 場所 shows it: an ISO 3166 code in Japanese, such as 日本 for JP, and a name as it
 * is given, since Cognito may give either.
 */
export const countryName = (country: string) =>
  /^[A-Z]{2}$/.test(country) ? (REGIONS.of(country) ?? country) : country;
