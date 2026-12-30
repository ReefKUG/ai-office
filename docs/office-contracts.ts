// Artifact contracts. Departments hand off these documents, never raw conversations.
// Artifacts reference each other by ID (specId, codeId, ...) — never embed each other.
// The orchestrator resolves IDs and builds each agent's prompt with only the pieces it needs.

// What the office can make: a web app of several files, or a single TypeScript module.
export type ProductKind = "app" | "module";

export interface Idea {
  title: string;
  pitch: string; // what it is and who it is for
  why: string; // what Research found that makes it worth building
}

export interface Source {
  title: string;
  url: string;
}

export interface ResearchArtifact {
  id: string;
  type: "research";
  goal: string;
  ideas: Idea[];
  sources: Source[];
  searchHtml?: string; // Google requires showing this next to grounded results
}

export interface SpecArtifact {
  id: string;
  type: "spec";
  title: string;
  description: string;
  acceptanceCriteria: string[];
  kind: ProductKind;
}

export interface DesignFile {
  path: string;
  purpose: string;
}

export interface DesignArtifact {
  id: string;
  type: "design";
  specId: string;
  summary: string;
  files: DesignFile[];
  decisions: string[]; // including the functions logic.js exports
}

export interface CodeFile {
  path: string;
  content: string;
}

export interface CodeArtifact {
  id: string;
  type: "code";
  specId: string;
  revision: number; // 1 on first Dev pass, incremented on each revision
  previousReviewId?: string; // the review this revision was written in response to
  files: CodeFile[];
}

export interface ReviewArtifact {
  id: string;
  type: "review";
  specId: string;
  codeId: string;
  passed: boolean;
  feedback: string;
  tests?: string; // tests QA wrote for this code; missing when QA rejected it by reading
  testOutput?: string; // what those tests printed in the sandbox
}

export type Artifact = ResearchArtifact | SpecArtifact | DesignArtifact | CodeArtifact | ReviewArtifact;

// Orchestrator state — not an artifact. Tracks where a task is in the office.
export type TaskStatus =
  | "RESEARCHING"
  | "CHOOSING_IDEA" // waits for a person to pick an idea
  | "SPECIFYING"
  | "APPROVING_SPEC" // waits for a person to approve the spec
  | "DESIGNING"
  | "BUILDING"
  | "REVIEWING"
  | "PASSED"
  | "FAILED_MAX_LOOPS"
  | "FAILED_BUDGET"
  | "DELIVERING"; // Review passed, the PR isn't open yet

export interface Task {
  id: string;
  goal?: string; // what the customer asked for; missing when the task started from a full spec
  researchId?: string;
  ideaIndex?: number;
  specId?: string; // missing until Product has written one
  specNote?: string;
  designId?: string;
  status: TaskStatus;
  loop: number; // Build passes done so far
  totalCostUsd: number;
  lastCodeId?: string;
  lastReviewId?: string;
  prUrl?: string; // the pull request Delivery opened
  error?: string; // set when a step failed on every attempt; the task waits for a manual retry
}

// What the API returns to the dashboard. Dates are ISO strings, as they arrive in JSON.

// GET /tasks — one row per task.
export interface TaskSummary extends Task {
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface LlmCallInfo {
  id: string;
  department: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  usageEstimated: boolean;
  costUsd: number;
  durationMs: number;
  codeId?: string; // set for Build calls
  reviewId?: string; // set for Review calls
  createdAt: string;
}

// GET /tasks/:id/details — everything that happened, oldest first.
export interface TaskDetails {
  task: TaskSummary;
  research?: ResearchArtifact;
  spec?: SpecArtifact;
  design?: DesignArtifact;
  codes: CodeArtifact[];
  reviews: ReviewArtifact[];
  llmCalls: LlmCallInfo[];
}

// GET /departments
export interface DepartmentInfo {
  department: string;
  active: boolean; // false = planned, not built yet (or delivery without GITHUB_REPO)
  provider?: string; // no provider/model = works without an LLM
  model?: string;
  pricePerMillionTokens?: { input: number; output: number };
}

// GET /stats
export interface OfficeStats {
  totalCostUsd: number;
  tasksByStatus: Partial<Record<TaskStatus, number>>;
  stuckTasks: number; // tasks with an error, waiting for a retry
  avgCostPerPassedTaskUsd: number | null; // null until a task passes
  avgLoopsPerPassedTask: number | null;
  departments: {
    department: string;
    provider: string;
    model: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    avgDurationMs: number;
  }[];
}
