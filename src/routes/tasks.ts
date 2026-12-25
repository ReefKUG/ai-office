import type { FastifyPluginAsync } from "fastify";
import type { TaskStatus } from "../../docs/office-contracts.js";
import { startTask } from "../orchestrator.js";
import { enqueueAdvance } from "../queue.js";
import { clearTaskError, getCode, getTask, getTaskDetails, listTasks, NotFoundError, saveSpec } from "../store.js";

// Routes stay thin: validate input, call existing store/orchestrator/queue functions, return JSON.

interface CreateTaskBody {
  title: string;
  description: string;
  acceptanceCriteria: string[];
}

interface TaskParams {
  id: string;
}

interface ListTasksQuery {
  limit: number;
  status?: TaskStatus;
}

const STATUSES: TaskStatus[] = [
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

const createTaskSchema = {
  body: {
    type: "object",
    required: ["title", "description", "acceptanceCriteria"],
    additionalProperties: false,
    properties: {
      title: { type: "string", minLength: 1 },
      description: { type: "string", minLength: 1 },
      acceptanceCriteria: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    },
  },
};

export const taskRoutes: FastifyPluginAsync = async (app) => {
  // Save the spec, create the task, queue the first step — and reply without waiting for the LLMs.
  app.post<{ Body: CreateTaskBody }>("/tasks", { schema: createTaskSchema }, async (request, reply) => {
    const spec = await saveSpec({ type: "spec", ...request.body });
    const task = await startTask(spec.id);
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
