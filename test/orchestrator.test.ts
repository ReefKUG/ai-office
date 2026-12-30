import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LlmResult } from "../src/llm.js";
import type { CodeArtifact, ReviewArtifact, SpecArtifact, Task } from "../docs/office-contracts.js";

// No network, no Postgres: the LLM layer and the store are replaced by in-memory fakes.
// (Angular analogy: providing mock services in TestBed instead of the real HttpClient.)
vi.mock("../src/github.js", () => ({ openPullRequest: vi.fn() }));
// GITHUB_REPO is a plain constant; a getter lets each test switch delivery on or off.
const github = vi.hoisted(() => ({ repo: "" }));
vi.mock("../src/config.js", async (original) => {
  const config = { ...(await original<typeof import("../src/config.js")>()) };
  return Object.defineProperty(config, "GITHUB_REPO", { get: () => github.repo, enumerable: true });
});
vi.mock("../src/llm.js", () => ({ callLlm: vi.fn() }));
vi.mock("../src/sandbox.js", () => ({ assertSandboxReady: vi.fn(), runTests: vi.fn() }));

vi.mock("../src/store.js", () => {
  let nextId = 0;
  const rows = new Map<string, unknown>();
  const save = <T>(data: T) => {
    const row = { ...data, id: `id-${++nextId}` };
    rows.set(row.id, row);
    return row;
  };
  const get = <T>(id: string) => {
    if (!rows.has(id)) throw new Error(`No row for id "${id}"`);
    return rows.get(id) as T;
  };
  return {
    saveSpec: async (data: Omit<SpecArtifact, "id">) => save(data),
    getSpec: async (id: string) => get<SpecArtifact>(id),
    saveCode: async (data: Omit<CodeArtifact, "id">) => save(data),
    getCode: async (id: string) => get<CodeArtifact>(id),
    saveReview: async (data: Omit<ReviewArtifact, "id">) => save(data),
    getReview: async (id: string) => get<ReviewArtifact>(id),
    saveLlmCall: vi.fn(async () => {}),
    saveResearch: async (data: object) => save(data),
    getResearch: async (id: string) => get(id),
    saveDesign: async (data: object) => save(data),
    getDesign: async (id: string) => get(id),
    createTask: async (data: Partial<Task>) => save({ ...data, loop: 0, totalCostUsd: 0 }),
    getTask: async (id: string) => get<Task>(id),
    updateTask: async (id: string, data: Partial<Task>) => {
      const row = { ...get<Task>(id), ...data };
      rows.set(id, row);
      return row;
    },
  };
});

const { callLlm } = await import("../src/llm.js");
const { openPullRequest } = await import("../src/github.js");
const { assertSandboxReady, runTests } = await import("../src/sandbox.js");
const { advanceTask, isFinal, isWaiting, startFromGoal, startTask } = await import("../src/orchestrator.js");
const { getDesign, getReview, getSpec, getTask, saveSpec, saveLlmCall, updateTask } = await import("../src/store.js");
const { BUDGET_CAP_USD, DEPARTMENTS, MAX_REVIEW_LOOPS } = await import("../src/config.js");

const fakeResult = (department: LlmResult["department"], text: string, costUsd: number): LlmResult => ({
  department,
  provider: "fake",
  model: "fake",
  text,
  inputTokens: 0,
  outputTokens: 0,
  costUsd,
  durationMs: 0,
  usageEstimated: false,
});

// Build returns code; Review answers with the next verdict from the list (FAIL once it runs out).
const mockLlm = (verdicts: string[], costPerCall: number) => {
  let review = 0;
  vi.mocked(callLlm).mockImplementation(async (department) =>
    department === "build"
      ? fakeResult(department, "const code = true;", costPerCall)
      : fakeResult(department, verdicts[review++] ?? "FAIL", costPerCall),
  );
};

const TESTS = "\n```ts\ntest();\n```";
const PASS = `PASS\nok${TESTS}`;

// Same loop the worker runs: advance one step at a time until the task is final.
const runToEnd = async (): Promise<Task> => {
  const spec = await saveSpec({ type: "spec", title: "T", description: "D", acceptanceCriteria: ["C"], kind: "module" });
  let task = await startTask(spec.id);
  for (let steps = 0; !isFinal(task); steps++) {
    if (steps > 20) throw new Error("task never reached a final state");
    task = await advanceTask(task.id);
  }
  return task;
};

describe("advanceTask", () => {
  beforeEach(() => {
    vi.mocked(callLlm).mockReset();
    vi.mocked(saveLlmCall).mockClear();
    vi.mocked(assertSandboxReady).mockReset();
    vi.mocked(runTests).mockReset().mockResolvedValue({ passed: true, output: "# pass 1" });
    github.repo = "";
    vi.stubEnv("GITHUB_TOKEN", "token");
    vi.mocked(openPullRequest).mockReset().mockResolvedValue("https://github.com/o/r/pull/1");
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("runs exactly one step per call: BUILDING -> REVIEWING -> PASSED", async () => {
    mockLlm([PASS], 0.01);
    const spec = await saveSpec({ type: "spec", title: "T", description: "D", acceptanceCriteria: ["C"], kind: "module" });
    const task = await startTask(spec.id);

    const afterBuild = await advanceTask(task.id);
    expect(afterBuild.status).toBe("REVIEWING");
    expect(afterBuild.lastCodeId).toBeDefined();

    const afterReview = await advanceTask(task.id);
    expect(afterReview.status).toBe("PASSED");
    expect(afterReview.totalCostUsd).toBeCloseTo(0.02);
  });

  it("leaves a final task unchanged and makes no LLM call", async () => {
    mockLlm([PASS], 0);
    const task = await runToEnd();
    vi.mocked(callLlm).mockClear();
    expect(await advanceTask(task.id)).toEqual(task);
    expect(callLlm).not.toHaveBeenCalled();
  });

  it("on FAIL, retries Build with the rejected code and QA's feedback", async () => {
    mockLlm(["FAIL\nmissing case", `PASS\nfixed${TESTS}`], 0.01);
    const task = await runToEnd();
    expect(task.status).toBe("PASSED");
    expect(task.loop).toBe(2);
    const secondBuildPrompt = vi.mocked(callLlm).mock.calls[2][1];
    expect(secondBuildPrompt).toContain("missing case");
    expect(secondBuildPrompt).toContain("const code = true;");
  });

  it(`gives up after MAX_REVIEW_LOOPS (${MAX_REVIEW_LOOPS})`, async () => {
    mockLlm([], 0.01);
    const task = await runToEnd();
    expect(task.status).toBe("FAILED_MAX_LOOPS");
    expect(task.loop).toBe(MAX_REVIEW_LOOPS);
  });

  it(`stops before the next LLM call once spend reaches BUDGET_CAP_USD ($${BUDGET_CAP_USD})`, async () => {
    mockLlm([], BUDGET_CAP_USD); // the first Build alone hits the cap
    const task = await runToEnd();
    expect(task.status).toBe("FAILED_BUDGET");
    expect(callLlm).toHaveBeenCalledTimes(1); // Review never ran
  });

  it("runs QA's tests against the code and stores both", async () => {
    mockLlm([PASS], 0);
    const task = await runToEnd();
    expect(runTests).toHaveBeenCalledExactlyOnceWith(
      [{ path: "code.ts", content: "const code = true;" }, { path: "code.test.ts", content: "test();" }],
      "code.test.ts",
    );
    expect(await getReview(task.lastReviewId!)).toMatchObject({ passed: true, tests: "test();", testOutput: "# pass 1" });
  });

  it("overrules QA's PASS when the tests fail, and sends Build their output", async () => {
    mockLlm([PASS, PASS], 0);
    vi.mocked(runTests).mockResolvedValueOnce({ passed: false, output: "not ok 1 - 15 is FizzBuzz" });
    const task = await runToEnd();
    expect(task).toMatchObject({ status: "PASSED", loop: 2 });
    expect(vi.mocked(callLlm).mock.calls[2][1]).toContain("not ok 1 - 15 is FizzBuzz");
  });

  it("doesn't accept a PASS with no tests, and doesn't run anything for a FAIL", async () => {
    mockLlm(["PASS\nlooks good", "FAIL\nbad", "FAIL"], 0);
    expect((await runToEnd()).status).toBe("FAILED_MAX_LOOPS");
    expect(runTests).not.toHaveBeenCalled();
  });

  it("doesn't pay for a Review when Docker isn't available", async () => {
    mockLlm([PASS], 0);
    vi.mocked(assertSandboxReady).mockRejectedValue(new Error("Docker isn't running"));
    await expect(runToEnd()).rejects.toThrow("Docker isn't running");
    expect(callLlm).toHaveBeenCalledTimes(1); // Build only
  });

  it("opens a PR after a PASS when a repo is set, even if the budget is used up", async () => {
    github.repo = "o/r";
    mockLlm([PASS], BUDGET_CAP_USD / 2);
    const task = await runToEnd();
    expect(task).toMatchObject({ status: "PASSED", prUrl: "https://github.com/o/r/pull/1" });
    expect(openPullRequest).toHaveBeenCalledOnce();
  });

  it("stays at DELIVERING when the PR fails, so a retry costs no LLM call", async () => {
    github.repo = "o/r";
    mockLlm([PASS], 0);
    vi.mocked(openPullRequest).mockRejectedValueOnce(new Error("GitHub is down"));
    const spec = await saveSpec({ type: "spec", title: "T", description: "D", acceptanceCriteria: ["C"], kind: "module" });
    const { id } = await startTask(spec.id);
    await advanceTask(id);
    expect((await advanceTask(id)).status).toBe("DELIVERING");
    await expect(advanceTask(id)).rejects.toThrow("GitHub is down");
    expect((await advanceTask(id)).status).toBe("PASSED");
    expect(callLlm).toHaveBeenCalledTimes(2);
  });

  it("records every LLM call, linked to the artifact it produced", async () => {
    mockLlm([PASS], 0);
    const task = await runToEnd();
    const links = vi.mocked(saveLlmCall).mock.calls.map(([, link]) => link);
    expect(links).toEqual([
      { taskId: task.id, codeId: task.lastCodeId },
      { taskId: task.id, reviewId: task.lastReviewId },
    ]);
  });
});

// A whole product, with a reply per department.
describe("from a goal to an app", () => {
  const reply = (value: object) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
  const file = (path: string, content: string) => `=== file: ${path} ===\n${content}\n=== end ===`;
  const PAGE = file("index.html", '<script type="module" src="ui.js"></script>');
  const APP = [PAGE, file("ui.js", 'import { a } from "./logic.js";'), file("logic.js", "export const a = 1;")].join("\n");
  const good: Partial<Record<LlmResult["department"], string[]>> = {
    research: [reply({ ideas: [1, 2, 3].map((n) => ({ title: `Idea ${n}`, pitch: "P", why: "W" })) })],
    product: [reply({ title: "App", description: "D", acceptanceCriteria: ["C"] })],
    architecture: [reply({
      summary: "S",
      files: [{ path: "index.html", purpose: "page" }, { path: "logic.js", purpose: "rules" }],
      decisions: ["a is 1"],
    })],
    build: [APP],
    review: ["PASS\nok\n```js\ntest();\n```"],
  };

  // Answers from each department's list, repeating its last one.
  const mockOffice = (replies: typeof good, costUsd = 0.01) => {
    const calls: Record<string, number> = {};
    vi.mocked(callLlm).mockReset().mockImplementation(async (department) => {
      const list = { ...good, ...replies }[department]!;
      const at = (calls[department] = (calls[department] ?? -1) + 1);
      return fakeResult(department, list[Math.min(at, list.length - 1)]!, costUsd);
    });
  };
  const promptsOf = (department: string) =>
    vi.mocked(callLlm).mock.calls.filter(([d]) => d === department).map(([, prompt]) => prompt);

  const advanceUntilPaused = async (id: string): Promise<Task> => {
    for (let steps = 0; steps < 20; steps++) {
      const task = await advanceTask(id);
      if (isFinal(task) || isWaiting(task)) return task;
    }
    throw new Error("never paused");
  };

  beforeEach(() => {
    github.repo = "";
    vi.mocked(saveLlmCall).mockClear();
    vi.mocked(assertSandboxReady).mockReset();
    vi.mocked(runTests).mockReset().mockResolvedValue({ passed: true, output: "# pass 1" });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  it("goes through every department, and waits for a person twice", async () => {
    mockOffice({});
    const { id } = await startFromGoal("split costs", true);
    expect((await advanceUntilPaused(id)).status).toBe("CHOOSING_IDEA");
    expect((await advanceTask(id)).status).toBe("CHOOSING_IDEA"); // no answer, no progress
    expect(callLlm).toHaveBeenCalledTimes(1);

    await updateTask(id, { status: "SPECIFYING", ideaIndex: 1 });
    const waiting = await advanceUntilPaused(id);
    expect(waiting.status).toBe("APPROVING_SPEC");
    expect(promptsOf("product")[0]).toContain("Idea 2");

    await updateTask(id, { status: "DESIGNING" });
    const done = await advanceUntilPaused(id);
    expect(done).toMatchObject({ status: "PASSED", loop: 1 });
    expect(done.totalCostUsd).toBeCloseTo(0.05);
    expect(await getDesign(done.designId!)).toMatchObject({ decisions: ["a is 1"] });
    expect(promptsOf("build")[0]).toContain("a is 1");
    expect(vi.mocked(runTests).mock.calls[0]![0].map((f) => f.path)).toEqual(
      ["index.html", "ui.js", "logic.js", "logic.test.js"],
    );
  });

  it("lets Research search the web, and nobody else", async () => {
    mockOffice({});
    const { id } = await startFromGoal("g", true);
    await advanceTask(id);
    expect(vi.mocked(callLlm).mock.calls[0]![2]).toEqual({ webSearch: true });
  });

  it("can skip Research, and redrafts the spec with the customer's note", async () => {
    mockOffice({});
    const { id } = await startFromGoal("g", false);
    const first = await advanceUntilPaused(id);
    await updateTask(id, { status: "SPECIFYING", specNote: "make it blue" });
    const second = await advanceUntilPaused(id);
    expect(second.specId).not.toBe(first.specId);
    expect(promptsOf("product")[1]).toContain("make it blue");
    expect((await getSpec(second.specId!)).kind).toBe("app");
  });

  it("sends an app with missing files back without paying for a review, and keeps unchanged files", async () => {
    mockOffice({ build: [PAGE, APP.replace(PAGE, "")] });
    const { id } = await startFromGoal("g", false);
    await advanceUntilPaused(id);
    await updateTask(id, { status: "DESIGNING" });
    const done = await advanceUntilPaused(id);
    expect(done).toMatchObject({ status: "PASSED", loop: 2 });
    expect(promptsOf("review")).toHaveLength(1);
    expect(promptsOf("build")[1]).toContain("logic.js is missing");
    expect(vi.mocked(runTests).mock.calls[0]![0].map((f) => f.path)).toContain("index.html");
  });

  it("counts the cost of a reply it can't use, so retries can't slip past the budget", async () => {
    mockOffice({ product: ["sorry, no"] }, 0.4);
    const { id } = await startFromGoal("g", false);
    await expect(advanceTask(id)).rejects.toThrow("JSON");
    expect(await getTask(id)).toMatchObject({ status: "SPECIFYING", totalCostUsd: 0.4 });
    expect(saveLlmCall).toHaveBeenCalledOnce();
    await expect(advanceTask(id)).rejects.toThrow();
    await expect(advanceTask(id)).rejects.toThrow();
    expect((await advanceTask(id)).status).toBe("FAILED_BUDGET");
  });
});

describe("config", () => {
  it("runs Review on a different provider than Build", () => {
    expect(DEPARTMENTS.review.provider).not.toBe(DEPARTMENTS.build.provider);
  });
});
