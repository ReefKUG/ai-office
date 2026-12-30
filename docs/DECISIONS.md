# Design decisions

A log of the non-obvious choices behind AI Dev Office and why they were made.

## LLM provider per department

Each department is pinned in `src/config.ts` to a provider/model chosen for its
task shape. Model selection stays hardcoded until Phase 3, when the user will
pick a model per department from the UI.

| Department | Provider | Model | Why |
|---|---|---|---|
| Research | Google | `gemini-3.6-flash` | Broad synthesis / long-context lookup; flash tier keeps research cost near zero. |
| Product | OpenAI | `gpt-4o` | Strong at user-facing writing and framing specs from ambiguous requirements. |
| Architecture | Anthropic | `claude-opus-5` | Strongest reasoning for system-design trade-offs; decisions are high-stakes and low-frequency, so the extra cost is worth it. |
| Build | Anthropic | `claude-sonnet-5` | Best cost/quality ratio for code generation — the highest-volume department. |
| Review | OpenAI | `gpt-4o` | Deliberately a different provider than Build, so it doesn't share Build's blind spots. |
| Delivery | Mistral | `mistral-small-latest` | Infra/delivery work is more templated and lower-stakes; a cheaper model is enough. |

Prices live in `PRICES` in `src/config.ts`. Anthropic prices are confirmed;
OpenAI/Google/Mistral entries are best-effort placeholders to verify before
they drive real budget decisions.

## Artifacts reference each other by ID

`SpecArtifact`, `CodeArtifact` and `ReviewArtifact` (`docs/office-contracts.ts`)
link to each other via `specId`, `codeId` and `previousReviewId` instead of
embedding each other. This keeps one source of truth per document and makes
history traceable ("every review ever done against spec X"). The orchestrator
resolves IDs and pastes only the needed text into each prompt — models never
see IDs.

## Agents are pure prompt builders

`src/agents/dev.ts` and `src/agents/qa.ts` do no I/O and never touch the
store. They turn artifacts into prompt text and parse replies back. All
coordination lives in `src/orchestrator.ts`, so agents are trivially testable
and the orchestration strategy can change (Phase 1: BullMQ jobs) without
touching them.

## Budget cap and loop cap

The Build ↔ Review loop stops on PASS, when total spend crosses
`BUDGET_CAP_USD` ($1), or after `MAX_REVIEW_LOOPS` (3). This prevents an
endless (and expensive) disagreement between two models.

## Domain-neutral department names

Departments are named `build`, `review` and `delivery` rather than `dev`,
`qa` and `devops`, so the office concept can later serve non-software work too.

## Local infrastructure via Docker Compose (Phase 1)

`docker-compose.yml` runs `postgres:16` (persisted to a named volume — it is the
source of truth) and `redis:7` (no persistence — it only backs the BullMQ job
queue, so losing it loses at most queued jobs, never task state).

## Database schema (Phase 1)

- `prisma/schema.prisma` mirrors the artifact contracts. "Reference by ID,
  never embed" is enforced by **foreign keys**.
- `LlmCall` links to the Code *or* Review it produced through **two optional
  foreign keys** rather than one generic `artifactId`, because a foreign key
  can only point at one table.
- Costs are `Decimal(12,6)`, so totals are exact (no float rounding).
- Deleting a Code/Review keeps its `LlmCall` rows (`SET NULL`), so cost
  history survives.
- Prisma and `@prisma/client` are pinned to exactly `7.10.0`: npm's `latest`
  tag pointed at an 8.0 RC that mismatched the client.
- `store.ts` maps Prisma rows back to the contract types, so nothing outside
  the store sees Prisma types.

## Orchestrator as a state machine (Phase 1)

The Phase 0 `runTask` loop kept its progress in local variables. It is now a
`Task` row (`status`, `loop`, `totalCostUsd`, `lastCodeId`, `lastReviewId`)
and `advanceTask(taskId)` runs **exactly one step** (one LLM call, one status
change). All state lives in Postgres, so any process can run the next step
and a crash loses at most the step that was running.

The budget cap is checked **before every LLM call**, not once per loop. It
can still be exceeded by at most one call's cost, since a call's cost is only
known after it returns.

## One job type, carrying only the task ID (Phase 1)

BullMQ has a single job type, `advance`, with data `{ taskId }`. The worker
doesn't know about departments: it calls `advanceTask`, which reads the
status and picks Build or Review. Separate build/review queues were
considered and deferred — they help with per-provider rate limits and
scaling, but add moving parts with no benefit yet.

BullMQ is isolated to `src/queue.ts` and `src/worker.ts`; the orchestrator
doesn't know who calls it. Jobs retry 3 times with exponential backoff
(proxy errors, provider timeouts); after the last failure the task
keeps its status and gets an `error`, and `POST /tasks/:id/retry` runs the step again.

## Thin API (Phase 1)

Fastify routes only validate input (JSON schema → `400`) and call existing
store/orchestrator/queue functions. `POST /tasks` replies immediately; the
worker does the slow work. `store.ts` throws `NotFoundError` for unknown IDs,
which one error handler maps to `404`; unexpected errors return a plain `500`
with details only in the server log.

## Review proves its PASS with tests (Phase 2)

Review used to only read the code, so a PASS was one model's opinion. Now the
same LLM call also returns tests, they run in Docker, and a PASS counts only if
they pass. On failure, Build gets the real test output as feedback.

- **Review writes the tests, not Build**: Build's own tests would share its
  blind spots. Still one LLM call per step, though a longer (pricier) reply.
- **A FAIL runs nothing**: the code goes back to Build anyway.
- **Exit code 0 isn't trusted alone**: `process.exit(0)` in the code, or a file
  with no tests, also exits 0. At least one test must be reported as passed.
- **Known limit**: QA can write a wrong test, which rejects correct code. Tests
  are rewritten every loop, so it isn't stuck, but it costs a loop.
- **Trade-off**: Build must now write one TypeScript module with no npm
  packages. Multi-file projects come with real repos, later in Phase 2.

## Delivery opens a PR, a person merges it (Phase 2)

- **No LLM**: the PR's title, description and files all come from artifacts we
  already have, so delivery is free and predictable. The `delivery` model in
  `config.ts` isn't called.
- **REST API instead of git**: four small calls make a commit without a clone,
  so the worker needs no git or temp folders. `src/github.ts` is the only file
  that knows about GitHub.
- **Safe to retry**: the branch name comes from the task ID, and an existing PR
  is reused, so a crash halfway never opens two.
- **A separate repo**: point `GITHUB_REPO` at a repo for the office's output, with
  a token limited to it, not at this one.
- **Deploy to staging waits**: it needs a hosting choice, and the worker needs
  Docker access, which many hosts don't offer.

## The dashboard's API (before Phase 3)

- **Types are shared**: `docs/office-contracts.ts` holds every response type, so
  the Angular app imports the same ones.
- **No CORS**: the API has no login and `POST /tasks` spends money, so other
  websites must not be able to call it. In development, use Angular's dev proxy.
- **Polling, not WebSockets**: a step takes seconds, so asking every 1-2 seconds
  is enough and keeps the API stateless.

## The office floor (Phase 3)

- **The office is the main screen**, not a decoration next to a table. The task board in the side
  panel shows the same tasks as text.
- **SVG, no game engine**: about 100 shapes don't need one, and every room and folder can be a real
  button for keyboard and screen reader users.
- **Movement is separate from drawing**: `floor-sim.ts` has no Angular in it, so its rules are unit
  tested. If statuses change faster than people walk, the stops queue up and none is skipped.
- **It only animates while something moves**: an idle office draws no frames.

## Whole apps, not single functions

- **Plain HTML, CSS and JavaScript**: no build step, so an app opens in a browser as is, and in the
  sandbox without a network.
- **Rules apart from the screen**: `logic.js` never touches the page, so Review's tests run in Node.
  The screen itself isn't tested automatically: Review reads it, and a person opens it.
- **Free checks first**: missing files and links to the internet are found without a model. In Docker,
  all scripts are linked before the tests, which catches imports of things that don't exist.
- **A revision sends only changed files**, which saves most of its output tokens.
- **Files between markers, not JSON**: code inside JSON needs escaping, which costs tokens and breaks.
- **An unusable reply is still paid for**, so its cost is saved before the step is retried.
- **The finished app is untrusted**: it is served with a CSP sandbox, so it has no origin of its own and
  can't reach the API, the dashboard or the internet.
- **Research uses Google Search through Gemini**: one call that brings its sources. Each query counts at
  the full $0.014, although the first 5,000 a month are free. Google asks to show its search
  suggestions, so the dashboard does.

## Operational notes

Provider quirks hit while wiring up all four SDKs:

- **Google:** `gemini-2.5-pro` and `gemini-2.0-flash` were deprecated
  server-side; settled on `gemini-3.6-flash`.
- **Mistral:** `mistral-large-latest` isn't available on every tier. A
  persistent `429` with `x-ratelimit-limit-req-minute: 0` is caused by the
  "Enable Pay-As-You-Go" toggle in Mistral Studio being off.
- **Prisma 7** doesn't read `.env` itself; `prisma.config.ts` loads it with
  Node's built-in `process.loadEnvFile()` instead of adding `dotenv`.

## Measured results

| Run | Result | Total cost |
|---|---|---|
| Hello test across all 6 departments | All responded | $0.0031 |
| FizzBuzz spec, Build (Anthropic) → Review (OpenAI) | PASS on first loop | $0.0035 |
| Same spec via API → BullMQ worker (Phase 1) | PASS on first loop | $0.0034–$0.0040 |
