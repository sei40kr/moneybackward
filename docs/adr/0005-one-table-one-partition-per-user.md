# One DynamoDB table, and every item lives in its User's partition

All data goes in one DynamoDB table per stage, and every item's partition key is `USER#<userId>`. The **Screen API**'s AppSync JS resolvers, which apply no rules, can then restrict a query to the caller by building the key from the Cognito user ID alone; no access pattern can reach another **User**'s items. The one lookup that crosses **Users** is a **Client** by `client_id` at the OAuth endpoints, served by a sparse index, `GSI1`, that holds only **Clients**.

## Consequences

- A Transaction's sort key holds its usage date. That is safe because a **Presumed Match** pairs only lines with the same usage date and amount, so a **Transaction** keeps the usage date it was first read with.
- Any new lookup that must span **Users** needs its own index and a review of what it exposes.
