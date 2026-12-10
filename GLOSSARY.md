# MoneyBackward

MoneyBackward signs in to banks, card issuers and other financial institutions on a **User**'s behalf, collects their accounts' data as-is, and hands it to apps the **User** authorizes. Categorizing and budgeting happen in those apps, not here.

## Language

**User**:
A person who signs in to MoneyBackward and owns **Connections**. Only an administrator creates one. The UI calls it アカウント.
_Avoid_: Account (that word means **Account** below), member

**Institution**:
A bank, card issuer or e-money service MoneyBackward can sign in to. Each one MoneyBackward supports is listed in advance, whether or not any **User** connects to it. UI label: 金融機関.
_Avoid_: Provider, service, bank (for all of them)

**Connection**:
One set of login credentials at one **Institution**, owned by a **User**. A **User** may hold several **Connections** at the same **Institution**, one per login ID. UI label: 接続.
_Avoid_: Link, login, institution

**Account**:
A bank account, card or e-money balance that MoneyBackward finds under a **Connection**. UI label: 口座, or カード for a card.
_Avoid_: Wallet, asset; アカウント (that is the **User**)

**Balance**:
The amount an institution reports an **Account** holding at one sync. Every successful sync records one, changed or not, so the history also shows when each amount was last confirmed. An amount owed, such as a card's unpaid uses, is negative. UI label: 残高.
_Avoid_: Snapshot, total

**Challenge**:
A step an institution demands partway through a sync that only the **User** can answer, such as a one-time password or a CAPTCHA. It expires; an unanswered one ends that sync, and the next scheduled sync tries again.
_Avoid_: 2FA, verification, prompt

**Paused**:
A **Connection** whose scheduled syncs have stopped because only the **User** can fix what failed: the institution rejected its credentials, or showed a page after login that needs the **User**'s own consent. Updating the credentials resumes it, and so does a manual sync that succeeds or gets past login to a **Challenge**. Other failures never pause a **Connection**.
_Avoid_: Disabled, suspended, locked

## App integration

App integration (連携) means handing data out to apps. Taking data in from an institution is a sync, never 連携.

None of it is built yet: it waits on the Client API (#2). The terms below describe it as designed.

**Client**:
An app registered by a **User** to read their data, such as a household-budget app. Only the **User** who registered it can authorize it.
_Avoid_: App (in code), integration, consumer

**Grant**:
A **User**'s standing permission for one **Client** to read **Accounts** within a set of **Scopes**: either every **Account** of the **User**, including those found later, or a list of **Accounts** fixed when it was given. The **User** can revoke it. Not the OAuth "authorization grant" used to exchange a code for a token. UI label: 連携中のアプリ.
_Avoid_: Consent, authorization, link

**Scope**:
One kind of data a **Grant** lets a **Client** read: accounts, balance history, transactions, or connection status. Connection status covers each **Connection** that holds an **Account** the **Grant** covers. A **User** accepts the scopes a **Client** asks for together or not at all.
_Avoid_: Permission, right

## Transactions

**Transaction**:
One movement of money in an **Account**, as the institution reports it. It keeps one identity while the institution revises it, as long as MoneyBackward can match it; one that cannot be matched is recorded as the old one cancelled and a new one added, which shows the same money. UI label: 明細.
_Avoid_: Entry, record, line item

**Transaction Status**:
Where a **Transaction** stands at the institution now: Pending (速報), Posted (確定) or Cancelled (取消). Only a Posted one has a posting date, once the institution shows it. The **Transaction** holds its current status; a **Revision** does not record it. A Pending **Transaction** that a sync no longer finds among the usage dates it read becomes Cancelled.
_Avoid_: State, provisional, confirmed

**Transaction Line**:
One row of an **Account**'s transaction list as a sync reads it: amount, usage date, description and **Transaction Status**. A sync never stores a line as it is; each becomes a new **Transaction** or updates the one it is a **Presumed Match** for.
_Avoid_: Row, entry, raw transaction

**Revision**:
One version of a **Transaction**'s contents: amount, usage date and description. A sync that finds them changed adds a new **Revision**; earlier ones are kept. A change of **Transaction Status** alone adds none. UI label: 版.
_Avoid_: History entry, snapshot, version

**Presumed Match**:
The **Transaction** MoneyBackward presumes a **Transaction Line** to be: one in the same **Account** with the same usage date and amount, paired oldest first. It is a guess and can be wrong. A **Transaction Line** whose amount changed matches nothing and becomes a new **Transaction**.
_Avoid_: Match, identity, dedupe

## Card payments

**Statement**:
What a card issuer bills a card **Account** for one billing period: the amount and the day it is debited. It is not a **Transaction** and never counts as spending; the card's **Transactions** are the individual uses it covers. It exists only as the clue for finding an **Offset**. UI label: 請求.
_Avoid_: Bill, invoice

**Offset**:
The match between a **Transaction** in a bank **Account** and the card **Statement** it pays. The **Transaction** is an ordinary one; only the **Offset** says it pays a card. An offset **Transaction** does not count as spending, because the card's own **Transactions** already do. UI label: 相殺; the UI calls such a **Transaction** カード引き落とし.
_Avoid_: Card payment (as a kind of **Transaction**), reconciliation, netting
