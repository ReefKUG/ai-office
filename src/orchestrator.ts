import { BUDGET_CAP_USD, GITHUB_REPO, MAX_REVIEW_LOOPS } from "./config.js";
import { openPullRequest } from "./github.js";
import { callLlm, type LlmResult } from "./llm.js";
import {
  createTask,
  getCode,
  getDesign,
  getResearch,
  getReview,
  getSpec,
  getTask,
  saveCode,
  saveDesign,
  saveLlmCall,
  saveResearch,
  saveReview,
  saveSpec,
  updateTask,
} from "./store.js";
import { findAppProblems } from "./agents/app-rules.js";
import { buildArchitecturePrompt, toDesignArtifact } from "./agents/architecture.js";
import { buildPullRequest } from "./agents/delivery.js";
import { buildDevPrompt, toCodeArtifact } from "./agents/dev.js";
import { buildProductPrompt, toSpecArtifact } from "./agents/product.js";
import { buildQaPrompt, parseQaResponse, testedFile, toReviewArtifact, type QaResponse } from "./agents/qa.js";
import { buildResearchPrompt, toResearchArtifact } from "./agents/research.js";
import { assertSandboxReady, runTests } from "./sandbox.js";
import type { CodeArtifact, ReviewArtifact, SpecArtifact, Task, TaskStatus } from "../docs/office-contracts.js";

// The office as a state machine. All state lives in the Task row, so each step is independent
// and resumable: one BullMQ job per step.
//
//   RESEARCHING ─> CHOOSING_IDEA* ─> SPECIFYING ─> APPROVING_SPEC* ─> DESIGNING ─> BUILDING
//                                        ^───── changes ──────┘
//   BUILDING ──> REVIEWING ──> DELIVERING ──> PASSED   (DELIVERING only if GITHUB_REPO is set)
//      ^             │
//      └── FAIL ─────┤──> FAILED_MAX_LOOPS (loop limit hit)
//                    └──> FAILED_BUDGET    (checked before every LLM call)
//
//   * waits for a person: no job is queued until the API gets their answer.

const FINAL_STATUSES: TaskStatus[] = ["PASSED", "FAILED_MAX_LOOPS", "FAILED_BUDGET"];
const WAITING_STATUSES: TaskStatus[] = ["CHOOSING_IDEA", "APPROVING_SPEC"];

export const isFinal = (task: Task): boolean => {
  return FINAL_STATUSES.includes(task.status);
};

export const isWaiting = (task: Task): boolean => {
  return WAITING_STATUSES.includes(task.status);
};

// From a goal: Research suggests ideas first, or Product starts right away.
export const startFromGoal = async (goal: string, research: boolean): Promise<Task> => {
  return createTask({ goal, status: research ? "RESEARCHING" : "SPECIFYING" });
};

// From a finished spec for one module: small enough to need no planning.
export const startTask = async (specId: string): Promise<Task> => {
  return createTask({ specId, status: "BUILDING" });
};

const need = <T>(value: T | undefined, task: Task, what: string): T => {
  if (value === undefined) throw new Error(`Task "${task.id}" is ${task.status} but has no ${what}`);
  return value;
};

// Turns an LLM reply into a saved artifact, and always records what the call cost. A reply that
// can't be used was still paid for: without this, its retries would slip past the budget.
const useReply = async <T extends { id: string }>(
  task: Task,
  result: LlmResult,
  save: () => Promise<T>,
  link: (saved: T) => { codeId?: string; reviewId?: string } = () => ({}),
): Promise<{ saved: T; totalCostUsd: number }> => {
  const totalCostUsd = task.totalCostUsd + result.costUsd;
  console.log(`[${result.department}] ${result.provider}/${result.model}, $${result.costUsd.toFixed(4)}`);
  try {
    const saved = await save();
    await saveLlmCall(result, { taskId: task.id, ...link(saved) });
    return { saved, totalCostUsd };
  } catch (err) {
    await saveLlmCall(result, { taskId: task.id });
    await updateTask(task.id, { totalCostUsd });
    throw err;
  }
};

// Research searches the web and suggests ideas. A person picks one.
const research = async (task: Task): Promise<Task> => {
  const goal = need(task.goal, task, "goal");
  const result = await callLlm("research", buildResearchPrompt(goal), { webSearch: true });
  const { saved, totalCostUsd } = await useReply(task, result, async () =>
    saveResearch(toResearchArtifact(goal, result.text, result.search)),
  );
  return updateTask(task.id, { status: "CHOOSING_IDEA", researchId: saved.id, totalCostUsd });
};

// Product writes the spec, or a new draft of it. A person approves it.
const specify = async (task: Task): Promise<Task> => {
  const goal = need(task.goal, task, "goal");
  const idea =
    task.researchId !== undefined && task.ideaIndex !== undefined
      ? (await getResearch(task.researchId)).ideas[task.ideaIndex]
      : undefined;
  const rejected =
    task.specId && task.specNote ? { spec: await getSpec(task.specId), note: task.specNote } : undefined;

  const result = await callLlm("product", buildProductPrompt({ goal, idea, rejected }));
  const { saved, totalCostUsd } = await useReply(task, result, async () => saveSpec(toSpecArtifact(result.text)));
  return updateTask(task.id, { status: "APPROVING_SPEC", specId: saved.id, totalCostUsd });
};

// Architecture plans the files, so Build doesn't have to make design decisions while it writes.
const design = async (task: Task): Promise<Task> => {
  const spec = await getSpec(need(task.specId, task, "spec"));
  const result = await callLlm("architecture", buildArchitecturePrompt(spec));
  const { saved, totalCostUsd } = await useReply(task, result, async () =>
    saveDesign(toDesignArtifact(spec.id, result.text)),
  );
  return updateTask(task.id, { status: "BUILDING", designId: saved.id, totalCostUsd });
};

// Dev writes code for the spec. On a retry it gets the rejected code plus QA's review of it.
const build = async (task: Task): Promise<Task> => {
  const spec = await getSpec(need(task.specId, task, "spec"));
  const plan = task.designId ? await getDesign(task.designId) : undefined;
  const lastReview = task.lastReviewId ? await getReview(task.lastReviewId) : undefined;
  const revision = lastReview ? { code: await getCode(lastReview.codeId), review: lastReview } : undefined;
  const loop = task.loop + 1;

  const result = await callLlm("build", buildDevPrompt(spec, plan, revision));
  const { saved, totalCostUsd } = await useReply(
    task,
    result,
    async () => saveCode(toCodeArtifact(spec, loop, result.text, revision)),
    (code) => ({ codeId: code.id }),
  );
  return updateTask(task.id, { status: "REVIEWING", loop, lastCodeId: saved.id, totalCostUsd });
};

type Verdict = Pick<ReviewArtifact, "passed" | "feedback" | "tests" | "testOutput">;

// QA's PASS only counts if its own tests pass in the sandbox. A FAIL needs no run.
const verify = async (
  spec: SpecArtifact,
  code: CodeArtifact,
  { passed, feedback, tests }: QaResponse,
): Promise<Verdict> => {
  if (!passed) return { passed, feedback };
  if (!tests) return { passed: false, feedback: "QA approved the code but wrote no tests to prove it." };

  const testFile = testedFile(spec).tests;
  const run = await runTests([...code.files, { path: testFile, content: tests }], testFile);
  return {
    passed: run.passed,
    feedback: run.passed ? feedback : `The tests failed when run:\n${run.output}`,
    tests,
    testOutput: run.output,
  };
};

const afterReview = (task: Task, passed: boolean): TaskStatus => {
  if (passed) return GITHUB_REPO ? "DELIVERING" : "PASSED";
  return task.loop >= MAX_REVIEW_LOOPS ? "FAILED_MAX_LOOPS" : "BUILDING";
};

// QA reads the latest code, and if it approves, its tests are run in Docker.
const review = async (task: Task): Promise<Task> => {
  const spec = await getSpec(need(task.specId, task, "spec"));
  const code = await getCode(need(task.lastCodeId, task, "code"));

  // A missing file or a link to the internet is found for free, so it never reaches the model.
  const problems = spec.kind === "app" ? findAppProblems(code.files) : [];
  if (problems.length) {
    const feedback = `The app doesn't hold together yet:\n${problems.map((p) => `- ${p}`).join("\n")}`;
    const saved = await saveReview(toReviewArtifact(spec.id, code.id, { passed: false, feedback }));
    return updateTask(task.id, { status: afterReview(task, false), lastReviewId: saved.id });
  }

  await assertSandboxReady();
  const result = await callLlm("review", buildQaPrompt(spec, code));
  const { saved, totalCostUsd } = await useReply(
    task,
    result,
    async () => saveReview(toReviewArtifact(spec.id, code.id, await verify(spec, code, parseQaResponse(result.text)))),
    (r) => ({ reviewId: r.id }),
  );
  console.log(`[review] revision ${task.loop}: ${saved.passed ? "PASS" : "FAIL"}${saved.tests ? " (tests run)" : ""}`);
  return updateTask(task.id, { status: afterReview(task, saved.passed), lastReviewId: saved.id, totalCostUsd });
};

// Delivery opens a PR with the approved code. A person decides whether to merge it.
const deliver = async (task: Task): Promise<Task> => {
  const token = process.env["GITHUB_TOKEN"];
  if (!GITHUB_REPO || !token) throw new Error("Set both GITHUB_REPO and GITHUB_TOKEN to deliver code");

  const [spec, code, approved] = await Promise.all([
    getSpec(need(task.specId, task, "spec")),
    getCode(need(task.lastCodeId, task, "code")),
    getReview(need(task.lastReviewId, task, "review")),
  ]);
  const prUrl = await openPullRequest({ repo: GITHUB_REPO, token }, buildPullRequest(task, spec, code, approved));
  console.log(`[delivery] ${prUrl}`);
  return updateTask(task.id, { status: "PASSED", prUrl });
};

const STEPS: Partial<Record<TaskStatus, (task: Task) => Promise<Task>>> = {
  RESEARCHING: research,
  SPECIFYING: specify,
  DESIGNING: design,
  BUILDING: build,
  REVIEWING: review,
};

// Runs exactly one step and returns the task's new state. Final and waiting tasks are unchanged.
export const advanceTask = async (taskId: string): Promise<Task> => {
  const task = await getTask(taskId);
  if (task.status === "DELIVERING") return deliver(task); // free, so before the budget check
  const step = STEPS[task.status];
  if (!step) return task;

  if (task.totalCostUsd >= BUDGET_CAP_USD) {
    console.log(`Budget cap of $${BUDGET_CAP_USD.toFixed(2)} reached — stopping.`);
    return updateTask(task.id, { status: "FAILED_BUDGET" });
  }
  return step(task);
};
