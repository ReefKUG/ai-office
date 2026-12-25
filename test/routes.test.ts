import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../docs/office-contracts.js";

// Routes only: the store and the queue are mocked, requests go through app.inject (no port).
vi.mock("../src/store.js", () => ({
  NotFoundError: class extends Error {},
  clearTaskError: vi.fn(),
  getCode: vi.fn(),
  getTask: vi.fn(),
  getTaskDetails: vi.fn(),
  listTasks: vi.fn(),
  saveSpec: vi.fn(),
}));
vi.mock("../src/queue.js", () => ({ enqueueAdvance: vi.fn() }));
vi.mock("../src/orchestrator.js", () => ({ startTask: vi.fn() }));

const store = await import("../src/store.js");
const { enqueueAdvance } = await import("../src/queue.js");
const { taskRoutes } = await import("../src/routes/tasks.js");

const app = Fastify();
app.register(taskRoutes);

const task: Task = { id: "t1", specId: "s1", status: "BUILDING", loop: 0, totalCostUsd: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(store.getTask).mockResolvedValue(task);
});

describe("GET /tasks", () => {
  it("returns 50 tasks by default and accepts a limit and a status", async () => {
    vi.mocked(store.listTasks).mockResolvedValue([]);
    await app.inject("/tasks");
    expect(store.listTasks).toHaveBeenLastCalledWith({ limit: 50 });
    await app.inject("/tasks?limit=5&status=PASSED");
    expect(store.listTasks).toHaveBeenLastCalledWith({ limit: 5, status: "PASSED" });
  });

  it("rejects an unknown status or a huge limit", async () => {
    expect((await app.inject("/tasks?status=DONE")).statusCode).toBe(400);
    expect((await app.inject("/tasks?limit=5000")).statusCode).toBe(400);
  });
});

describe("POST /tasks/:id/retry", () => {
  it("queues the task again when it has an error", async () => {
    vi.mocked(store.clearTaskError).mockResolvedValue(true);
    const response = await app.inject({ method: "POST", url: "/tasks/t1/retry" });
    expect(response.statusCode).toBe(202);
    expect(enqueueAdvance).toHaveBeenCalledExactlyOnceWith("t1");
  });

  it("refuses when there is nothing to retry, so a running step isn't paid for twice", async () => {
    vi.mocked(store.clearTaskError).mockResolvedValue(false);
    const response = await app.inject({ method: "POST", url: "/tasks/t1/retry" });
    expect(response.statusCode).toBe(409);
    expect(enqueueAdvance).not.toHaveBeenCalled();
  });
});
