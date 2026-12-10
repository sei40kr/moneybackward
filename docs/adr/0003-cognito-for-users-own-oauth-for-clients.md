# Cognito signs in Users; MoneyBackward runs its own OAuth server for Clients

Status: deferred with the Client API (#2)

Cognito handles **User** sign-in, password reset and sessions, with sign-up limited to administrators. **Clients** get tokens from an OAuth 2.1 authorization server that MoneyBackward implements itself (authorization code with PKCE, refresh tokens, revocation). A **Client** belongs to the **User** who registered it, and the consent screen has the **User** choose which **Accounts** the **Grant** covers. Cognito app clients are shared across the whole user pool and Cognito has no step where a custom consent screen can run, so neither requirement fits Cognito.

## Considered Options

- **Cognito for Client tokens too**: create a Cognito app client for each registered **Client**, and put our own consent page in front of Cognito's authorize endpoint. We would write no token issuing, but ownership and consent would be spread across Cognito and our code, and each would have to agree with the other.
- **Our own server for both Users and Clients**: one system, but we would also own password storage, reset email and session management.
