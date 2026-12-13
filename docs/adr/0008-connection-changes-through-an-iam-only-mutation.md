# The sync tells the web app of a Connection's change through an IAM-only mutation

The web app learns in real time that a sync raised a **Challenge** or ended. The sync calls the **Screen API**'s `publishConnectionChange` mutation, signed with its own role's IAM credentials, whenever it saves a **Connection**'s status. The web app subscribes to `connectionChanged`, and on each change lists the **Connections** again for the details.

- The **Screen API** takes IAM as a second authorization mode, and `publishConnectionChange` is the one field marked `@aws_iam`. **Users** hold user pool tokens and no IAM credentials, since there is no identity pool, so no **User** can call it; only the sync's role is granted `appsync:GraphQL` on it.
- The mutation resolves on a NONE data source: it stores nothing and passes its input to the subscribers.
- The subscription takes no argument. Its resolver sets an enhanced filter on `userId` equal to the subscriber's Cognito `sub`, so the server delivers a **User** their own **Connections**' changes alone, whatever the client sends.
- A change carries the **User**, the **Connection** and its status kind, nothing more. A CAPTCHA image's URL is signed for each request instead.

## Considered Options

- **A subscription argument checked by a resolver**: `connectionChanged(userId)` refused unless the argument is the caller's `sub`. Just as safe, but it asks the client for a value the server already knows.
- **DynamoDB Streams to a Lambda that publishes**: every write of a **Connection** would publish, whoever made it, but it adds a stream and a function for changes only the sync makes.
- **Polling from the web app**: no new parts, but a **Challenge** would show only at the next poll, eating into its answer window.

## Consequences

- A change the sync fails to publish is only logged; a screen sees it the next time it lists the **Connections**.
- Any principal later granted `appsync:GraphQL` on the field could send a **User** false changes. They carry no data, so the most they cause is a list of **Connections** read again.
