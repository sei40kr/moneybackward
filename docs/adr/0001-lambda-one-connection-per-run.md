# One Lambda run syncs one Connection and waits for its Challenge in place

Sync runs on AWS Lambda, which caps a run at 15 minutes. Each run syncs a single **Connection**, and when the institution raises a **Challenge** (a one-time password or a CAPTCHA), the run keeps the login session in memory and polls the database for the **User**'s answer for up to 10 minutes. An unanswered **Challenge** ends the run, and the next scheduled sync tries again.

## Considered Options

- **Suspend and resume**: persist the encrypted session (cookies and page state) when a **Challenge** appears, end the run, and resume in a new run once the **User** answers. It costs nothing while waiting, but a headless browser's state cannot be saved and restored, and some institutions tie the session to the connection that opened it.
- **One run syncs every Connection in turn**: what the first prototype did. A single **Challenge** wait would consume most of the 15 minutes and starve every **Connection** after it.

## Consequences

- A run is billed for the time it spends waiting on a **Challenge**.
- The 10-minute answer window has to stay well under the 15-minute cap, which leaves about 5 minutes for login and fetching.
