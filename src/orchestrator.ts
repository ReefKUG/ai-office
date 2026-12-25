import { BUDGET_CAP_USD, GITHUB_REPO, MAX_REVIEW_LOOPS } from "./config.js";
import { openPullRequest } from "./github.js";
import { callLlm } from "./llm.js";
import {
  createTask,
  getCode,
  getReview,
  getSpec,
  getTask,
  saveCode,
  saveLlmCall,
  saveReview,
  updateTask,
} from "./store.js";
import { buildPullRequest } from "./agents/delivery.js";
import { buildDevPrompt, toCodeArtifact } from "./agents/dev.js";
import { buildQaPrompt, parseQaResponse, toReviewArtifact, type QaResponse } from "./agents/qa.js";
import { assertSandboxReady, runTests } from "./sandbox.js";
import type { ReviewArtifact, Task, TaskStatus } from "../docs/office-contracts.js";

// State machine for Spec -> Build <-> Review -> Delivery. All state lives in the Task row, so each
// step is independent and resumable (later: one BullMQ job per step).
//
//   BUILDING ──> REVIEWING ──> DELIVERING ──> PASSED   (DELIVERING only if GITHUB_REPO is set)
//      ^             │
//      └── FAIL ─────┤──> FAILED_MAX_LOOPS (loop limit hit)
//                    └──> FAILED_BUDGET    (checked before every LLM call)

const FINAL_STATUSES: TaskStatus[] = ["PASSED", "FAILED_MAX_LOOPS", "FAILED_BUDGET"];

export const isFinal = (task: Task): boolean => {
  return FINAL_STATUSES.includes(task.status);
};

export const startTask = async (specId: string): Promise<Task> => {
  return createTask(specId);
};

// Dev writes code for the spec. On a retry it gets the rejected code plus QA's review of it.
const build = async (task: Task): Promise<Task> => {
  const spec = await getSpec(task.specId);
  const previousReview = task.lastReviewId ? await getReview(task.lastReviewId) : undefined;
  const revision = previousReview
    ? { code: await getCode(previousReview.codeId), review: previousReview }
    : undefined;
  const loop = task.loop + 1;

  const result = await callLlm("build", buildDevPrompt(spec, revision));
  const code = await saveCode(toCodeArtifact(spec.id, loop, result.text, previousReview?.id));
  await saveLlmCall(result, { codeId: code.id });
  console.log(`[build] revision ${loop} — ${result.provider}/${result.model}, $${result.costUsd.toFixed(4)}`);

  return updateTask(task.id, {
    status: "REVIEWING",
    loop,
    lastCodeId: code.id,
    totalCostUsd: task.totalCostUsd + result.costUsd,
  });
};

// QA's PASS only counts if its own tests pass in the sandbox. A FAIL needs no run.
const verify = async (
  code: string,
  { passed, feedback, tests }: QaResponse,
): Promise<Pick<ReviewArtifact, "passed" | "feedback" | "tests" | "testOutput">> => {
  if (!passed) return { passed, feedback };
  if (!tests) return { passed: false, feedback: "QA approved the code but wrote no tests to prove it." };

  const run = await runTests(code, tests);
  return {
    passed: run.passed,
    feedback: run.passed ? feedback : `The tests failed when run:\n${run.output}`,
    tests,
    testOutput: run.output,
  };
};

// QA reads the latest code, and if it approves, its tests are run in Docker.
const review = async (task: Task): Promise<Task> => {
  if (!task.lastCodeId) throw new Error(`Task "${task.id}" is REVIEWING but has no code`);
  const spec = await getSpec(task.specId);
  const code = await getCode(task.lastCodeId);
  await assertSandboxReady();

  const result = await callLlm("review", buildQaPrompt(spec, code));
  const verdict = await verify(code.code, parseQaResponse(result.text));
  const { passed } = verdict;
  const saved = await saveReview(toReviewArtifact(spec.id, code.id, verdict));
  await saveLlmCall(result, { reviewId: saved.id });
  console.log(
    `[review] revision ${task.loop} — ${result.provider}/${result.model}, $${result.costUsd.toFixed(4)} — ${passed ? "PASS" : "FAIL"}${verdict.tests ? " (tests run)" : ""}`,
  );

  const nextStatus = (): TaskStatus => {
    if (passed) return GITHUB_REPO ? "DELIVERING" : "PASSED";
    return task.loop >= MAX_REVIEW_LOOPS ? "FAILED_MAX_LOOPS" : "BUILDING";
  };
  return updateTask(task.id, {
    status: nextStatus(),
    lastReviewId: saved.id,
    totalCostUsd: task.totalCostUsd + result.costUsd,
  });
};

// Delivery opens a PR with the approved code. A person decides whether to merge it.
const deliver = async (task: Task): Promise<Task> => {
  if (!task.lastCodeId || !task.lastReviewId) throw new Error(`Task "${task.id}" is DELIVERING but has no reviewed code`);
  const token = process.env["GITHUB_TOKEN"];
  if (!GITHUB_REPO || !token) throw new Error("Set both GITHUB_REPO and GITHUB_TOKEN to deliver code");

  const [spec, code, approved] = await Promise.all([
    getSpec(task.specId),
    getCode(task.lastCodeId),
    getReview(task.lastReviewId),
  ]);
  const prUrl = await openPullRequest({ repo: GITHUB_REPO, token }, buildPullRequest(task, spec, code, approved));
  console.log(`[delivery] ${prUrl}`);
  return updateTask(task.id, { status: "PASSED", prUrl });
};

// Runs exactly one step and returns the task's new state. Final tasks are returned unchanged.
export const advanceTask = async (taskId: string): Promise<Task> => {
  const task = await getTask(taskId);
  if (isFinal(task)) return task;
  if (task.status === "DELIVERING") return deliver(task); // free, so before the budget check

  if (task.totalCostUsd >= BUDGET_CAP_USD) {
    console.log(`Budget cap of $${BUDGET_CAP_USD.toFixed(2)} reached — stopping.`);
    return updateTask(task.id, { status: "FAILED_BUDGET" });
  }

  return task.status === "BUILDING" ? build(task) : review(task);
};
