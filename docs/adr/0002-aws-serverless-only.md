# Build on AWS serverless services only, with no path to self-hosting

MoneyBackward runs on Lambda, DynamoDB, Cognito, AppSync, API Gateway, EventBridge Scheduler and KMS. We write against those services directly and keep no abstraction layer whose only purpose is a later move to a self-hosted server. A personal-scale workload costs close to nothing on these services, and an abstraction kept for a migration that may never happen costs effort on every feature.

## Considered Options

- **Serverless first, portable to a long-running server later**: the original plan. It would rule out DynamoDB, Cognito and AppSync, or wrap each of them behind an interface, for a migration nobody has scheduled.

## Consequences

- Moving off AWS means rewriting storage, sign-in and the screen API.
- Interfaces still exist where the code needs them for testing or for swapping implementations, such as the per-institution scrapers and the repositories; they are not there for portability.
