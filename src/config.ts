export type Provider = "anthropic" | "openai" | "google" | "mistral";

export type Department =
  | "research"
  | "product"
  | "architecture"
  | "build"
  | "review"
  | "delivery";

export interface ModelConfig {
  provider: Provider;
  model: string;
}

// Hardcoded per department until Phase 3 (user picks model per department).
// Provider chosen per department's task shape (research/product/architecture/build/review/delivery).
// Review is deliberately on a different provider than Build so they don't share blind spots.
export const DEPARTMENTS: Record<Department, ModelConfig> = {
  research: { provider: "google", model: "gemini-3.6-flash" },
  product: { provider: "openai", model: "gpt-4o" },
  architecture: { provider: "anthropic", model: "claude-opus-5" },
  build: { provider: "anthropic", model: "claude-sonnet-5" },
  review: { provider: "openai", model: "gpt-4o" },
  delivery: { provider: "mistral", model: "mistral-small-latest" },
};

// $ per 1M tokens, standard tier. Checked against each provider's own pricing page on 2026-12-25:
//   https://platform.claude.com/docs/en/about-claude/pricing (Sonnet 5, Opus 5)
//   https://developers.openai.com/api/docs/pricing
//   https://aistudio.google.com/docs/pricing
//   https://docs.mistral.ai/inference/pricing
export const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5": { input: 5.0, output: 25.0 },
  "claude-sonnet-5": { input: 2.0, output: 10.0 },
  "claude-haiku-4-5": { input: 1.0, output: 5.0 },
  "gpt-4o": { input: 2.5, output: 10.0 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
  // Promo price is 0.75 / 3.75 until 2026-12-31; this is the price from 2027-01-01.
  "gemini-3.6-flash": { input: 1.5, output: 7.5 },
  "mistral-small-latest": { input: 0.15, output: 0.6 }, // "latest" is an alias (Mistral Small 4 today) — recheck if it moves
};

// Stop the Build <-> Review loop once total spend on a task crosses this.
export const BUDGET_CAP_USD = 1.0;

// Max Build <-> Review iterations before giving up on a task.
export const MAX_REVIEW_LOOPS = 3;

// Cap on output tokens per LLM call. Output is the expensive side, and BUDGET_CAP_USD is
// only checked between calls — this bounds a single call. Build writes whole apps.
export const MAX_OUTPUT_TOKENS: Record<Department, number> = {
  research: 8192, // includes Gemini's thinking tokens
  product: 4096,
  architecture: 4096,
  build: 16_000,
  review: 8192,
  delivery: 4096,
};

// Google Search, used by Research. $14 per 1,000 queries after 5,000 free ones a month; every
// query is counted at full price, so the budget errs on the safe side. Checked on 2026-12-30:
//   https://ai.google.dev/gemini-api/docs/google-search
export const SEARCH_QUERY_USD = 0.014;

// Docker sandbox that runs Review's tests. Needs Node 22.7+ to run TypeScript directly.
export const SANDBOX_IMAGE = process.env["SANDBOX_IMAGE"] ?? "node:22-alpine";
export const SANDBOX_TIMEOUT_MS = 30_000;
export const SANDBOX_OUTPUT_CHARS = 3000;

// Repo that finished code is delivered to, as a PR. Off unless GITHUB_REPO is set.
export const GITHUB_REPO = process.env["GITHUB_REPO"] ?? ""; // "owner/name"
export const GITHUB_API_URL = process.env["GITHUB_API_URL"] ?? "https://api.github.com";
