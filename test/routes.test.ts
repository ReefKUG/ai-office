import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../docs/office-contracts.js";

// Routes only: the store and the queue are mocked, requests go through app.inject (no port).
vi.mock("../src/store.js", () => ({
  answerTask: vi.fn(),
  getResearch: vi.fn(),
  NotFoundError: class extends Error {},
  clearTaskError: vi.fn(),
  getCode: vi.fn(),
  getTask: vi.fn(),
  getTaskDetails: vi.fn(),
  listTasks: vi.fn(),
  saveSpec: vi.fn(),
}));
vi.mock("../src/queue.js", () => ({ enqueueAdvance: vi.fn() }));
vi.mock("../src/orchestrator.js", () => ({ startFromGoal: vi.fn(), startTask: vi.fn() }));

const store = await import("../src/store.js");
const orchestrator = await import("../src/orchestrator.js");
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

const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });

describe("POST /tasks", () => {
  it("starts from a goal, with Research unless told otherwise", async () => {
    vi.mocked(orchestrator.startFromGoal).mockResolvedValue(task);
    expect((await post("/tasks", { goal: " split costs " })).statusCode).toBe(201);
    expect(orchestrator.startFromGoal).toHaveBeenLastCalledWith("split costs", true);
    await post("/tasks", { goal: "x", research: false });
    expect(orchestrator.startFromGoal).toHaveBeenLastCalledWith("x", false);
    expect(enqueueAdvance).toHaveBeenCalledTimes(2);
  });

  it("still accepts a finished spec, and refuses half of one", async () => {
    vi.mocked(store.saveSpec).mockResolvedValue({ id: "s1" } as never);
    vi.mocked(orchestrator.startTask).mockResolvedValue(task);
    const spec = { title: "T", description: "D", acceptanceCriteria: ["C"] };
    expect((await post("/tasks", spec)).statusCode).toBe(201);
    expect(store.saveSpec).toHaveBeenCalledWith({ type: "spec", kind: "module", ...spec });
    expect((await post("/tasks", { title: "T" })).statusCode).toBe(400);
    expect((await post("/tasks", { goal: "  " })).statusCode).toBe(400);
  });
});

describe("a person's answers", () => {
  it("passes on the chosen idea once", async () => {
    vi.mocked(store.getTask).mockResolvedValue({ ...task, researchId: "r1" });
    vi.mocked(store.getResearch).mockResolvedValue({ ideas: [{}, {}] } as never);
    vi.mocked(store.answerTask).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect((await post("/tasks/t1/idea", { index: 1 })).statusCode).toBe(202);
    expect((await post("/tasks/t1/idea", { index: 1 })).statusCode).toBe(409);
    expect((await post("/tasks/t1/idea", { index: 2 })).statusCode).toBe(400);
    expect(enqueueAdvance).toHaveBeenCalledOnce();
  });

  it("approves a spec, or asks for changes", async () => {
    vi.mocked(store.answerTask).mockResolvedValue(true);
    await post("/tasks/t1/spec", {});
    expect(store.answerTask).toHaveBeenLastCalledWith("t1", "APPROVING_SPEC", { status: "DESIGNING", specNote: null });
    await post("/tasks/t1/spec", { changes: "blue" });
    expect(store.answerTask).toHaveBeenLastCalledWith("t1", "APPROVING_SPEC", { status: "SPECIFYING", specNote: "blue" });
  });
});

describe("GET /tasks/:id/app/*", () => {
  it("serves the app's files in a sandbox, and nothing else", async () => {
    vi.mocked(store.getTask).mockResolvedValue({ ...task, lastCodeId: "c1" });
    vi.mocked(store.getCode).mockResolvedValue({ files: [{ path: "index.html", content: "<p>hi" }] } as never);
    const page = await app.inject("/tasks/t1/app/index.html");
    expect(page.body).toBe("<p>hi");
    expect(page.headers["content-type"]).toContain("text/html");
    expect(page.headers["content-security-policy"]).toMatch(/^sandbox allow-scripts allow-forms; default-src 'none'/);
    expect((await app.inject("/tasks/t1/app/..%2F.env")).statusCode).not.toBe(200);
  });
});
