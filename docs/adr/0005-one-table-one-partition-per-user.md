# One DynamoDB table, and every item lives in its User's partition

All data goes in one DynamoDB table per stage, and every item's partition key is `USER#<userId>`. The **Screen API**'s AppSync JS resolvers, which apply no rules, can then restrict a query to the caller by building the key from the Cognito user ID alone; no access pattern can reach another **User**'s items. One lookup crosses **Users**, through a sparse index, `GSI1`: one **Transaction** by its ID, which a screen opens from its address. The index is keyed by the ID alone, so the reader checks that the item's partition is the caller's, and that a **Transaction** belongs to the **Account** asked for; no AppSync JS resolver reads it.

## Consequences

- A Transaction's sort key holds its usage date. That is safe because a **Presumed Match** pairs only lines with the same usage date and amount, so a **Transaction** keeps the usage date it was first read with.
- Any new lookup that must span **Users** needs its own index and a review of what it exposes.
- The server mints every ID, so no key holds data. A request ID from a client only makes a request idempotent, through a `REQUEST#` item the table's TTL deletes after a day.
- A `REQUEST#` item whose **Connection** is gone counts as never sent: the next send of the request adds a new **Connection** and replaces the item. Deleting a **Connection** deletes its `REQUEST#` items with it, found by the `id` of the **Connection** they name.
- An **Account** is found again by an HMAC of the **Institution**'s own key for it, often an account number, never by an ID derived from the key and never by a plain hash, which a 7-digit number would give up in seconds. The HMAC key is a KMS key that never leaves KMS; its key policy lets only the sync generate MACs and denies `VerifyMac` to every principal, as the **Credentials** key does for `Decrypt` ([ADR 0006](0006-credentials-sealed-with-kms-and-a-key-policy-deny.md)). It is never rotated, since new key material would give every **Account** a new ID.
- Deferred with the Client API (#2): a **Grant** is keyed by its own ID, so the key no longer keeps one **Grant** per **Client**. Creating a **Grant** (story 12) must write a guard item `GRANT_CLIENT#{clientId}` with `attribute_not_exists` in the same transaction, so one **User** holds at most one **Grant** for each **Client**.
