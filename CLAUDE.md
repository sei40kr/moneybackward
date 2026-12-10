# MoneyBackward

MoneyBackward signs in to banks, card issuers and e-money services on a User's behalf, collects their accounts' data as the institution reports it, and hands it read-only to apps the User authorizes over OAuth. It does not categorize, budget or aggregate; those apps do. The one exception is offsetting a card payment against the card's statement, so the spending is not counted twice.

- Vocabulary: [GLOSSARY.md](GLOSSARY.md). Use its terms in code, docs and UI copy, and add a term there when you introduce one.
- Why things are the way they are: [docs/adr/](docs/adr/).
- Screen designs (PC and phone): https://claude.ai/code/artifact/4084e382-42d5-43bd-8330-3a208eb8aca6

## Scope

- Users are created by an administrator only; there is no sign-up.
- Institutions to support first, all read by signing in through a headless browser: 三菱UFJ銀行, 三井住友銀行, エポスカード, 三井住友カード, PayPayカード, Suica.
- Not handled: brokerage holdings, writes to any institution (transfers, payments), categories, budgets.
- Not yet: remembering an institution's login session between syncs ("この端末を記憶させる"), institution APIs.

## Architecture

AWS serverless only ([ADR 0002](docs/adr/0002-aws-serverless-only.md)). One AWS account holds both the `dev` and `prod` stages.

| Piece         | Built on                                                                                                        | Role                                                                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web app       | Next.js static export, Chakra UI, S3 + CloudFront                                                               | The User's screens; a PWA on phones                                                                                                                                                                                      |
| Screen API    | AppSync (GraphQL) with Cognito auth                                                                             | Everything the web app reads and writes                                                                                                                                                                                  |
| Client API    | API Gateway (HTTP API) + Lambda, REST                                                                           | Our own OAuth 2.1 server (authorization code + PKCE, refresh, revocation) and the read-only data API ([ADR 0003](docs/adr/0003-cognito-for-users-own-oauth-for-clients.md))                                              |
| Sync          | Lambda container image with Playwright + Chromium, started by one EventBridge Scheduler schedule per Connection | Signs in to one institution, waits for a Challenge if one appears, stores what it read ([ADR 0001](docs/adr/0001-lambda-one-connection-per-run.md), [ADR 0004](docs/adr/0004-headless-browser-for-every-institution.md)) |
| Storage       | DynamoDB                                                                                                        | All data. Institution credentials are envelope-encrypted with KMS; only the sync Lambda's role may decrypt                                                                                                               |
| User sign-in  | Cognito                                                                                                         | Users only. Clients never get Cognito tokens                                                                                                                                                                             |
| Notifications | Web Push, SES email                                                                                             | Challenges and failed syncs                                                                                                                                                                                              |

Clients pull changes with a cursor; nothing is pushed to them.

### Packages and the dependency rule

Clean architecture, with each layer its own workspace package. Bun installs with `linker = "isolated"`, so a package can import only what its `package.json` declares: the dependency direction is enforced by the package graph, not by review.

```
domain/          entities, value objects, rules. Depends on nothing.
usecase/         application logic and the ports it needs (repositories, Scraper, ...). Depends on domain.
infrastructure/  DynamoDB repositories, AppSync JS resolvers, Playwright scrapers, KMS, Cognito, SES.
                 Implements usecase ports. Depends on usecase and domain.
user-api/        the API the web app calls: AppSync Lambda resolvers and schema.graphql
client-api/      the API Clients call: OAuth endpoints and the REST data API
sync/            syncs one Connection from its institution; ships as a container image
web/             the User's screens, a Next.js static export
deploy/          AWS CDK app for every stage
```

- Directories are named for what they do, never for the runtime they run on, and sit flat at the top level.
- `user-api`, `client-api` and `sync` are presentation: they translate between their transport and usecase calls, and each is the composition root that builds infrastructure implementations and hands them to usecases. No business rules live in them.
- `web` is outside the layers. It reaches the backend only through `schema.graphql`.
- Persistence is always reached through a repository port defined in `usecase`.
- AppSync JS resolvers live in `infrastructure` beside the table layout they read. Use them only for reads that involve no domain rules; they restrict every query to the caller's Cognito user ID. Anything that applies a rule goes through a Lambda resolver and a usecase.
- One scraper per institution implements the `Scraper` port.
- `schema.graphql` is the contract between `web` and `user-api`. Both generate their TypeScript types from it with GraphQL Code Generator; generated files are not committed.

## Conventions

- TypeScript everywhere, `strict: true`.
- Code, comments, docs, ADRs and the glossary are in English. Japanese appears only as UI copy and as UI labels in the glossary.
- Credentials and other secrets never reach logs, errors or responses. Once stored, a credential is never shown again, to the User or to a Client.
- Domain rules are pure functions with unit tests. Repositories are tested against DynamoDB Local.
- Scrapers are tested by replaying Playwright HAR recordings of real sessions. Before committing a recording, mask account numbers, amounts, names and merchants, and strip whatever the scraper does not read.

## Commands

Tools come from the Nix devshell (`nix develop`, or direnv via `.envrc`), which also installs the git pre-commit hooks: treefmt, `biome lint`, nil and statix.

```
bun install
nix fmt                 # format: treefmt runs bun fmt and nixfmt
bun check               # type check
biome lint              # lint
bun run test            # Vitest (`bun test` is Bun's own runner; don't use it)
nix flake check         # every pre-commit hook over the whole tree
bunx cdk deploy -c stage=dev  # from deploy/
```
