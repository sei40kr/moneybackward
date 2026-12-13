# Sessions are Cognito's token sessions

A **User** can see each device they are signed in on and log any of them out, and a device logged out must stop working, not just leave the list. Cognito's session tracking already does this, so a **Session** is a Cognito token session and MoneyBackward stores nothing of its own for it.

- The pool tracks sessions, which needs the Essentials feature plan or above. Each sign-in starts a token session, and refreshing its tokens keeps the same one. Every ID and access token carries the session's ID as `sid`.
- The **Screen API** lists a **User**'s sessions with `AdminListUserSessions` and marks the one whose ID is the caller token's `sid` as the caller's own. It logs one out with `AdminRevokeUserSession`, which revokes the session's refresh token and its access tokens and deletes the session.
- Signing out on a device revokes its refresh token, which ends its session. A password change or reset signs out everywhere, which ends every session.
- 端末 and 場所 come from what Cognito records for each session: the browser and system it reads from the user agent, and where it places the last IP address. Cognito keeps that IP address; MoneyBackward stores none of it.
- 場所 is the country alone, in Japanese when Cognito gives an ISO code (日本 for JP) and as given when it gives a name. The city Cognito gives is a district romanized, such as Tomihisachō on dev, which few Users would read, and a mobile network's IP address seldom places a device in the right city anyway. The country is enough for what 場所 is for: noticing a sign-in from abroad that the User does not recognize.

## Considered Options

- **A Session item of our own, refused at refresh by the PreTokenGeneration trigger.** The web app sent a Session ID and secret as client metadata on each refresh, and the trigger failed the refresh of a Session logged out. AWS documents `GetTokensFromRefreshToken` as running the trigger with the source `TokenGeneration_Authentication`, not `TokenGeneration_RefreshTokens`, so the check would probably never run and a logged-out device would refresh for 30 days.
- **Keeping each device's refresh token, sealed with KMS, to call `RevokeToken` with it.** The table would hold a bearer credential for every signed-in device.

## Consequences

- AWS documents that a revoked token fails Cognito's own APIs, and that it still passes a check of its signature and expiry. AppSync does not document checking revocation, so a logged-out device's access and ID tokens may keep working on the **Screen API** until they expire. They last 5 minutes, the least Cognito allows.
- Because AppSync accepts those tokens, a device logged out could otherwise log out the **User**'s other **Sessions** for those 5 minutes. Every **Session** mutation of the **Screen API** first lists the **User**'s **Sessions** and refuses a caller whose `sid` is not among them, and it revokes only IDs that are, so it does not rest on Cognito matching the username alone. A sign-in that holds no **Session** yet passes.
- Logging out a device does not cover tokens taken from it. Until someone logs out that device's **Session** or its access token expires, whoever holds the token can call Cognito's `UpdateUserAttributes`, including to change the email address. Cognito still sends the code to the new address, but whoever chose that address reads it.
- A sign-in made before session tracking was turned on has no session until its tokens next refresh, when Cognito starts one for it (measured on dev). Until then, for 5 minutes at most, it is not listed and nothing marks it as the caller's own.
- A **User** holds at most 20 sessions, Cognito's default. A 21st sign-in ends the session used least recently.
- When the password last changed (最終変更) is a date MoneyBackward records, because Cognito keeps none. The PostConfirmation trigger records a reset, and a failure to record it does not fail the reset. Cognito runs no trigger for a changed password, so the web app reports it through `passwordChanged`, right after the change and before the global sign-out ends its own **Session**. For a first password, Cognito runs the PreTokenGeneration trigger with `TokenGeneration_NewPasswordChallenge`, but that trigger runs on every sign-in and refresh too, so recording one date there would put a Lambda call and a point of failure in front of every token the pool issues. The web app reports a first password through `passwordChanged` as well. A change made through Cognito's API directly is not recorded.
