# A Connection is deleted in the background, as a status of its own

Deleting a **Connection** deletes everything under it: its **Credentials**, its **Accounts** with their **Balances** and **Transactions**, its schedule, its **Challenges**' answers and images, and its `REQUEST#` items. A **User** with years of **Transactions** has thousands of items, and one partition takes about 1000 write units a second ([ADR 0005](0005-one-table-one-partition-per-user.md)), so the work does not fit in the **Screen API**'s resolver, which AppSync stops at 30 seconds.

- `deleteConnection` saves the status `deleting`, with when it started, and drops the lease of any sync that let its own expire. It deletes the schedule, starts the run with an asynchronous invoke, and returns at once. It refuses while a sync holds an unexpired lease.
- From then on nothing of the **Connection** changes. No sync starts, and no settings or **Credentials** are saved: each such write to the table is conditional on the status. The screens list it as 削除中 until it is gone, and offer nothing else for it.
- A schedule write cannot be conditional on the table. A request that saved settings or **Credentials** a moment before `deleting` was saved may still move or repair the schedule after `deleteConnection` deleted it, a race some seconds wide. The run deletes the schedule again, last, so such a schedule goes with the rest.
- The run is a small Lambda of its own, built from `user-api`. It deletes the answers, the images, and each **Account** with its **Balances** and **Transactions**, the **Account** last. Then it deletes the **Credentials** and the **Connection** together, then the `REQUEST#` items, and last the schedule again, for one repaired by a request that read the **Connection** before it was `deleting`. Every step finds what is left, so a run started again after one stopped partway finishes the deletion.
- Lambda retries a failed run twice, and drops a run's event an hour after it was sent. After that it sends the run to its on-failure destination, a second small function that saves the status `deletionFailed` and may do nothing else. Lambda refuses a function as its own destination. The **User** sees that the deletion failed and can delete the **Connection** again, which starts another run. An operator can also invoke the deletion's function with `{ userId, connectionId }`. If `deleteConnection` cannot start the run, it saves `deletionFailed` itself.
- A deletion can also stall with no record of it: the **Screen API**'s function may die between saving `deleting` and starting the run, and saving `deletionFailed` may itself fail. So the domain counts a deletion still `deleting` two hours after it started, longer than the hour and the last 15-minute run can take, as failed (`statusAt`), and the **Screen API** lists it so. The rule has that one owner; the screens only show what they are given.
- The run's role, not the **Screen API**'s, may delete items, query the answers table for keys and delete answers ([ADR 0007](0007-challenge-answers-in-a-table-only-the-sync-reads.md)), and list and delete images. It may delete schedules, but not create them.

## Considered Options

- **Deleting in the resolver**, and retrying until done: the **User** waits on a request that may time out, and a **Connection** half deleted looks like any other in the meantime.
- **The sync's container image**: it has the time, but it would carry Chromium for a job that signs in nowhere, and the sync's role would gain deletes it otherwise never needs.
- **A queue between the two**: SQS would give retries and a dead-letter queue, but Lambda's own asynchronous retries and on-failure destination already do both, with one small function besides.

## Consequences

- A deleted **Connection** stays listed, as 削除中, for as long as its run takes.
- A deletion that failed, or stalled, stays so until the **User** deletes it again. Nothing retries it on its own after Lambda's two retries.
- A stalled deletion shows as 削除中 for up to two hours before the **User** can delete it again.
- Deferred with the Client API (#2): data a **Client** already read is not recalled. Its items are deleted outright, with no tombstone, so a **Client**'s cursor sees no further change of those **Accounts**, and no deletion either.
