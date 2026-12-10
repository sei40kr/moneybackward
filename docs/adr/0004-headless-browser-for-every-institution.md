# Every institution is read through a headless browser

Every scraper drives Chromium through Playwright and signs in the way a person would, even at institutions whose pages could be fetched with plain HTTP. Some target sites, such as 三菱UFJダイレクト, are single-page apps that build their pages in JavaScript and load anti-fraud scripts, so HTTP alone cannot read them. Using one method everywhere means one way to write, debug and test a scraper.

## Considered Options

- **HTTP where it works, a browser where it does not**: lighter and faster runs, but two kinds of scraper to write and maintain, and a site that later adds JavaScript or anti-fraud checks forces a rewrite.
- **Replay the sites' internal JSON APIs**: fast, but anti-fraud checks are likely to block it, and it breaks whenever the site changes the API.

## Consequences

- The sync Lambda ships as a container image that holds full Chromium and Japanese fonts.
- Each sync run takes longer and uses more memory than an HTTP client would.
