# Clients page each Account's changes by write time, through GSI2

Status: deferred with the Client API (#2)

The data API hands out an **Account**'s **Transactions** and **Balances** as a change feed. Each response carries a **Change Cursor**. A **Client** that reads on from each cursor sees every change once: a new **Transaction**, a new **Revision** or **Transaction Status** of one it has already seen, or a new **Balance**. Paths follow ownership: `/v1/accounts`, then `/v1/accounts/{id}/transactions` and `/v1/accounts/{id}/balances`, and a card's `/v1/accounts/{id}/statements` ([ADR 0017](0017-statements-handed-out-net-balance-left-to-clients.md)), with `?cursor=`. A **Grant** covers **Accounts** one by one, so a per-**Account** feed is what a **Client** can be refused or allowed. Its 404 never says whether an **Account** outside the **Grant** exists.

The order is the time a repository writes the item, not any time the institution or the sync reports. A **Revision**'s `recordedAt` is the sync's start, and a **Challenge** can hold the sync for ten minutes before it writes. Each **Transaction**, **Balance** and **Statement** item carries `GSI2PK = USER#<user>#ACCOUNT#<account>#TRANSACTION` (or `#BALANCE`, `#STATEMENT`) and `GSI2SK = <written at, ISO>#<Transaction ID, Balance recordedAt or Statement ID>`. Writing a **Transaction** again moves it in the index. A **Client** that has passed its old place meets it again at the new one, with every **Revision** on the item. GSI2's partition key holds the **User**, so the index never spans **Users**.

The cursor is base64url of the **Account** ID, the kind (`transactions`, `balances` or `statements`) and that sort key. A cursor sent to another **Account**'s feed, or to the other kind, is refused with 400 rather than read as a position there, where it would skip changes. It is opaque to **Clients** so its form can change, but an old cursor must keep working once **Clients** hold it. Changing the format means accepting both forms.

## Settled changes only

A **Client** is given only changes written at least 60 seconds before its request. Without that margin, a change stamped at T but readable only after a **Client** has already passed T would never be seen: GSIs are eventually consistent, and a write is stamped a moment before it lands. Every write stamps itself just before its own put, so 60 seconds covers one write's latency and GSI2's lag, not a whole sync. The cost is that a **Client** sees a change a minute late.

This rests on a sync writing nothing once past its deadline. A run that times out goes on in the background until Lambda freezes it, and a put stamped before a freeze could land when the environment thaws, minutes later and behind cursors already given out. What keeps it true: the sync aborts its signal at the deadline, and checks it before every write: each **Account**, each **Transaction** and **Statement** within a save, and each **Balance**. At most the one put already sent can land after the deadline, and it was stamped a moment before it was sent.

## Considered Options

- **One feed per Grant, across Accounts.** Fewer calls, but it needs an index keyed by **Grant** or **User** whose result is then filtered by the **Grant**'s **Accounts**, and a **Grant** that lists **Accounts** would page past others' changes.
- **A sequence number per User.** It gives an exact order with no margin, but every write in a sync would contend on one counter item.
- **DynamoDB Streams into a change log.** It is exact too, but it is another moving part, and its ordering holds only within a shard.
- **An LSI, readable with a consistent read.** It cannot be added to an existing table, and it caps each **User**'s partition at 10 GB.

## Consequences

- A **Transaction** changed twice before a **Client** reads is given once, in its latest state. Nothing is lost, because the item holds every **Revision**.
- Items written before GSI2 existed carry no GSI2 key and never appear in a feed. No backfill is built: `prod` held no data when GSI2 was added, and `dev`'s data can be deleted and synced again. Once `prod` holds data, a change to GSI2's keys needs a backfill.
- A rerun of a sync that rewrites a **Balance** under the same recording time gives it again with the same contents.
- From the moment the **User** starts deleting a **Connection**, its **Accounts** leave `/v1/accounts` and their feeds answer 404, though the run in the background deletes their items later ([ADR 0010](0010-a-connection-is-deleted-in-the-background.md)). Each read of a feed costs one more read, of the **Connection**.
