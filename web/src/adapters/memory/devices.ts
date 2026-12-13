// The first match wins, so each comes before the browsers whose names its user agent also carries.
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\//, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Linux/, "Linux"],
];

const first = (list: [RegExp, string][], userAgent: string) =>
  list.find(([pattern]) => pattern.test(userAgent))?.[1] ?? "その他";

/**
 * The in-memory stand-in for the name Cognito reads from the user agent: "Chrome · macOS", or
 * "Safari · iPhone(PWA)" for the installed app.
 */
export function deviceName(userAgent: string, installed: boolean): string {
  const name = `${first(BROWSERS, userAgent)} · ${first(SYSTEMS, userAgent)}`;
  return installed ? `${name}(PWA)` : name;
}
