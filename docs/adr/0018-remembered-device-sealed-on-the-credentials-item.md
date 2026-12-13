# A Connection's Remembered Device is sealed to its Credentials, on their item, and only the sync seals it

三菱UFJ銀行 and 三井住友銀行 ask for approval in their own app at every sign-in from a browser they do not know, so a daily sync would need the **User**'s phone every day. A sync now keeps the **Institution**'s browser state (Playwright's `storageState`: its cookies and local storage) from one sign-in to the next, as the **Connection**'s **Remembered Device**. A **Scraper** gets the one kept last time and keeps a new one once it has signed in, before it reads, so a sync that fails while reading still keeps it. Whether a remembered device spares these banks' approval is not known until it is tried on dev.

## What is stored, and why it is as secret as the Credentials

The cookies an **Institution** sets on a browser it trusts, and any live session cookie, let whoever holds them act as that browser: at best they skip the **Institution**'s second factor, at worst they are signed in already. So a **Remembered Device** is sealed as **Credentials** are ([ADR 0006](0006-credentials-sealed-with-kms-and-a-key-policy-deny.md)): a fresh data key from the same KMS key, AES-256-GCM, bound to `userId` and `connectionId`. Its encryption context adds `purpose: rememberedDevice`, so neither opens as the other, and `credentials`: a hash of the encrypted data key of the **Credentials** it was kept with, so it opens beside those alone. It never reaches a log, an error, a response, the **Screen API** or a **Client**.

The key policy keeps `Decrypt` to the sync's role, as for **Credentials**. It also denies `GenerateDataKey*`, `Encrypt` and `ReEncryptTo` under a context with a `purpose` to every other principal, and IAM lets the sync's role make a data key under that context alone, never one for **Credentials**. So only a device the sync sealed for these **Connection** and **Credentials** opens. Whoever can write the table could still put back one the sync sealed earlier for them; the sync would sign in from a device it kept before.

## Where it is stored, and when it is dropped

It is a `rememberedDevice` attribute of the **Connection**'s `CREDENTIALS` item. Replacing the **Credentials** puts a new item, and deleting the **Connection** deletes it, so both drop the device: a device kept for one login is stale for another. The sync writes it, or removes it, in a transaction that holds only while its run holds the **Connection**'s sync lease, unexpired, and the **Credentials** are still those it opened. **Credentials** cannot be replaced until a lease lapses, so a run left behind past its deadline keeps nothing on new ones.

The sync drops the device when a sign-in it started from one fails before the **Scraper** signs in, as `siteChanged`, as `internalError` or by throwing: a stale session can lead an **Institution** to a page the **Scraper** does not know, and keeping it would fail every sync until the **User** replaced the **Credentials**. Rejected **Credentials**, a page that needs the **User**'s consent, a **Challenge** left unanswered and an **Institution** that is down are no fault of the device, which stays. A device that cannot be read or opened is not used either; the next sign-in keeps a new one.

The item stays within DynamoDB's 400 KB. On 2026-12-12 the six supported **Institutions**' sign-in pages left between 27 bytes and 8 KB of `storageState` before signing in (measured: 三井住友カード 27 B, モバイルSuica 0.5 KB, PayPayカード 3.8 KB, 三井住友銀行 3.9 KB, 三菱UFJ銀行 5.6 KB, エポスカード 7.9 KB). A device over 256 KiB is not kept, and the one before it stays.

## Considered Options

- **An item of its own**: only the sync would write it, but a late write could leave it behind a deleted **Connection**, and replacing **Credentials** and deleting a **Connection** would each have to delete it.
- **A key of its own**: a second key and policy to keep in step, for the separation the encryption context already gives.
- **Return the device from `scrape`**: a **Scraper** that throws while reading would lose the device it signed in with.

## Consequences

- Recalling the device costs a `GetItem` and a `Decrypt` at the start of each sync that has one. Keeping one costs a `GetItem`, a `GenerateDataKey` and a two-item `TransactWriteItems`; dropping one, the transaction alone.
- Anything that can read the `CREDENTIALS` item reads a larger one; only the sync and the smoke tests do.
- Whoever can act as the sync's role can sign in as each **Connection**'s browser, as it can open their **Credentials** already.
