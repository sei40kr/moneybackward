# What notifies is a domain rule over a Connection's status changes

A **Challenge** waits at most the **Answer Window**, 10 minutes, and a **Paused** **Connection** stays so until the **User** acts. Neither helps unless the **User** learns of it without opening the app. So MoneyBackward sends a **Notification** when a **Connection**'s status moves to one that needs the **User**, and at no other time.

## The rule

`notificationFor(before, after)` in `domain` decides, from the status a **Connection** had and the **Connection** as it is now, what the **User** hears, and returns the **Connection** to save with it:

- A **Challenge** raised notifies, each **Challenge** once by its ID. A second **Challenge** in the same sync is a new one.
- A sync failure notifies when only the **User** can fix it, or when MoneyBackward will not get past it on its own: rejected **Credentials**, consent the **Institution** asks for (both **Paused**), and a changed site. Each reason is marked in a `Record<SyncFailure, boolean>`, so a reason added later must be decided where it is added.
- An **Institution** that is down, a **Challenge** skipped or left unanswered, and an error of MoneyBackward's own do not notify. The next scheduled sync may get past the first and the last, and the **User** already heard of the **Challenge** when it was raised.
- A deletion that failed notifies on the move to failed, since the **User** must delete the **Connection** again.
- A failure is told once. The **Connection** keeps `notifiedFailure`, the reason of the last failure the **User** was told of, and a failure notifies only when its reason differs from it. A sync that succeeds and new **Credentials** clear it: the **User** acted, so a new rejection is news. An answered **Challenge** does not. A site that changed notifies once whether it fails the same way every night or alternates with an **Institution** that is down: siteChanged, institutionUnavailable, siteChanged notifies once.
- A recovery to healthy notifies nothing; success never does.

## Where it is applied

- `syncConnection` notifies of a **Challenge** as soon as it is saved, before it waits for the answer.
- When a run ends, it saves the **Connection** the rule returned, `notifiedFailure` with its status, then notifies.
- A run that lost its lease, or whose **Connection** is gone, saves nothing and notifies nothing. A run that throws ends as internalError, which never notifies.
- `giveUpDeletion` notifies once it saved the failed deletion. One already failed, or not deleting, notifies nothing, so Lambda resending the record does not repeat it.
- `notifyAll` sends through every **Notifier** at once and only logs a failure. A **Notification** that cannot be sent never changes how a sync or a deletion ends.
- `notifyAll` waits at most 15 s, then logs and abandons a **Notifier** still sending, so notifying never pushes a sync past its deadline nor eats into the **Answer Window** by more. The AWS clients the **Notifiers** use time out each request well within that.

## Considered Options

- **Settings per kind**, as the first design had: 取得失敗, 新しい端末からのログイン and 取得の成功, each with a switch. Which failures need the **User** is a rule the product decides, success is noise for a sync that runs daily, and a login from a new device is another story's. The **User** chooses only where **Notifications** go.
- **Notifying every failed run.** A site that changed would mail the **User** every night until MoneyBackward is fixed, and they would learn to ignore it.
- **Comparing with the status the run started from**, as the first version did, with no memory on the **Connection**. It told a failure again whenever one that does not notify came between, so a site that changed and an **Institution** that is down by turns mailed the **User** every other night.
- **A stream of the table's changes into a function that notifies.** It sees every write, but it would have to tell a **Challenge**'s save apart from its pass and an end apart from a status saved mid-run, which `syncConnection` already knows.

## Consequences

- A **Notification** lost to a failed send is not retried, and `notifiedFailure` counts it as told. The screens still show the status.
- A deletion that stalls without a record (`statusAt`) shows as failed but notifies nothing.
