# MoneyBackward

MoneyBackward signs in to banks, card issuers and e-money services on a User's behalf, collects their accounts' data as the institution reports it, and hands it read-only to apps the User authorizes over OAuth. It does not categorize, budget or aggregate; those apps do. The one exception is offsetting a card payment against the card's statement, so the spending is not counted twice.

- Vocabulary: [GLOSSARY.md](GLOSSARY.md). Use its terms in code, docs and UI copy, and add a term there when you introduce one.
- Why things are the way they are: [docs/adr/](docs/adr/).
- Screen designs (PC and phone): https://claude.ai/code/artifact/4084e382-42d5-43bd-8330-3a208eb8aca6

## Scope

- Users are created by an administrator only; there is no sign-up.
- Institutions to support first, all read by signing in through a headless browser: 三菱UFJ銀行, 三井住友銀行, エポスカード, 三井住友カード, PayPayカード, Suica.
- Not handled: brokerage holdings, writes to any institution (transfers, payments), categories, budgets.
- Not yet: institution APIs, and the Client API: the OAuth server and read-only data API through which apps read a User's data ([#2](https://github.com/sei40kr/moneybackward/issues/2)).

## Architecture

AWS serverless only ([ADR 0002](docs/adr/0002-aws-serverless-only.md)). One AWS account holds both the `dev` and `prod` stages.

| Piece         | Built on                                                                                                        | Role                                                                                                                                                                                                                     |
| ------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web app       | Next.js static export, Chakra UI, S3 + CloudFront                                                               | The User's screens; a PWA on phones                                                                                                                                                                                      |
| Screen API    | AppSync (GraphQL) with Cognito auth                                                                             | Everything the web app reads and writes                                                                                                                                                                                  |
| Sync          | Lambda container image with Playwright + Chromium, started by one EventBridge Scheduler schedule per Connection | Signs in to one institution, waits for a Challenge if one appears, stores what it read ([ADR 0001](docs/adr/0001-lambda-one-connection-per-run.md), [ADR 0004](docs/adr/0004-headless-browser-for-every-institution.md)) |
| Storage       | DynamoDB                                                                                                        | All data. Institution credentials and each Connection's Remembered Device are envelope-encrypted with KMS; only the sync Lambda's role may decrypt them                                                                  |
| User sign-in  | Cognito                                                                                                         | Users only. Clients never get Cognito tokens                                                                                                                                                                             |
| Notifications | Web Push, SES email                                                                                             | Challenges and failed syncs                                                                                                                                                                                              |

### Packages and the dependency rule

Clean architecture, with each layer its own workspace package. Bun installs with `linker = "isolated"`, so a package can import only what its `package.json` declares: the dependency direction is enforced by the package graph, not by review.

```
domain/          entities, value objects, rules. Depends on nothing.
usecase/         application logic and the ports it needs (repositories, Scraper, ...). Depends on domain.
infrastructure/  DynamoDB repositories, AppSync JS resolvers, Playwright scrapers, KMS, Cognito, SES.
                 Implements usecase ports. Depends on usecase and domain.
user-api/        the API the web app calls: AppSync Lambda resolvers and schema.graphql
sync/            syncs one Connection from its institution; ships as a container image
web/             the User's screens, a Next.js static export
deploy/          AWS CDK app for every stage
```

- Directories are named for what they do, never for the runtime they run on, and sit flat at the top level.
- `user-api` and `sync` are presentation: they translate between their transport and usecase calls, and each is the composition root that builds infrastructure implementations and hands them to usecases. No business rules live in them.
- `web` is outside the layers. It depends only on ports it defines itself, named for what the screens need in the glossary's terms (such as a User's Connections, or the signed-in session), never for the system behind them. Production implementations call `user-api` over GraphQL, through `schema.graphql`, or sign in with Cognito; end-to-end tests swap in in-memory ones. Screens never call GraphQL or Cognito directly.
- Persistence is always reached through a repository port defined in `usecase`.
- AppSync JS resolvers live in `infrastructure` beside the table layout they read. Use them only for reads that involve no domain rules; they restrict every query to the caller's Cognito user ID. Anything that applies a rule goes through a Lambda resolver and a usecase.
- One scraper per institution implements the `Scraper` port.
- `schema.graphql` is the contract between `web` and `user-api`. Both generate their TypeScript types from it with GraphQL Code Generator; generated files are not committed.

## Conventions

- TypeScript everywhere, `strict: true`.
- Code, comments, docs, ADRs and the glossary are in English. Japanese appears only as UI copy and as UI labels in the glossary.
- The code is the spec. Docs hold only what the code cannot say, such as why a decision was made, or what is not built yet; they never restate the code.
- Credentials and other secrets never reach logs, errors or responses. Once stored, a credential is never shown again, to the User or to a Client.
- No deprecated API, in any package.
- In `web`, build screens from Chakra UI's own components, imported by name from `@chakra-ui/react`. Where Chakra ships a snippet for the job (`bunx @chakra-ui/cli snippet add <name>`, into `web/src/components/ui/`), use the snippet. Never style a native element through the `chakra` factory. Draw icons with Chakra's `Icon` and react-icons; never hand-write an `<svg>`. The Chakra UI skills cover the API.
- In `web`, forms use react-hook-form.
- In `web`, write React by the `vercel-react-best-practices` skill. Its server-side rules do not apply: `web` is a static export with no server.

## Testing

Each kind of test cuts at a different boundary. What it does not run for real, it replaces as the table says.

| Test                              | Runs for real                                                                                                                 | Replaced                                                  |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Domain                            | the pure rule functions                                                                                                       | nothing; the domain has no I/O                            |
| Usecase                           | usecase and domain                                                                                                            | every port, with in-memory implementations                |
| Repository                        | the repository against DynamoDB Local                                                                                         | nothing                                                   |
| Scraper                           | the scraper in Playwright + Chromium                                                                                          | the institution's site, with a HAR recording              |
| Entry point (`user-api`, `sync`)  | the handler, called directly from Vitest with an event shaped like the real one (AppSync, Scheduler), plus usecase and domain | every port, with in-memory implementations; Lambda itself |
| End to end                        | `web` in a browser, with Playwright Test                                                                                      | every `web` port, with in-memory implementations          |
| Smoke, after each deploy to `dev` | everything, on AWS                                                                                                            | nothing                                                   |

- DynamoDB Local is used only where DynamoDB's own behavior is what is under test (conditional writes, indexes). Neither AppSync nor Cognito has a free local emulator, so they are exercised only by the smoke tests.
- An entry point keeps wiring and work apart: one part builds the production implementations from the environment, the other takes them as arguments and handles the event. Tests call the second.
- Smoke tests sign in as a test User and check what only the deployed stack can show: AppSync JS resolvers, including that a User never sees another User's data; Cognito authorization; the CDK wiring and IAM; and that the sync container image starts.
- Before committing a HAR recording, mask account numbers, amounts, names and merchants, and strip whatever the scraper does not read.
- End-to-end tests cover the screens, not `user-api`; the contract between them rests on the types generated from `schema.graphql`. They run on every pull request.

## Commands

Tools come from the Nix devshell (`nix develop`, or direnv via `.envrc`), which also installs the git pre-commit hooks: treefmt, `biome lint`, nil and statix.

```
bun install
bunx skills install     # the agent skills skills-lock.json pins, into .claude/skills/
nix fmt                 # format: treefmt runs bun fmt and nixfmt
bun check               # type check
biome lint              # lint
bun run test            # Vitest (`bun test` is Bun's own runner; don't use it)
nix flake check         # every pre-commit hook over the whole tree
bunx cdk deploy -c stage=dev -c notificationSender=<address>  # from deploy/
# or keep the address out of the repo: {"context": {"notificationSender": "<address>"}} in ~/.cdk.json
# a stage's own site name, with TLS, in ~/.cdk.json too:
#   {"context": {"siteDomains": {"dev": {"name": "<host>", "hostedZoneId": "<id>", "zoneName": "<zone>"}}}}
```
