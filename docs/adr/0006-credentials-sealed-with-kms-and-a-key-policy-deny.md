# Credentials are sealed with a KMS data key, and the key policy lets only the sync open them

A **Connection**'s **Credentials** are stored with envelope encryption. For each **Connection**, the **Screen API** asks KMS for a fresh data key and encrypts the **Credentials** locally with AES-256-GCM. It stores the ciphertext and the encrypted data key in the **Connection**'s `CREDENTIALS` item, written in the same transaction as the **Connection**. The data key is bound to its owner by the KMS encryption context (`userId`, `connectionId`), so a sealed item copied to another **Connection** does not open. There is one customer-managed key per stage.

The key policy explicitly denies `kms:Decrypt` to every principal but the sync Lambda's role, named by a condition on `aws:PrincipalArn`, and denies `kms:ReEncryptFrom` to every principal. A second statement allows that role `kms:Decrypt` only with an encryption context of exactly `userId` and `connectionId`. An explicit deny wins over any allow, so the **Credentials** stay closed even when an IAM policy grants too much, such as an administrator's `kms:*` on `*` or a later grant written in error. The **Screen API**'s role may only call `GenerateDataKey`: it seals and can never open. `ReEncryptFrom` is denied as well, because re-encrypting a data key under a key the caller controls would amount to decrypting it.

## Considered Options

- **Encrypt directly with KMS** (`Encrypt` and `Decrypt` on the **Credentials**): simpler, but the plaintext would travel to KMS and the payload would be capped at 4 KB. Envelope encryption keeps the plaintext inside the Lambda and the ciphertext in the table.
- **Rely on IAM alone**: grant `Decrypt` only to the sync role and grant it to no one else. A single over-broad policy anywhere in the account would then open every **User**'s **Credentials**.
- **Secrets Manager, one secret per Connection**: it costs more for each **Connection**, and the secret's own resource policy would need the same deny anyway.

## The AppSync data source can read the whole table

The read-only DynamoDB data source that serves `accounts` and `transactions` has a role that can read every item in the table, including other **Users**' partitions and the `CREDENTIALS` items. Only AppSync can assume that role, and only the deployed resolver code runs with it. That code builds the partition key from the caller's Cognito `sub` alone ([ADR 0005](0005-one-table-one-partition-per-user.md)), and a smoke test checks that one **User** cannot see another's **Accounts** or **Transactions**. Even a resolver bug that read a `CREDENTIALS` item would expose only ciphertext, which nothing outside the sync can decrypt.

The **Screen API**'s Lambda role can likewise `Query` the whole table, to list **Connections**. It builds the partition key from the caller's `sub` alone, and the smoke tests check that one **User** cannot see or sync another's **Connections**.

`dynamodb:LeadingKeys` cannot narrow either role further. That condition needs a caller identity for each **User**, such as Cognito identity pool credentials, while AppSync and the Lambda call DynamoDB with one role for every request.

## Consequences

- Granting `Decrypt` to another role through IAM opens nothing, because the deny overrides it; only an edit to the key policy can.
- No principal but the sync can decrypt any **Credentials**, including an administrator investigating a problem.
- Whoever can assume the sync role, pass it to another resource or change the sync function's code can decrypt as the sync does, so those permissions must stay as narrow as `Decrypt` itself.
- The **Screen API** can start a sync of any `{userId, connectionId}` it names, directly or through a schedule it creates, but what the sync decrypts goes only to the **Institution**'s sign-in, never back to the caller. The role it passes to EventBridge Scheduler may only invoke the sync.
- Each added **Connection** makes one `GenerateDataKey` call.
- The HMAC key an **Account** is found again by ([ADR 0005](0005-one-table-one-partition-per-user.md)) has a key policy of the same shape: only the sync's role may call `GenerateMac`, and nobody `VerifyMac`.
