import type { CodeArtifact, ReviewArtifact, SpecArtifact } from "../../docs/office-contracts.js";
import { lastCodeBlock } from "./code-block.js";

// Pure prompt builder — same "resolve by ID, pass only what's needed" rule as dev.ts.
export const buildQaPrompt = (spec: SpecArtifact, code: CodeArtifact): string => {
  const criteria = spec.acceptanceCriteria.map((c) => `- ${c}`).join("\n");

  return [
    `You are the review department, checking the build department's work.`,
    `Title: ${spec.title}`,
    `Description: ${spec.description}`,
    `Acceptance criteria:`,
    criteria,
    ``,
    `Code to review:`,
    "```",
    code.code,
    "```",
    ``,
    `Reply with "PASS" or "FAIL" on the first line.`,
    `On following lines, explain briefly why, citing any unmet acceptance criteria.`,
    `If PASS, end with one \`\`\`ts block of tests that prove it. They will be run, and the code`,
    `only passes if they do. Rules for the tests:`,
    `- Use only "node:test" and "node:assert/strict", and import the code from "./code.ts".`,
    `- At least one test per acceptance criterion, named after it.`,
    `- Work out expected values from the spec, not from what the code does.`,
    `- Test only what the spec asks for.`,
  ].join("\n");
};

export interface QaResponse {
  passed: boolean; // QA's opinion — the test run has the final say
  feedback: string;
  tests?: string;
}

export const parseQaResponse = (text: string): QaResponse => {
  const [firstLine, ...rest] = text.trim().split("\n");
  const body = rest.join("\n");
  const passed = firstLine?.trim().toUpperCase().startsWith("PASS") ?? false;
  const tests = passed ? lastCodeBlock(body) : undefined;
  // Tests are stored on their own, so keep them out of the feedback.
  const feedback = tests ? body.slice(0, body.lastIndexOf("```", body.indexOf(tests))) : body;
  return { passed, feedback: feedback.trim(), tests };
};

export const toReviewArtifact = (
  specId: string,
  codeId: string,
  review: Pick<ReviewArtifact, "passed" | "feedback" | "tests" | "testOutput">,
): Omit<ReviewArtifact, "id"> => ({
  type: "review",
  specId,
  codeId,
  ...review,
});
