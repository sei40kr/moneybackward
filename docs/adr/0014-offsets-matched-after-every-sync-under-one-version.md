# Offsets are matched after every sync, on the Transaction, under one version per User

A card's spending is its own **Transactions**. When the issuer debits the card's **Statement** from a bank **Account**, the bank's debit is that same spending again. MoneyBackward matches the debit to the **Statement**, as an **Offset**, so an app can leave it out. It is the one rule MoneyBackward applies beyond handing on what institutions report.

## The rule

A bank **Transaction** could pay a **Statement** of the same **User** when its current amount is the **Statement**'s amount as a debit, it is not Cancelled, and its usage date falls in the **Statement**'s **Debit Window**: from its debit day to 5 days after it (`matchOffsets` in `domain`). A Japanese issuer's debit moves to the next business day when its date is a weekend or holiday, never earlier, and New Year's and Golden Week close banks for up to five days in a row. A window open before the debit day would catch the wrong debit, such as an ATM withdrawal of the same amount the day before, and hide it as a card payment.

They are matched only when each is the other's one candidate, found by amount first, so matching takes time in proportion to the **Statements** and **Transactions** it reads. Two debits that could pay one **Statement**, or one debit that could pay two, are all left unmatched. A wrong **Offset** would hide real spending from an app, which is worse than counting a card payment twice, and the **User** can still see the debit on 明細.

The rule is applied afresh to the current state every time, and nothing remembers an earlier answer:

- A **Transaction** revised in its description or status keeps its **Offset**. One whose amount changed is a new **Transaction** ([Presumed Match](../../GLOSSARY.md)) and is matched as one. A Cancelled one loses its **Offset**.
- A **Statement** the issuer bills anew for another amount loses its debit, and a removed one does too. A sync removes a stored **Statement** only when it read every **Statement** debited on those days and did not find it again. Issuers show only recent months, and older **Statements** stay, so their **Offsets** do too.
- The **Accounts** of a **Connection** the **User** is deleting take no part, as if gone already. The deletion run matches again before it deletes anything: debits of a deleted card lose their **Offset**, and a debit left ambiguous by a deleted bank **Transaction** may now find one. Matching first, while the deleted card's **Statements** still say which days to read, means a run started again after one stopped partway still finds them.

One limit remains. A card paid from a bank the **User** has not linked has no debit to match, and a linked bank's debit of the same amount in its window, unrelated to the card, is then its one candidate and is matched. Only linking that bank too, or a debit of a second candidate, undoes it.

A **Statement** is kept per card **Account** and **Billing Month**, which is how an issuer names it (11月請求分). It is not a **Transaction** and never counts as spending.

The **Offset** is a field of the bank **Transaction**'s item, not an item of its own. The write sets only the **Offset**, so it never undoes a sync's write of the same **Transaction** in between.

## When it runs

Every sync matches again at its end, whichever side it read, still inside its deadline. It reads every **Statement** of the **User**, which is a dozen a year for each card, and the bank **Transactions** of the days `matchingSpans` gives: the days the sync read, each range widened by every **Debit Window** that reaches into it until none does, kept apart where they do not meet. A bank sync starts from the days it read; a card sync from the **Debit Windows** of every **Statement** it read, removed or replaced. Every candidate of every **Transaction** and **Statement** there is then inside, so the answer for those days does not depend on anything outside them. The deletion run of a card starts from that card's own **Debit Windows**, where all its **Offsets** lie. A deleted bank's debit may have been the second candidate of any **Statement**, so the deletion run of a bank starts from the **Debit Windows** of every **Statement**: a few days a month, not the years between them.

Syncs of two **Connections** of one **User** can run at once, and each matches what it read before the other's writes landed. Each write is conditional on the **Transaction** still existing, but that alone does not stop a match made on a stale read from landing last. So the **User** has one `OFFSETS` item with a version. A match reads the version first, then everything else with strongly consistent reads, and ends with one `TransactWriteItems` that moves the version on only if it still stands, writing every **Transaction** whose **Offset** changes. It moves the version on even when nothing changes. A match that loses starts again from fresh reads.

So the stored **Offsets** converge to the rule's answer over everything stored. Each sync stores what it read, and only then matches. Take the match that commits last. Every other match committed before it read the version, since its own commit needs the version they left. Each of those started after its own sync stored its data, so the last match read all of it. A match that saw no change still commits, so a match that read before another sync's data cannot slip in after it. A transaction holds at most 100 items, so a match changing more commits in parts, each conditional on the version the part before it left. A run that dies between parts leaves the rest to the next sync.

The argument needs the last match to commit. One that loses five times in a row gives up, and one can fail on a **Statement** item it cannot read. Either way the sync stays succeeded, since what it read is stored, and the failure is logged. The next sync of either side matches those days again.

## How a Client sees it

Deferred with the Client API (#2).

Setting or removing an **Offset** moves the bank **Transaction**'s item in GSI2 ([ADR 0013](0013-change-cursor-over-write-time.md)), so a **Client** that already read the **Transaction** reads it once more, with the change, and a match that changes nothing moves nothing. The write sets the change key along with the **Offset**.

The data API gives each **Transaction** an `offset`: null, or `{ "card_account_id": ... }`. The card's ID is given only when the **Grant** covers the card **Account**, and is null otherwise: an ID would tell the **Client** of an **Account** it may not know exists. Either way the **Client** knows the debit pays a card. A **Grant** that comes to cover the card later does not move the debit in the feed, so a **Client** sees the card's ID only once the debit changes again.

## Considered Options

- **Offsets as items of their own.** A **Client** would still need the debit to come past its cursor again, so the **Transaction** would be written anyway, and every read of a **Transaction** would need a second one.
- **Matching in the data API at read time.** It would apply a rule in every read, and an **Offset** appearing would not move the debit in the feed, so a **Client** that read it already would never learn.
- **A lease per User for matching**, like a **Connection**'s for its sync. It serializes the same way, but a match would wait on another, and a lease left by a dead run blocks matching until it expires.
- **Taking the nearest debit when two could match.** Usually right, but the **User** could not tell the guesses from the matches, and an app would hide spending on the wrong one.

## Consequences

- A sync reads more than its own **Account**: every **Statement** of the **User**, and every bank **Account**'s **Transactions** over the spans. A failure there leaves the **Offsets** as they were until the next sync, without failing the sync.
- Every match writes the `OFFSETS` item, one write per sync.
- Deferred with the Client API (#2): a **Client** reads a debit again each time its **Offset** changes. Each write of a bank sync moves the debit in the feed as well, and a sync's write carries the **Offset** as the sync read it. A match that changes it a moment later moves the debit again, so a **Client** may read it twice in a row, each time as it then stood.
- From the moment the **User** deletes a card's **Connection** until its run matches again, its debits still show their **Offsets**, as its **Accounts** still show on the screens.
- The deletion run of a bank reads its **User**'s bank **Transactions** over every **Debit Window**, about a fifth of the days a long-held card covers, once.
