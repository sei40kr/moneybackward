# Authorization Requests are kept in the Client owner's partition

Status: deferred with the Client API (#2)

The authorization endpoint checks a **Client**'s request, stores it, and sends the **User** to the consent screen with only its ID in the address. The request is an item in the partition of the **User** who registered the **Client** (ADR 0005), keyed by 128 random bits in base64url and readable for 10 minutes. Only that **User** may grant the **Client**, and the **Screen API** reads the caller's partition alone, so another signed-in **User** who opens the address finds nothing; no ownership check has to be remembered. The ID is random rather than a ULID because it sits in a URL and must not be guessable or carry a timestamp.

- PKCE is required, by S256 only, for confidential and public **Clients** alike. plain, or no challenge, would let a stolen code be redeemed by whoever stole it.
- A request that sends no `scope` asks for every **Scope**, all of them reads, rather than being refused with invalid_scope. OAuth 2.1 allows either; many **Clients** leave `scope` out, and while every **Scope** is a read the **User** already sees on the consent screen, filling it in costs nothing and spares them a failed sign-in. A `scope` that is sent but names anything else is still refused. Every **Scope** includes one added later, such as card statements ([ADR 0017](0017-statements-handed-out-net-balance-left-to-clients.md)), so a **Client** that sends none asks for it too.
- Every authorization response, a code, an error or a denial, carries `iss`, the client-api base URL (RFC 9207), so a Client that talks to more than one authorization server can tell which one answered and is not mixed up by another. The authorization server's metadata publishes `authorization_response_iss_parameter_supported`.
- On http over 127.0.0.1 or [::1], a Redirect URI matches a registered one on any port, as a native app listens on whatever port its system gives it (RFC 8252 §7.3). localhost gets no such leeway: a name can resolve somewhere other than the loopback interface (RFC 8252 §8.3), so it must match exactly.
- Consenting is one transaction: it deletes the request on condition it exists, so it is answered at most once; writes the **Grant**, guarded by a `GRANT_CLIENT#` item so a **User** holds one per **Client**; and stores the **Authorization Code**. The code is 256 random bits, stored by its SHA-256 in the **User**'s partition and kept 60 seconds. The token endpoint finds it from the token request: client_id, through GSI1, gives the **Client** and its **User**, and the code's hash gives the item. It redeems the code once by marking it on condition, not by deleting it, so a reuse is recognized ([ADR 0012](0012-opaque-tokens-by-hash-in-the-users-partition.md)).

## Considered Options

- **The request in the consent screen's address**, signed. Nothing to store, but the address grows with every parameter, and answering it once would still need a stored record of answered requests.
- **The request in a partition of its own, `AUTHORIZATION_REQUEST#{id}`.** Any signed-in **User** who got the address could read it unless every reader checked the owner.

## Consequences

- A **Grant** that lists **Accounts** keeps their IDs as they were. An **Account** deleted later (story 9) leaves its ID behind, and readers skip an ID with no **Account**. That is safe because an **Account** ID is a ULID minted when a sync first finds the **Account**, never reused and never derived from its data, so a stale ID can never come to mean another **Account**.
- DynamoDB's TTL deletes an expired request or code only some time after `deleteAfter`, so every reader checks `expiresAt` itself.
