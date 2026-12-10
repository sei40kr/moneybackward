# MoneyBackward

MoneyBackward signs in to banks, card issuers and other financial institutions on a **User**'s behalf, collects their accounts' data as-is, and hands it to apps the **User** authorizes. Categorizing and budgeting happen in those apps, not here.

## Language

**User**:
A person who signs in to MoneyBackward and owns **Connections**. Only an administrator creates one. The UI calls it アカウント.
_Avoid_: Account (that word means **Account** below), member

**Connection**:
One set of login credentials at one financial institution, owned by a **User**. A **User** may hold several **Connections** at the same institution, one per login ID. UI label: 接続.
_Avoid_: Link, login, institution

**Account**:
A bank account, card, brokerage account or e-money balance that MoneyBackward finds under a **Connection**. UI label: 口座, or カード for a card.
_Avoid_: Wallet, asset; アカウント (that is the **User**)

**Challenge**:
A step an institution demands partway through a sync that only the **User** can answer, such as a one-time password or a CAPTCHA. It expires; an unanswered one ends that sync, and the next scheduled sync tries again.
_Avoid_: 2FA, verification, prompt

**Paused**:
A **Connection** whose scheduled syncs have stopped because only the **User** can fix what failed: the institution rejected its credentials, or showed a page after login that needs the **User**'s own consent. Updating the credentials, or a manual sync that succeeds, resumes it. Other failures never pause a **Connection**.
_Avoid_: Disabled, suspended, locked

## App integration

App integration (連携) means handing data out to apps. Taking data in from an institution is a sync, never 連携.

None of it is built yet: it waits on the Client API (#2). The terms below describe it as designed.

**Client**:
An app registered by a **User** to read their data, such as a household-budget app. Only the **User** who registered it can authorize it.
_Avoid_: App (in code), integration, consumer

**Grant**:
A **User**'s standing permission for one **Client** to read a chosen set of **Accounts** within a set of **Scopes**, optionally covering **Accounts** found later. The **User** can revoke it. Not the OAuth "authorization grant" used to exchange a code for a token. UI label: 連携中のアプリ.
_Avoid_: Consent, authorization, link

**Scope**:
One kind of data a **Grant** lets a **Client** read: accounts, balance history, transactions, or connection status. A **User** accepts the scopes a **Client** asks for together or not at all.
_Avoid_: Permission, right

## Transactions

**Transaction**:
One movement of money in an **Account**, as the institution reports it. It keeps one identity while the institution revises it, and has a usage date and, once known, a posting date. UI label: 明細.
_Avoid_: Entry, record, line item

**Transaction Status**:
Where a **Transaction** stands at the institution: Pending (速報), Posted (確定) or Cancelled (取消).
_Avoid_: State, provisional, confirmed

**Revision**:
One version of a **Transaction**'s contents. A sync that finds the contents changed adds a new **Revision**; earlier ones are kept. UI label: 版.
_Avoid_: History entry, snapshot, version

## Card payments

**Statement**:
The amount a card issuer bills for one billing period, with the **Transactions** it covers. UI label: 請求.
_Avoid_: Bill, invoice

**Card Payment**:
A **Transaction** in a bank **Account** that pays a card's **Statement**. UI label: カード引き落とし.
_Avoid_: Card withdrawal, debit

**Offset**:
The match between a **Card Payment** and the **Statement** it pays. An offset **Card Payment** does not count as spending, because the card's own **Transactions** already do; one without an **Offset** yet still counts. UI label: 相殺.
_Avoid_: Reconciliation, netting
