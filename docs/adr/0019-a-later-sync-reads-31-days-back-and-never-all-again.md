# A later sync reads 31 days back from the last, and never everything again

A **Connection**'s first sync reads as far back as its **Institution** keeps, two years at the banks. Until now every sync did the same. 三菱UFJ銀行 then turns through 「次の明細」 page after page, and 三井住友銀行 needs 「さらに3ヵ月表示」 clicked about eight times. That is slow, it loads the bank, and it looks more like a bot than a person checking their account. Storing what a sync reads is already a diff over the `period` it reports (`recordLines`), so reading less loses nothing that was read before.

A later sync reads from the older of two days:

- 31 days before the day, in Japan, that the last successful sync ran. A sync reads up to its own day, so this is the end of what it read; the end itself is not stored.
- The usage date of the oldest **Transaction** still pending in the **Connection**'s **Accounts**, so a pending line is read again until the **Institution** posts or drops it.

The usecase works out that day and gives it to the **Scraper**. The **Scraper** reads from it, or from its own limit when that is later, and reports the `period` it read, as before.

## Considered Options

- **A full read now and then**, such as weekly: it would pick up any change further back, at the old cost on those days. No **Institution** supported so far is known to change a line that old.
- **Storing the end of each `period` read**: exact, but a sync reads up to its own day, and the **Connection** keeps that day already.

## Consequences

- A correction an **Institution** makes to a line more than 31 days before the last sync, and not pending, is never picked up. Deleting and adding the **Connection** again reads it all anew.
- An **Account** a later sync finds for the first time is read from the same day as the rest, not two years back.
- Finding the oldest pending **Transaction** queries each **Account**'s **Transactions** oldest first up to the first pending one; with none pending, that is all of them. A sparse index of pending **Transactions** would make it one read, once that cost shows.
