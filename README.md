# AI Dev Office

A multi-agent LLM system that runs like a software-development office: each
**department** (Research → Product → Architecture → Build → Review → Delivery)
has its own job, and each can run on a **different provider** — Anthropic,
OpenAI, Google or Mistral.

The focus is **efficiency**: every LLM call records provider, model, tokens,
cost and duration, so the cost and time of each task is visible and capped.

> **Status:** Phase 2 complete (`v0.3.0`) — Review's tests run in Docker, approved
> code is delivered as PRs, and the dashboard's API is ready. Phase 3 is in progress: you
> say what you want, approve the plan on the office floor, and open the finished web app — see [Roadmap](#roadmap).

## Highlights

- **From a sentence to an app** — Research searches the web and suggests three ideas, Product
  writes the spec, Architecture plans the files, Build writes them. You pick the idea and approve
  the spec; nothing is built before that.
- **Provider-agnostic LLM layer** — `callLlm(department, prompt)` wraps four
  SDKs behind one interface and returns text, token counts, USD cost and
  latency. Every call is stored in Postgres.
- **Cross-provider review** — Review always runs on a different provider than
  Build, so the reviewer doesn't share the author's blind spots.
- **Tested, not just reviewed** — Review writes tests for the code and they run in
  an isolated Docker container (no network, no host access). A PASS needs them green.
- **Delivered as pull requests** — approved code is opened as a PR in a repo you
  choose, with its tests and cost. A person merges it.
- **Budget-capped feedback loop** — Build ↔ Review repeats on FAIL, but stops
  at a per-task budget ($1, checked before every LLM call) or after 3 loops.
- **Documents, not conversations** — departments hand off typed artifacts
  (Spec, Code, Review) that reference each other **by ID**. The orchestrator
  resolves IDs and gives each agent only the context it needs, keeping prompts
  small and cheap.
- **Resumable state machine** — each task's state lives in Postgres and
  `advanceTask(taskId)` runs exactly one step, so a crash loses at most one
  LLM call and the task carries on from where it stopped.
- **Background workers** — steps run as BullMQ jobs with retries and
  concurrency limits; the API replies instantly and never waits on an LLM.
- **Pure agents** — agents are side-effect-free prompt builders/parsers; all
  I/O and coordination live in one orchestrator.

## How it works

```mermaid
flowchart LR
    C[Client] -->|POST /tasks| A[Fastify API]
    A -->|Spec + Task| P[(Postgres)]
    A -->|job: taskId| Q[(Redis / BullMQ)]
    Q --> W[Worker]
    W -->|advanceTask| O{Orchestrator}
    O -->|BUILDING| B["Build<br/>(Anthropic)"]
    O -->|REVIEWING| R["Review<br/>(OpenAI)"]
    O <-->|state + artifacts| P
    W -->|next step, until done| Q
    C -->|GET /tasks/:id| A
```

1. A client posts a **goal** in plain words. The API saves a new **Task** and queues one
   job — just the task ID. **Research** suggests ideas and the task waits until a person picks
   one; **Product** writes the **Spec** and it waits again for approval; **Architecture** plans
   the files. (A finished spec for one small module can be posted instead, and goes straight to Build.)
2. A **worker** takes the job and calls `advanceTask`, which reads the task's
   status from Postgres and runs one step: **Build** writes code, or
   **Review** checks it against the acceptance criteria and runs tests in Docker.
3. The new status is saved and, if the task isn't finished, the next job is
   queued. On FAIL, Build gets the review feedback and tries again — until
   PASS, the budget cap, or the loop limit. If `GITHUB_REPO` is set, **Delivery**
   then opens a PR with the code and its tests.
4. The client polls `GET /tasks/:id` for live status and cost, and
   `GET /tasks/:id/code` for the result.

**Measured:** the sample FizzBuzz spec passes review on the first loop for
about **$0.0035** per task (Build on Anthropic, Review on OpenAI).

More detail: [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) ·
[docs/DECISIONS.md](docs/DECISIONS.md)

## The office floor

`web/` is an Angular app that shows the system as an office you can walk around. A brief is
handed in at reception, and people carry its folder from room to room as the task's status changes.
A room lights up while its department works. Click a room for its model and cost, or a folder for
its code, reviews and tests.

```bash
pnpm web    # http://localhost:4200, needs pnpm api and pnpm worker
```

Open `http://localhost:4200/?demo` to look around without a backend: it runs in the browser and
calls no models.

## API

| Route | Does |
|---|---|
| `POST /tasks` | Body `{ goal, research? }` for a web app (`research: false` skips the ideas), or `{ title, description, acceptanceCriteria[] }` for one module. Replies `201` immediately. |
| `POST /tasks/:id/idea` | Body `{ index }`. Picks one of Research's ideas (`409` if the task isn't waiting for one). |
| `POST /tasks/:id/spec` | Body `{}` approves the spec, `{ changes }` asks for a new draft. |
| `GET /tasks/:id/app/*` | The finished app's files, served in a browser sandbox. |
| `GET /tasks` | Newest tasks first. Optional `?status=` and `?limit=` (default 50). |
| `GET /tasks/:id` | Status (`RESEARCHING` / `CHOOSING_IDEA` / `SPECIFYING` / `APPROVING_SPEC` / `DESIGNING` / `BUILDING` / `REVIEWING` / `DELIVERING` / `PASSED` / `FAILED_*`), loop count, cost so far. |
| `GET /tasks/:id/details` | Full history: research, spec, design, every revision, reviews with test output, every LLM call. |
| `POST /tasks/:id/retry` | Runs the failed step again when the task has an `error` (`409` if it has none). |
| `GET /tasks/:id/code` | The latest code from Build. |
| `GET /departments` | Each department's provider, model, price, and whether it's active. |
| `GET /stats` | Total cost, tasks by status, average cost per passed task, usage per department. |

Response types are in [`docs/office-contracts.ts`](docs/office-contracts.ts).

## Project structure

```
src/
  server.ts         Fastify app (pnpm api)
  routes/tasks.ts   create, list, inspect and retry tasks
  routes/office.ts  GET /departments, GET /stats
  stats.ts          cost and usage numbers, computed by Postgres
  worker.ts         BullMQ worker (pnpm worker): one task step per job
  queue.ts          Redis connection + task queue
  orchestrator.ts   state machine: advanceTask() runs one Build or Review step
  store.ts          Postgres access via Prisma, mapped to the artifact types
  github.ts         opens a PR through GitHub's REST API
  sandbox.ts        runs Review's tests in a throwaway Docker container
  llm.ts            callLlm(): one interface over Anthropic/OpenAI/Google/Mistral
  config.ts         department → provider/model map, prices, budget & loop caps
  agents/research.ts, product.ts, architecture.ts   the planning departments
  agents/app-rules.ts  how every app is put together, and the free checks
  agents/reply.ts   reads files and JSON out of model replies
  agents/dev.ts     Build prompt builder
  agents/delivery.ts  PR content (branch, files, description), no LLM
  agents/qa.ts      Review prompt builder + PASS/FAIL parser
  main.ts           demo client: submits a sample spec and polls it
web/
  src/app/core/     API client, polling store, demo backend
  src/app/floor/    the office: floor plan, movement, drawing
  src/app/panel/    task board, task, department and new-brief panels
docs/
  office-contracts.ts   Spec / Code / Review / Task types
prisma/
  schema.prisma         tables: Research, Spec, Design, Code, Review, Task, LlmCall
docker-compose.yml      Postgres + Redis
```

## Getting started

Requires Node.js 22+, pnpm and Docker.

```bash
pnpm install
cp .env.example .env     # add your API keys
docker compose up -d     # Postgres + Redis
docker pull node:22-alpine   # sandbox image for Review's tests
pnpm db:migrate          # create the tables

pnpm worker              # terminal 1 — runs the LLM steps
pnpm api                 # terminal 2 — http://localhost:3000
pnpm web                 # terminal 3 — the office, http://localhost:4200
pnpm start               # or submit a sample task from the command line
```

To get finished code as pull requests, set `GITHUB_REPO` and `GITHUB_TOKEN` in `.env`
(see the comments in `.env.example`). Leave them empty to skip delivery.

Anthropic, OpenAI and Google are called by default (Google also searches the web for Research); the department → model mapping is in `src/config.ts`.

### Checks

```bash
pnpm typecheck
pnpm test                # sandbox tests are skipped if Docker isn't running
```

GitHub Actions runs both on every PR, and checks that the migrations match the schema.

## Roadmap

- [x] **Phase 0** — plain TypeScript: Spec → Build → Review loop with budget cap and cost reporting
- [x] **Phase 1** — Fastify + Prisma + Postgres, orchestrator as a state machine, BullMQ jobs
- [x] **Phase 2** — tests in Docker, real GitHub repos (branches, PRs), CI, dashboard API
- [ ] **Phase 3** — Angular UI: office floor, task board, approval gates (done), cost dashboard, model picker per department
- [ ] **Phase 4** — Research, Product + Architecture departments (done), smart model routing per task
- [ ] **Later** — deploy to staging (needs a hosting choice; the worker needs Docker access)

## Tech stack

TypeScript (ESM) · Node.js · Fastify · Prisma · Postgres · BullMQ · Redis ·
Docker Compose · Angular · Anthropic, OpenAI, Google Gemini & Mistral SDKs

## License

[MIT](LICENSE)
