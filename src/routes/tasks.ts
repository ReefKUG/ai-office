import type { FastifyPluginAsync } from "fastify";
import type { TaskStatus } from "../../docs/office-contracts.js";
import { startFromGoal, startTask } from "../orchestrator.js";
import { enqueueAdvance } from "../queue.js";
import {
  answerTask,
  clearTaskError,
  getCode,
  getResearch,
  getTask,
  getTaskDetails,
  listTasks,
  NotFoundError,
  saveSpec,
} from "../store.js";

// Routes stay thin: validate input, call existing store/orchestrator/queue functions, return JSON.

// Either a goal, and the office works out the rest, or a finished spec for one module.
type CreateTaskBody =
  | { goal: string; research: boolean }
  | { title: string; description: string; acceptanceCriteria: string[] };

interface TaskParams {
  id: string;
}

interface ListTasksQuery {
  limit: number;
  status?: TaskStatus;
}

const STATUSES: TaskStatus[] = [
  "RESEARCHING", "CHOOSING_IDEA", "SPECIFYING", "APPROVING_SPEC", "DESIGNING",
  "BUILDING", "REVIEWING", "DELIVERING", "PASSED", "FAILED_MAX_LOOPS", "FAILED_BUDGET",
];

const listTasksSchema = {
  querystring: {
    type: "object",
    properties: {
      limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
      status: { type: "string", enum: STATUSES },
    },
  },
};

const text = { type: "string", pattern: "\\S" };

const goalSchema = {
  body: {
    type: "object",
    required: ["goal"],
    additionalProperties: false,
    properties: { goal: { ...text, maxLength: 4000 }, research: { type: "boolean", default: true } },
  },
};

const specSchema = {
  body: {
    type: "object",
    required: ["title", "description", "acceptanceCriteria"],
    additionalProperties: false,
    properties: {
      title: text,
      description: text,
      acceptanceCriteria: { type: "array", minItems: 1, items: text },
    },
  },
};

// Fastify's validator strips unknown fields and fills defaults, which oneOf can't do reliably,
// so the shape is picked first.
const createTaskSchema = {
  body: { type: "object", if: { required: ["goal"] }, then: goalSchema.body, else: specSchema.body },
};

const ideaSchema = {
  body: {
    type: "object",
    required: ["index"],
    additionalProperties: false,
    properties: { index: { type: "integer", minimum: 0 } },
  },
};

// No changes = approved.
const specAnswerSchema = {
  body: { type: "object", additionalProperties: false, properties: { changes: { ...text, maxLength: 2000 } } },
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const APP_POLICY = [
  "sandbox allow-scripts allow-forms",
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

export const taskRoutes: FastifyPluginAsync = async (app) => {
  // Create the task and queue its first step — and reply without waiting for the LLMs.
  app.post<{ Body: CreateTaskBody }>("/tasks", { schema: createTaskSchema }, async (request, reply) => {
    const { body } = request;
    const task =
      "goal" in body
        ? await startFromGoal(body.goal.trim(), body.research ?? true)
        : await startTask((await saveSpec({ type: "spec", kind: "module", ...body })).id);
    await enqueueAdvance(task.id);
    return reply.code(201).send(task);
  });

  // Task board: newest first, optionally one status.
  app.get<{ Querystring: ListTasksQuery }>("/tasks", { schema: listTasksSchema }, async (request) => {
    return listTasks(request.query);
  });

  // Live state: status, loop, cost so far.
  app.get<{ Params: TaskParams }>("/tasks/:id", async (request) => {
    return getTask(request.params.id);
  });

  // Everything that happened in a task: spec, all revisions, reviews with test output, LLM calls.
  app.get<{ Params: TaskParams }>("/tasks/:id/details", async (request) => {
    return getTaskDetails(request.params.id);
  });

  // A person picks one of Research's ideas. Product writes the spec next.
  app.post<{ Params: TaskParams; Body: { index: number } }>("/tasks/:id/idea", { schema: ideaSchema }, async (request, reply) => {
    const { id, researchId } = await getTask(request.params.id);
    const { index } = request.body;
    const ideas = researchId ? (await getResearch(researchId)).ideas : [];
    if (index >= ideas.length) {
      return reply.code(400).send({ error: "Bad Request", message: `This task has no idea number ${index}` });
    }
    if (!(await answerTask(id, "CHOOSING_IDEA", { status: "SPECIFYING", ideaIndex: index }))) {
      return reply.code(409).send({ error: "Conflict", message: "This task isn't waiting for an idea" });
    }
    await enqueueAdvance(id);
    return reply.code(202).send(await getTask(id));
  });

  // A person approves the spec, or says what to change and gets a new draft.
  app.post<{ Params: TaskParams; Body: { changes?: string } }>("/tasks/:id/spec", { schema: specAnswerSchema }, async (request, reply) => {
    const { id } = await getTask(request.params.id);
    const changes = request.body.changes?.trim();
    const answer = changes
      ? { status: "SPECIFYING" as const, specNote: changes }
      : { status: "DESIGNING" as const, specNote: null };
    if (!(await answerTask(id, "APPROVING_SPEC", answer))) {
      return reply.code(409).send({ error: "Conflict", message: "This task has no spec waiting for approval" });
    }
    await enqueueAdvance(id);
    return reply.code(202).send(await getTask(id));
  });

  // The finished app, one file at a time, so a browser can run it. A model wrote it, so it gets a
  // sandbox: no access to the dashboard, its storage or the API, and no network.
  app.get<{ Params: TaskParams & { "*": string } }>("/tasks/:id/app/*", async (request, reply) => {
    const task = await getTask(request.params.id);
    const code = task.lastCodeId ? await getCode(task.lastCodeId) : undefined;
    const path = request.params["*"] || "index.html";
    const file = code?.files.find((f) => f.path === path);
    if (!file) throw new NotFoundError(`Task "${task.id}" has no file "${path}"`);
    return reply
      .headers({
        "content-type": CONTENT_TYPES[path.slice(path.lastIndexOf("."))] ?? "text/plain; charset=utf-8",
        "content-security-policy": APP_POLICY,
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
        // A sandboxed page has no origin of its own, so its module scripts count as cross-origin.
        "access-control-allow-origin": "*",
      })
      .send(file.content);
  });

  // Runs the step that failed again. Only for tasks that stopped with an error.
  app.post<{ Params: TaskParams }>("/tasks/:id/retry", async (request, reply) => {
    const { id } = await getTask(request.params.id);
    if (!(await clearTaskError(id))) {
      return reply.code(409).send({ error: "Conflict", message: `Task "${id}" has no error to retry` });
    }
    await enqueueAdvance(id);
    return reply.code(202).send(await getTask(id));
  });

  // The latest code Dev wrote for this task.
  app.get<{ Params: TaskParams }>("/tasks/:id/code", async (request) => {
    const task = await getTask(request.params.id);
    if (!task.lastCodeId) throw new NotFoundError(`Task "${task.id}" has no code yet`);
    return getCode(task.lastCodeId);
  });
};
