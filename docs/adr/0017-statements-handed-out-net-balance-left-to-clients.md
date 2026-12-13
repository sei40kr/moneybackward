# Statements are handed to Clients; the net balance is left to them

Status: deferred with the Client API (#2)

A **Client** that shows a **User** what they can still spend needs more than **Balances**. A bank's **Balance** is what the account holds today, and a card's is its unpaid uses, which the issuer bills in a later month on a day of its choosing. Netting them, the balance after pending card payments, takes what each card will still take from a bank and when: its **Statements**. Until now a **Statement** was only the clue for an **Offset**, and no **Scope** handed it out ([ADR 0014](0014-offsets-matched-after-every-sync-under-one-version.md)). The operator decided to hand them out.

MoneyBackward still does not compute the net balance. That takes choices only the app can make: which bank account a card is paid from before any debit has matched, whether a **Statement** billed but not yet due counts against today, and how to treat a bank the **User** has not linked. Each answer is a rule about the **User**'s money, and MoneyBackward applies one rule only, the **Offset**, because without it the app would count the same spending twice. A computed net balance would also mix **Balances** and **Statements** read by different syncs at different times, so it would need a change feed of its own. Handing out **Statements** as the issuer reports them, with whether an **Offset** has matched each, gives the app every input and keeps MoneyBackward a collector.

## The Scope

`statements` is a **Scope** of its own (UI label カードの請求を見る), so a **User** can hand over a card's uses without its bills.

- An existing **Grant** does not have it, and neither do the tokens issued under it: a token reads only the **Scopes** both it and its **Grant** hold. A **Client** that wants **Statements** asks the **User** again, and consenting replaces the **Grant**'s **Scopes**.
- A request that sends no `scope` asks for every **Scope** ([ADR 0011](0011-authorization-requests-kept-in-the-client-owners-partition.md)), so it now asks for `statements` as well. Every **Scope** is still a read the **User** sees on the consent screen.
- The authorization server's metadata lists it in `scopes_supported`.

## The feed

`GET /v1/accounts/{id}/statements?cursor=` pages a card **Account**'s **Statements** with the same **Change Cursor** as its **Transactions** and **Balances** ([ADR 0013](0013-change-cursor-over-write-time.md)): GSI2 under `#STATEMENT`, keyed by write time and the **Statement**'s ID, and a cursor bound to the **Account** and the kind `statements`. Any other **Account** has no such feed and answers 404, as an **Account** outside the **Grant** does.

Each entry carries its ID, **Billing Month**, amount, debit day, and `paid`: whether an **Offset** matches it now. Paid **Statements** stay in the feed.

- **An ID, not the month.** A **Statement**'s ID is a ULID minted when a card's **Billing Month** is first billed, never derived from the month. The month keeps it when the issuer bills it anew for another amount, and when it is billed again after being removed, so a **Client** keys its copy by the ID.
- **Paid is saved on the Statement.** The match that sets an **Offset** on a bank **Transaction** sets `paid` on its **Statement** in the same versioned transaction, and moves the item in GSI2. A **Statement** whose **Offset** appears or goes away comes past the cursor once more, exactly once, and a match that changes nothing moves nothing. A match decides `paid` only for **Statements** whose **Debit Window** lies in the days it read; one outside would look unpaid for want of its debit. When a sync bills a **Statement** anew, it keeps `paid` as it stood until its match decides again, so a **Client** may read it twice in a row, as a bank debit can be.
- **A removed Statement leaves a tombstone.** The API reported no removal before: a **Transaction** is Cancelled rather than deleted, a **Balance** is never deleted, and an **Account** whose **Connection** is deleted answers 404. A **Statement** can go while its card stays, when a sync reads its debit day and the issuer no longer shows it. Deleting its item would take it out of GSI2, so a **Client** past it would keep it forever. So the item stays in its month's place with its ID and `removed`, and moves in GSI2 like any change. The feed gives it as `{ "id", "account_id", "billing_month", "removed": true }`, and every live entry carries `"removed": false`, so a **Client** reads one field to know which it has. Billed again, the month takes the same ID back and comes as a live entry.

## What `paid` tells a Client of other Accounts

A **Grant** that covers a card and no bank still says, through `paid`, that some bank **Account** the **User** linked was debited the **Statement**'s amount within its **Debit Window**. That is accepted. The amount and the days are the card's own, which the **Client** already reads; it learns neither which bank, nor that bank's **Balance** or other **Transactions**, nor that any bank exists beyond one debit. The issuer tells the same on its own site once the bill is settled, so the **User** who grants the card's **Statements** hands over nothing the card does not already say. And without `paid` the **Client** could not tell a bill still to be debited from one already taken, which is the whole reason it asks: it would subtract a paid bill from the bank twice.

## Considered Options

- **Compute the net balance in MoneyBackward.** One number for every app, but it applies rules that belong to the app, and it would be wrong for a **User** whose paying bank is not linked.
- **Fold the Statements into the card's Balance feed.** Fewer feeds, but a **Statement** changes for reasons a **Balance** never does, and it would need an identity a **Balance** does not have.
- **Give the Statement's Offset (the paying Transaction) rather than `paid`.** The **Client** may not hold the bank **Account**, and an ID would tell it of one it may not know exists, as with a **Transaction**'s `card_account_id`.
- **A tombstone item of its own, keyed by ID.** It would let the month's item be deleted, but a month billed again would then get a second ID, and a **Client** that missed the tombstone would hold two **Statements** for one month.

## Consequences

- Tombstones stay until their card **Account** is deleted. Issuers rarely withdraw a bill, so a card holds few.
- **Statement** items written before this carry no ID and no GSI2 key. That was accepted without a migration because `prod` held no data yet; on `dev` they were deleted, with the **Offsets** they had matched, before the feed was first read. Readers pass them over, and the card's next sync bills anew, under a fresh ID, each one the issuer still shows. Until then a bank sync's match does not see them, so their debits lose their **Offset** for up to a day and regain it, each time coming past the cursor again. One the issuer no longer shows stays passed over, and its debit keeps no **Offset**.
