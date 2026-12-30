# AI Dev Office

Software that runs LLM agents as departments of a software-development office
(Research → Product → Architecture → Dev → QA → DevOps). Each department can use a
different LLM provider. The main selling point is **efficiency**: lowest cost and time per task,
made visible through metrics.

## Core design rules
- Departments hand off **documents (artifacts), not conversations**.
- Artifacts **reference each other by ID**, never embed each other. The orchestrator
  looks up the IDs and builds each agent's prompt with only the pieces it needs.
- Every LLM call records provider, model, tokens, cost and duration.
- QA must use a **different provider** than Dev (different blind spots).
- Budget cap per task (e.g. stop at $1) to prevent endless Dev ↔ QA loops.
- Human approval gates: idea selection, spec sign-off, production deploy.
- Artifact contracts live in `docs/office-contracts.ts`.

## Roadmap
- Phase 0 (done, `v0.1.0`): plain TypeScript script, no UI/DB. Spec → Dev agent writes code →
  QA agent checks against acceptance criteria → loop max 3 times → print total cost.
- Phase 1 (done, `v0.2.0`): Fastify + Prisma + Postgres, orchestrator as a state machine, BullMQ jobs.
- Phase 2 (done, `v0.3.0`; staging deploy postponed): tests run in Docker, real GitHub repo (branches, PRs), CI.
- **Phase 3 (in progress):** Angular UI in `web/` (office floor, task board and approvals done; cost dashboard, model picker next).
- Phase 4 (started early): Research, Product and Architecture departments done; smart model routing per task next.

## Phase 0 status — complete
- Step 1: `src/config.ts` (hardcoded models + prices), `src/llm.ts` (`callLlm` wraps
  Anthropic/OpenAI/Google/Mistral behind one interface, returns text/tokens/cost/duration).
- Step 2: `docs/office-contracts.ts` (Spec/Code/Review artifact types), `src/store.ts`
  (in-memory artifact store keyed by ID), `src/agents/dev.ts` + `src/agents/qa.ts`
  (pure prompt builders — the orchestrator resolves artifact IDs and passes them in).
- Step 3: `src/orchestrator.ts` runs Spec → build → review, looping build ↔ review
  on FAIL until PASS, `BUDGET_CAP_USD`, or `MAX_REVIEW_LOOPS` is hit. `src/main.ts`
  seeds a sample spec and prints total cost. Verified working end-to-end.
- Decision: model selection stays hardcoded in `config.ts` until Phase 3. Keep it simple.

## Phase 1 status — complete
- `prisma/schema.prisma` + `src/store.ts`: artifacts, `Task` state and every `LlmCall` in Postgres.
  Store maps Prisma rows back to the contract types; `get*` throws `NotFoundError`.
- `src/orchestrator.ts`: state machine. `advanceTask(taskId)` runs exactly one step
  (BUILDING → REVIEWING → PASSED | BUILDING | FAILED_MAX_LOOPS | FAILED_BUDGET).
  Budget is checked before every LLM call.
- `src/queue.ts` + `src/worker.ts`: BullMQ lives only here. A job is just `{ taskId }`;
  the worker calls `advanceTask` and enqueues the next step until the task is final.
- `src/server.ts` + `src/routes/tasks.ts`: `POST /tasks`, `GET /tasks/:id`, `GET /tasks/:id/code`.
  Routes stay thin. `src/main.ts` is a demo client for the API.
- How it all fits: `docs/HOW-IT-WORKS.md`.

## Phase 2 status — complete
- Done: `src/sandbox.ts` runs QA's tests in Docker. QA returns PASS + tests in one LLM call;
  a PASS only counts if the tests pass. Dev writes one TypeScript module, no npm packages.
- Done: `src/github.ts` + `src/agents/delivery.ts` open a PR per task (`DELIVERING` status, no LLM).
- Done: CI on every PR; `Task.error` + `POST /tasks/:id/retry` for stuck tasks.
- Done: the dashboard's API (`GET /tasks`, `/tasks/:id/details`, `/departments`, `/stats`). Types in
  `docs/office-contracts.ts`. No CORS on purpose: the Angular app goes through its dev proxy.
- Postponed: deploy to staging — needs a hosting choice, and the worker needs Docker access.

## Phase 3 status — in progress
- Done: `web/`, an Angular app (standalone, signals, zoneless) where the office is the main screen.
  `core/office-store.ts` polls the API; `floor/floor-sim.ts` turns status changes into people carrying
  folders (plain TypeScript, tested); `floor/layout.ts` is the floor plan; `floor/floor.ts` draws it as SVG.
- The floor never invents work: a lit room means the API says a task is there.
- `?demo` swaps in `core/demo-office-api.ts`: a pretend backend in the browser, no LLM calls.
- Done: a goal in, a web app out. `RESEARCHING → CHOOSING_IDEA* → SPECIFYING → APPROVING_SPEC* → DESIGNING →
  BUILDING ⇄ REVIEWING → …`. The starred ones wait for a person (`POST /tasks/:id/idea`, `/spec`); no job is queued.
- Done: code is a list of files. An app follows `src/agents/app-rules.ts` (`logic.js` has the rules and no DOM, so
  Review's tests run in Node). `findAppProblems` rejects a broken app for free, before Review is paid for.
- Done: `GET /tasks/:id/app/*` serves the finished app in a CSP sandbox; the dashboard opens it in a frame.
- Not tested automatically: what an app looks like and its clicks. Review reads the screen code, a person looks.
- Next: asking for changes on a finished app, cost dashboard, model picker.

## Conventions
- pnpm, TypeScript, ESM (`"type": "module"`)
- Run: `docker compose up -d`, then `pnpm worker` + `pnpm api` + `pnpm web` (http://localhost:4200); `pnpm start` submits a demo task
- Style: `async` arrow functions with `return` by default
- Works behind a corporate proxy; connection errors may be proxy-related

## How to work with me
- Keep explanations short. Go step by step, code first, explain the *why* briefly.
- Angular comparisons help.
