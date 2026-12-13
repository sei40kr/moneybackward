# Tokens are opaque, stored by hash in the User's partition, and rotate in families

Status: deferred with the Client API (#2)

The token endpoint issues random, opaque **Access Tokens** and **Refresh Tokens**, not JWTs, and stores only their SHA-256. Each is 256 random bits, so a fast hash is enough. Like everything else, a token's item sits in the partition of the **User** who gave the **Grant** ([ADR 0005](0005-one-table-one-partition-per-user.md)). A token request or an API call has to find that partition from what the **Client** sends:

- **A code exchange or refresh** finds it from the client_id, which the **Client** sends to authenticate anyway. GSI1 gives the **Client**, and the **Client** gives its **User**.
- **An Access Token** carries its client_id in the clear, as `mba_<client_id>.<random>`. The data API finds the **User** the same way, then reads the token's item by its hash with a consistent read. The client_id is public, so putting it in the token gives nothing away. A **Client** must still treat the token as opaque.
- **A Refresh Token** is `mbr_<random>`. The prefixes make a leaked token easy to recognize, as `cs_` does for a **Client Secret**.

Every use of an **Access Token** reads the **Grant** again. The token is good only while its **Token Family**'s item exists and the **Grant** it names still exists. Its **Scopes** are those it was issued with, within the **Grant**'s **Scopes** at that moment. Revoking the **Grant** (story 14) therefore cuts access at once, with no token list to walk. The cost is three reads in the **User**'s partition on each call, besides the **Client**'s lookup.

## Token Families and reuse

Redeeming an **Authorization Code** starts a **Token Family**. Each refresh is one transaction that marks the presented **Refresh Token** used, writes the next pair, and pushes the family's expiry out by 30 days. It is conditioned on the token being unused and the family existing. Presenting a used **Refresh Token** deletes the family's item, which ends every token issued from it, whoever holds them (RFC 9700 §4.14).

An **Authorization Code** is handled the same way. Redeeming it marks the item with `redeemedAt` and the family it started, rather than deleting it as [ADR 0011](0011-authorization-requests-kept-in-the-client-owners-partition.md) first planned. A second use finds the mark, is refused, and revokes that family (RFC 6749 §4.1.2). Used tokens and codes stay until their TTL so that a reuse is still recognized.

## Considered Options

- **JWT Access Tokens.** The data API could check one without reading the table, but revoking a **Grant** would only take effect when the token expired, or would need a deny list that is read on every call anyway.
- **Tokens in a partition of their own, `TOKEN#<hash>`.** One read per call instead of a GSI lookup first, but it breaks the one rule every other item follows: each item lives in its **User**'s partition.
- **Finding an Access Token through GSI1 by its hash.** It keeps the partition rule without a client_id in the token, but GSI reads are eventually consistent. A token used the instant it is issued could be missed.

## Consequences

- Two uses of one code or **Refresh Token** sent at once, such as a network retry, issue tokens to at most one of them. Each use is one transaction conditioned on the item being unused. DynamoDB cancels the loser with a failed condition, or with `TransactionConflict` while the winner's transaction still holds the item; either way the loser is refused. A lost refresh revokes the family. A lost code exchange revokes the family the winner started, if that family is already written when it looks; otherwise only the loser is refused, and a later reuse of the code revokes it. A revocation retries while a transaction holds the family's item and, if it never lands, fails the request rather than issue anything. RFC 9700 accepts revoking on a retry, and the **Client** recovers by asking the **User** again.
- The token and revocation endpoints, their metadata and the data API answer CORS from any origin, so a **Client** that runs in a browser can call them. `*` is safe because nothing here reads a cookie: a credential travels in the request itself, never as something the browser adds, so another site's page can send only what it already holds. No answer allows credentials. Every answer exposes `WWW-Authenticate`, as a 401 to a request with no token has no body and its challenge is all the **Client** can read. `/authorize` answers no CORS, as a browser navigates to it.
- Access Tokens last 15 minutes. A Refresh Token lasts 30 days from its own issue, so only a **Client** idle that long has to ask the **User** again.
- Revoking a **Grant** deletes it and its `GRANT_CLIENT#` guard in one transaction, which is what ends its tokens, then deletes its **Token Families**, found by a query of the **User**'s families. A code exchange checks in its own transaction that the **Grant** still exists, so one that read the **Grant** just before the revocation issues nothing, and nothing of the **Grant** is left. A **User**'s families are few, and each expires within 30 days of its last refresh, so the query stays small.
- Deleting a **Client** revokes its **Grant** the same way, rather than being refused while one exists: the **User** deleting it means they want it gone, and refusing would only send them to 取り消す first. The **Client** is deleted before the **Grant**. A consent checks in its transaction that the **Client** still exists, and a token request finds no **Client** to authenticate, so nothing new is given or issued while the **Grant** goes. A deletion that stops between the two leaves a **Grant** no token can use; 連携中のアプリ lists it as 削除されたアプリ, so the **User** can revoke it.
- The revocation endpoint (RFC 7009) takes the same **Client** authentication as the token endpoint. A **Refresh Token** takes its family with it; an **Access Token** goes alone. A token that is unknown or another **Client**'s is answered 200 like any other, so a **Client** learns nothing of tokens it does not hold.
