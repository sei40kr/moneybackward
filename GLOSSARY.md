# MoneyBackward

MoneyBackward signs in to banks, card issuers and other financial institutions on a **User**'s behalf, collects their accounts' data as-is, and hands it to apps the **User** authorizes. Categorizing and budgeting happen in those apps, not here.

## Language

**User**:
A person who signs in to MoneyBackward and owns **Connections**. Only an administrator creates one. The UI calls it アカウント.
_Avoid_: Account (that word means **Account** below), member

**Session**:
One sign-in of a **User** on a device, as Cognito tracks it, from signing in until it is logged out or its refresh token expires. The **User** can log out any of their **Sessions** from another device; signing out on a device ends its own. UI label: ログイン中の端末, one row of which is a 端末.
_Avoid_: Device (that is what holds it), login, token

**Institution**:
A bank, card issuer or e-money service MoneyBackward can sign in to. Each one MoneyBackward supports is listed in advance, whether or not any **User** connects to it. UI label: 金融機関.
_Avoid_: Provider, service, bank (for all of them)

**Brand Color**:
The one color each **Institution** is given, shown where its logo would be, since MoneyBackward shows no logos. Every **Institution** has one. UI label: イメージカラー.
_Avoid_: Logo color, theme color

**Connection**:
One set of login credentials at one **Institution**, owned by a **User**. A **User** may hold several **Connections** at the same **Institution**, one per login ID. UI label: 接続.
_Avoid_: Link, login, institution

**Sign-in Method**:
One way an **Institution**'s sign-in identifies the **User**, such as a branch and account number or a contract number, with the **Credential Fields** it asks for. An **Institution** offers one or more; two may share a field, such as the password. UI label: ログイン方法.
_Avoid_: Login type, auth method

**Credential Field**:
One item a **Sign-in Method** asks for, such as a login ID or a password. Every one is required.
_Avoid_: Credential type, login field

**Credentials**:
What a **Connection** signs in with: the **Sign-in Method** the **User** chose, and a value for each of its **Credential Fields**. New ones replace them whole, method included. They are stored encrypted so that only a sync can read them, and once stored they are never shown again. UI label: ログイン情報.
_Avoid_: Password (for all of them), secrets, login

**Remembered Device**:
What an **Institution**'s site left in MoneyBackward's browser at a **Connection**'s last sign-in, so that the **Institution** recognizes the next sync as a device it has seen, as a person's browser is when they tick この端末を記憶させる. It is as secret as the **Credentials** and kept with them: new **Credentials** or the **Connection**'s deletion drop it, and so does a sign-in from it that fails in a way it may have caused. It is never shown to the **User**.
_Avoid_: Browser state, cookies, storage state, Session (that is a **User**'s sign-in)

**Account**:
A bank account, card or e-money balance that MoneyBackward finds under a **Connection**. UI label: 口座, or カード for a card.
_Avoid_: Wallet, asset; アカウント (that is the **User**)

**Balance**:
The amount an institution reports an **Account** holding at one sync. Every successful sync records one, changed or not, so the history also shows when each amount was last confirmed. An amount owed, such as a card's unpaid uses, is negative. UI label: 残高.
_Avoid_: Snapshot, total

**Challenge**:
A step an institution demands partway through a sync that only the **User** can answer: a one-time password (ワンタイムパスワード), a CAPTCHA (画像認証), a **Question** or an **Approval**, with any hint the institution shows beside it. The sync waits for the answer through the **Answer Window**. The **User** answers it once, or skips it (今回はスキップ); one skipped, answered wrongly or left unanswered ends that sync, and the next scheduled sync tries again.
_Avoid_: 2FA, verification, prompt

**Question**:
A **Challenge** the institution asks that only the **User** can answer from what they hold or know: the security code on the back of a card, the numbers at given cells of a confirmation-number card (確認番号表), or a secret question (合言葉). The **User** is shown the institution's own words, word for word, and answers in free text. The answer is used for that one sign-in and never stored. UI label: 質問への回答.

**Approval**:
A **Challenge** the **User** answers in the institution's own app: they approve the sign-in there, by scanning the QR code the institution shows or from a notification the app receives, then tell MoneyBackward 「承認しました」. Where a QR code expires, the sync shows the institution's new one in its place, under the same **Challenge**. UI label: ログイン承認.
_Avoid_: Push, app authentication, QR login

**Unsupported Challenge**:
A **Challenge** an institution demands that MoneyBackward cannot put to the **User**, such as a puzzle whose piece must be dragged into place. The sync ends without asking, and the next scheduled sync tries again, since the institution may not demand it every time. UI label: 未対応の追加認証.
_Avoid_: Bot check, block

**Answer Window**:
How long a sync waits for the **User** to answer a **Challenge**: 10 minutes from when it is raised, or less when the sync must stop sooner to go on with the answer. UI label: 入力期限.
_Avoid_: Timeout, TTL

**Paused**:
A **Connection** whose scheduled syncs have stopped because only the **User** can fix what failed: the institution rejected its credentials, or showed a page after login that needs the **User**'s own consent. Updating the credentials resumes it, and so does a manual sync that succeeds or gets past login to a **Challenge**. A manual sync waits until rejected credentials are updated, since signing in with them again can lock the login. Other failures never pause a **Connection**.
_Avoid_: Disabled, suspended, locked

**Deleting**:
A **Connection** the **User** deleted, while a run in the background deletes it and everything under it. Nothing of it syncs or changes meanwhile. If the run gives up, the deletion has failed, and the **User** can delete it again. UI labels: 削除中, 削除に失敗.
_Avoid_: Removed, archived, soft-deleted

**Notification**:
What MoneyBackward tells a **User** outside the app when a **Connection** needs them: a **Challenge** to answer, a sync that failed in a way they must fix or that will not pass on its own, or a deletion that failed. A failure is told once until a sync succeeds or the **User** replaces the **Credentials**, whatever other failures come between; success and recovery are never told. It goes by Web Push to each **Push Subscription** and by email, unless the **User** turned email off. UI label: 通知.
_Avoid_: Alert, message, push (for all of them)

**Push Subscription**:
One device's Web Push: the address its browser gave for reaching it, held for the **User** who turned it on there, at most 10 per **User**. Turning it off, signing out, or the push service dropping it removes it. UI label: Web Push(この端末).
_Avoid_: Device token, registration, endpoint

**Sync Time**:
The time of day, on Japan time, a **Connection**'s schedule starts a sync every day. It is automatic, a minute from 06:00 to 06:59 that each **Connection** keeps so they do not all start at once, or a time the **User** chooses. A manual sync (今すぐ取得, or 再取得 after a failure) runs besides it. UI label: 取得時刻.
_Avoid_: Schedule (that is the AWS resource), cron, interval

## App integration

App integration (連携) means handing data out to apps. Taking data in from an institution is a sync, never 連携.

None of it is built yet: it waits on the Client API (#2). The terms below describe it as designed.

**Client**:
An app registered by a **User** to read their data, such as a household-budget app. Only the **User** who registered it can authorize it. It is confidential (機密), running on a server and holding a **Client Secret**, or public (公開(PKCE)), such as a phone app or an SPA, proving itself with PKCE alone. Its kind never changes. UI label: クライアント.
_Avoid_: App (in code), integration, consumer

**Client Secret**:
What a confidential **Client** proves itself with besides its client_id. MoneyBackward makes it at registration and shows it to the **User** once; only its hash is stored, so it is never shown again. UI label: クライアントシークレット.
_Avoid_: Password, API key, token

**Redirect URI**:
Where a **Client** has the **User** sent back after authorizing it. A **Client** registers each one, and an **Authorization Request** must name one of them exactly, except that over http on 127.0.0.1 or [::1] any port matches. UI label: リダイレクトURI.
_Avoid_: Callback URL, return URL

**Grant**:
A **User**'s standing permission for one **Client** to read **Accounts** within a set of **Scopes**: either every **Account** of the **User**, including those found later, or a list of **Accounts** fixed when it was given. A **User** holds at most one for each **Client**; consenting again replaces its **Scopes** and **Accounts**. The **User** can revoke it (取り消す), which ends every token issued under it at once; deleting its **Client** revokes it too. Not the OAuth "authorization grant" used to exchange a code for a token. UI label: 連携中のアプリ.
_Avoid_: Consent, authorization, link

**Authorization Request**:
A **Client**'s request for a **Grant**, checked and kept for 10 minutes while the **User** who registered the **Client** answers it on the consent screen, by giving the **Grant** or denying it. It is answered at most once, and no other **User** can see it. UI label: 連携の依頼.
_Avoid_: Consent request, pending grant, authorization (alone)

**Authorization Code**:
What a **Client** is sent back with when the **User** gives a **Grant**: a one-time value it exchanges for tokens within a minute, proving with PKCE that it made the **Authorization Request**. MoneyBackward keeps only its hash.
_Avoid_: Token, grant code, auth code

**Access Token**:
What a **Client** reads the **User**'s data with, sent as a Bearer token. It lasts 15 minutes and, on every use, reads only what its **Grant** allows at that moment. MoneyBackward keeps only its hash.
_Avoid_: API key, session, JWT

**Refresh Token**:
What a **Client** exchanges for a new **Access Token** and a new **Refresh Token**. Each can be used once. Presenting one a second time revokes its **Token Family**. MoneyBackward keeps only its hash.
_Avoid_: Long-lived token, offline token

**Token Family**:
Every **Access Token** and **Refresh Token** issued from one **Authorization Code**, through every refresh after it. Reusing the code or a spent **Refresh Token** revokes the whole family at once.
_Avoid_: Session, token chain, lineage

**Change Cursor**:
Where a **Client** stands in an **Account**'s changes: an opaque value each page of **Transactions**, **Balances** or **Statements** returns, from which the next read resumes. A **Client** that always reads on from it sees every change once, a revised **Transaction** and a removed **Statement** included.
_Avoid_: Offset, page token, since

**Tombstone**:
What the data API gives in a feed for something that is gone, so a **Client** reading on from its **Change Cursor** learns to drop its copy: the item's ID and what it belonged to, with `removed: true`. Only a removed **Statement** leaves one; a **Transaction** is Cancelled rather than removed, and a **Balance** never goes.
_Avoid_: Deletion marker, soft delete

**Scope**:
One kind of data a **Grant** lets a **Client** read: accounts, balance history, transactions, card statements, or connection status. Connection status covers each **Connection** that holds an **Account** the **Grant** covers; card statements are a card **Account**'s **Statements**. A **User** accepts the scopes a **Client** asks for together or not at all. UI labels: 口座の一覧を見る, 残高の履歴を見る, 取引明細を見る, カードの請求を見る, 接続の状態(最終取得日時)を見る.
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

**Billing Month**:
The month an issuer names a **Statement** by, as in 11月請求分. A card **Account** has at most one **Statement** for each, and a sync that reads one again replaces it. UI label: N月請求分.
_Avoid_: Billing period, cycle, closing month

**Debit Window**:
The usage dates a bank **Transaction** may have to pay a **Statement**: from its debit day to 5 days after, as a debit on a weekend or holiday moves later, never earlier.
_Avoid_: Tolerance, grace period

**Offset**:
The match between a **Transaction** in a bank **Account** and the card **Statement** it pays: a debit of the **Statement**'s amount within its **Debit Window**, made only when each is the other's one candidate. Where two could match, none is. The **Transaction** is an ordinary one; only the **Offset** says it pays a card. An offset **Transaction** does not count as spending, because the card's own **Transactions** already do. UI label: 相殺 (相殺済み); the UI calls such a **Transaction** カード引き落とし.
_Avoid_: Card payment (as a kind of **Transaction**), reconciliation, netting
