import { prisma } from "./db.js";
import type { Code, Design, LlmCall, Prisma, Research, Review, Spec, Task as TaskRow } from "../generated/prisma/client.js";
import type { LlmResult } from "./llm.js";
import type {
  CodeArtifact,
  CodeFile,
  DesignArtifact,
  DesignFile,
  Idea,
  LlmCallInfo,
  ResearchArtifact,
  ReviewArtifact,
  Source,
  SpecArtifact,
  Task,
  TaskDetails,
  TaskStatus,
  TaskSummary,
} from "../docs/office-contracts.js";

// Postgres-backed artifact store. Each artifact type has its own table; the DB generates IDs.
// Rows are mapped back to the contract types so the rest of the app never sees Prisma types.

// Thrown by get* when an ID doesn't exist — the API maps it to a 404.
export class NotFoundError extends Error {}

// Lists of small objects are JSON columns. Only this app writes them, already validated, so
// reading them back is a cast.
const json = (value: unknown) => value as Prisma.InputJsonValue;

const toResearch = (row: Research): ResearchArtifact => ({
  id: row.id,
  type: "research",
  goal: row.goal,
  ideas: row.ideas as unknown as Idea[],
  sources: row.sources as unknown as Source[],
  searchHtml: row.searchHtml ?? undefined,
});

const toDesign = (row: Design): DesignArtifact => ({
  id: row.id,
  type: "design",
  specId: row.specId,
  summary: row.summary,
  files: row.files as unknown as DesignFile[],
  decisions: row.decisions,
});

const toSpec = (row: Spec): SpecArtifact => ({
  id: row.id,
  type: "spec",
  title: row.title,
  description: row.description,
  acceptanceCriteria: row.acceptanceCriteria,
  kind: row.kind,
});

const toCode = (row: Code): CodeArtifact => ({
  id: row.id,
  type: "code",
  specId: row.specId,
  revision: row.revision,
  previousReviewId: row.previousReviewId ?? undefined,
  files: row.files as unknown as CodeFile[],
});

const toReview = (row: Review): ReviewArtifact => ({
  id: row.id,
  type: "review",
  specId: row.specId,
  codeId: row.codeId,
  passed: row.passed,
  feedback: row.feedback,
  tests: row.tests ?? undefined,
  testOutput: row.testOutput ?? undefined,
});

const toTask = (row: TaskRow): Task => ({
  id: row.id,
  goal: row.goal ?? undefined,
  researchId: row.researchId ?? undefined,
  ideaIndex: row.ideaIndex ?? undefined,
  specId: row.specId ?? undefined,
  specNote: row.specNote ?? undefined,
  designId: row.designId ?? undefined,
  status: row.status,
  loop: row.loop,
  totalCostUsd: row.totalCostUsd.toNumber(),
  lastCodeId: row.lastCodeId ?? undefined,
  lastReviewId: row.lastReviewId ?? undefined,
  prUrl: row.prUrl ?? undefined,
  error: row.error ?? undefined,
});

// The best name so far: the spec's title, or the customer's own words until there is one.
const toSummary = (row: TaskRow & { spec: { title: string } | null }): TaskSummary => ({
  ...toTask(row),
  title: row.spec?.title ?? row.goal ?? "Untitled",
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const toLlmCall = (row: LlmCall): LlmCallInfo => ({
  id: row.id,
  department: row.department,
  provider: row.provider,
  model: row.model,
  inputTokens: row.inputTokens,
  outputTokens: row.outputTokens,
  usageEstimated: row.usageEstimated,
  costUsd: row.costUsd.toNumber(),
  durationMs: row.durationMs,
  codeId: row.codeId ?? undefined,
  reviewId: row.reviewId ?? undefined,
  createdAt: row.createdAt.toISOString(),
});

export const saveResearch = async ({ type, ...data }: Omit<ResearchArtifact, "id">): Promise<ResearchArtifact> => {
  return toResearch(
    await prisma.research.create({ data: { ...data, ideas: json(data.ideas), sources: json(data.sources) } }),
  );
};

export const getResearch = async (id: string): Promise<ResearchArtifact> => {
  const row = await prisma.research.findUnique({ where: { id } });
  if (!row) throw new NotFoundError(`No research found for id "${id}"`);
  return toResearch(row);
};

export const saveDesign = async ({ type, ...data }: Omit<DesignArtifact, "id">): Promise<DesignArtifact> => {
  return toDesign(await prisma.design.create({ data: { ...data, files: json(data.files) } }));
};

export const getDesign = async (id: string): Promise<DesignArtifact> => {
  const row = await prisma.design.findUnique({ where: { id } });
  if (!row) throw new NotFoundError(`No design found for id "${id}"`);
  return toDesign(row);
};

export const saveSpec = async ({ type, ...data }: Omit<SpecArtifact, "id">): Promise<SpecArtifact> => {
  return toSpec(await prisma.spec.create({ data }));
};

export const getSpec = async (id: string): Promise<SpecArtifact> => {
  const row = await prisma.spec.findUnique({ where: { id } });
  if (!row) throw new NotFoundError(`No spec found for id "${id}"`);
  return toSpec(row);
};

export const saveCode = async ({ type, ...data }: Omit<CodeArtifact, "id">): Promise<CodeArtifact> => {
  return toCode(await prisma.code.create({ data: { ...data, files: json(data.files) } }));
};

export const getCode = async (id: string): Promise<CodeArtifact> => {
  const row = await prisma.code.findUnique({ where: { id } });
  if (!row) throw new NotFoundError(`No code found for id "${id}"`);
  return toCode(row);
};

export const saveReview = async ({ type, ...data }: Omit<ReviewArtifact, "id">): Promise<ReviewArtifact> => {
  return toReview(await prisma.review.create({ data }));
};

export const getReview = async (id: string): Promise<ReviewArtifact> => {
  const row = await prisma.review.findUnique({ where: { id } });
  if (!row) throw new NotFoundError(`No review found for id "${id}"`);
  return toReview(row);
};

// Records one LLM call's metrics, linked to its task and to the code or review it produced.
export const saveLlmCall = async (
  { text, search, ...metrics }: LlmResult,
  link: { taskId: string; codeId?: string; reviewId?: string },
): Promise<void> => {
  await prisma.llmCall.create({ data: { ...metrics, ...link } });
};

// Task state. A new task has loop 0 and $0 spent (DB defaults).
export const createTask = async (data: Pick<Task, "status" | "goal" | "specId">): Promise<Task> => {
  return toTask(await prisma.task.create({ data }));
};

export const getTask = async (id: string): Promise<Task> => {
  const row = await prisma.task.findUnique({ where: { id } });
  if (!row) throw new NotFoundError(`No task found for id "${id}"`);
  return toTask(row);
};

export const updateTask = async (
  id: string,
  data: Partial<Omit<Task, "id">>,
): Promise<Task> => {
  return toTask(await prisma.task.update({ where: { id }, data }));
};

// A person's answer, applied only if the task is still waiting for it. Checked and changed in one
// statement, so a double click can't start the next step twice.
export const answerTask = async (
  id: string,
  waitingAt: TaskStatus,
  data: Partial<Pick<Task, "status" | "ideaIndex">> & { specNote?: string | null },
): Promise<boolean> => {
  const { count } = await prisma.task.updateMany({ where: { id, status: waitingAt }, data });
  return count === 1;
};

// Clears the error so the task can run again. False if there was none — checked and cleared in
// one statement, so a double click can't start (and pay for) the same step twice.
export const clearTaskError = async (id: string): Promise<boolean> => {
  const { count } = await prisma.task.updateMany({
    where: { id, error: { not: null } },
    data: { error: null },
  });
  return count === 1;
};

// Newest first.
export const listTasks = async (filter: { limit: number; status?: TaskStatus }): Promise<TaskSummary[]> => {
  const rows = await prisma.task.findMany({
    where: { status: filter.status },
    include: { spec: { select: { title: true } } },
    orderBy: { createdAt: "desc" },
    take: filter.limit,
  });
  return rows.map(toSummary);
};

// The whole history of one task: its current spec, and everything made from it.
export const getTaskDetails = async (id: string): Promise<TaskDetails> => {
  const oldestFirst = { orderBy: { createdAt: "asc" as const } };
  const row = await prisma.task.findUnique({
    where: { id },
    include: {
      research: true,
      design: true,
      llmCalls: oldestFirst,
      spec: { include: { codes: oldestFirst, reviews: oldestFirst } },
    },
  });
  if (!row) throw new NotFoundError(`No task found for id "${id}"`);

  return {
    task: toSummary(row),
    research: row.research ? toResearch(row.research) : undefined,
    spec: row.spec ? toSpec(row.spec) : undefined,
    design: row.design ? toDesign(row.design) : undefined,
    codes: (row.spec?.codes ?? []).map(toCode),
    reviews: (row.spec?.reviews ?? []).map(toReview),
    llmCalls: row.llmCalls.map(toLlmCall),
  };
};
