# Notifications are sent by Web Push and SES, from the function that saw the change

## Web Push

- A **Push Subscription** is one browser's, kept per device in the **User**'s partition ([ADR 0005](0005-one-table-one-partition-per-user.md)) as `PUSH_SUBSCRIPTION#{ulid}`. The ID is minted on the server, never derived from the endpoint. Adding an endpoint the **User** already holds adds nothing. A **User** keeps at most 10; adding another deletes the oldest by ULID, so subscriptions a browser lost without unsubscribing cannot pile up.
- The screen asks the browser's permission only when the **User** turns 「Web Push(この端末)」 on, never on load. Turning it off deletes the item, then unsubscribes the browser.
- A browser holds one subscription for the device, not one per **User**. Signing out turns it off first, while the token still works, then unsubscribes the browser whatever the server answered. Signing in unsubscribes any subscription the browser still holds, since it may be another **User**'s who never signed out; that **User**'s item goes when the push service answers 410 for it. Ending a **Session** from another device does not reach this one's subscription yet.
- A push service may renew a subscription. The service worker handles `pushsubscriptionchange` by subscribing again with the old subscription's key, but it has no **Screen API** token, so it cannot tell the server. Each page that reads this device sends the subscription it finds with `subscribePush`, which is idempotent, so the server learns the new one the next time the **User** opens 設定.
- The service worker shows a generic notification for a push it cannot read, since a browser expects every push to show one, and opens only pages of this app.
- The sync POSTs to the endpoint, so an endpoint is a request the server makes on a **User**'s say. `pushSubscription` in `domain` takes only https on a known push service's host: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com`, with no port or user info, and keys of the P-256 and auth-secret lengths. Any other endpoint is refused before it is stored.
- Pushes are signed with VAPID. The key pair lives in a Secrets Manager secret. A custom resource on the Provider framework makes a P-256 pair with `node:crypto` when the secret holds none, and never again: an update or a rerun keeps it, since a new key would silence every device subscribed with the old one. The public key reaches the **Screen API** by environment, which hands it to the browser in `notificationSettings`. Only the functions that notify may read the secret, and they read it once per container.
- A push service that answers 404 or 410 has dropped the subscription for good, so the item is deleted. Any other failure is logged by its status alone: the endpoint addresses the device.
- A **Challenge**'s push lives until the **Challenge** expires and is sent as urgent. Others live a day.
- iPhone delivers Web Push only to a site added to the home screen, so the web app has a manifest that opens standalone at `/connections/`. A browser with no Push API shows the switch disabled with that hint.
- The service worker is served uncached from CloudFront, so a new one reaches browsers at their next check.

## Email

- `EmailNotifier` sends unless the **User** turned email off, which is one `NOTIFICATION_SETTINGS` item; with none, email is on, as the design shows it.
- It reads the address from Cognito (`AdminGetUser`) at send time, so a changed address is used at once, and sends only to one Cognito has verified.
- It sends through SES v2 from the address in the CDK context key `notificationSender`, declared as an `EmailIdentity` whose verification mail an operator must answer once. IAM grants `ses:SendEmail` on every identity of the account, since in the sandbox it checks the recipient's identity too, with the conditions `ses:FromAddress` that address and `ses:ApiVersion` 2.
- The address never reaches a log. SES puts it in some error messages, so a failure is rethrown by the error's name alone.
- The email holds the same title and body as the push, with the page's absolute address under `APP_URL`. Neither holds **Credentials**, amounts or account numbers.
- A new AWS account's SES is in the sandbox: it sends only to verified addresses, 200 a day, one a second. That suffices for `dev` with verified test addresses. Production access must be requested before `prod` serves **Users**.

## Who sends

The sync's Lambda sends what a sync raises, and the deletion's on-failure function sends a failed deletion. Each knows the change as it saves it, and needs only read access to the secret, `ses:SendEmail`, `cognito-idp:AdminGetUser` on the pool, and `DeleteItem` on the table for a dropped subscription.

## Considered Options

- **A function of its own behind a queue.** It would retry a failed send and keep the sync's role narrower, but a **Challenge** must reach the **User** in seconds, and the queue and its dead letters are more parts for a send that `notifyAll` already makes safe to fail.
- **Amazon SNS mobile push, or a push vendor.** Both want an app or an account outside AWS; Web Push reaches the PWA with a key pair.
- **Storing the address with the settings.** It would go stale when the **User** changes it in Cognito, and copy personal data into the table.
- **Keying a subscription by its endpoint's hash.** It would make adding idempotent in one write, but an ID would be derived from data, which the project never does. Two adds of one endpoint at the same instant can store it twice, and the device then hears each **Notification** twice until one is removed.

## Consequences

- The sync's role can delete items in the table, which it could not before.
- Deploying needs `-c notificationSender=<address>`, and email goes out only after that address is verified.
- Rotating the VAPID key means deleting the secret's value and having every device subscribe again.
