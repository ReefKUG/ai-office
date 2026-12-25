import type { CodeArtifact, ReviewArtifact, SpecArtifact } from "../../docs/office-contracts.js";
import { lastCodeBlock } from "./code-block.js";

// Pure prompt builder — the orchestrator resolves artifact IDs and passes in only
// the objects this prompt needs, per the "reference by ID, never embed" rule.
// On a retry, `revision` is the code QA rejected plus that review — Dev fixes its own
// code instead of rewriting from scratch (which risks breaking what already worked).
export interface Revision {
  code: CodeArtifact;
  review: ReviewArtifact;
}

// The sandbox runs one file with no npm packages, so both departments agree on that shape.
const CODE_RULES = [
  `Write one self-contained TypeScript module (Node.js 22, ESM). No npm packages.`,
  `Use named exports for everything the spec asks for.`,
];

export const buildDevPrompt = (spec: SpecArtifact, revision?: Revision): string => {
  const criteria = spec.acceptanceCriteria.map((c) => `- ${c}`).join("\n");

  if (!revision) {
    return [
      `You are the build department. Write code that satisfies this spec.`,
      `Title: ${spec.title}`,
      `Description: ${spec.description}`,
      `Acceptance criteria:`,
      criteria,
      ``,
      ...CODE_RULES,
      `Respond with only the code, no explanation.`,
    ].join("\n");
  }

  return [
    `You are the build department. Revise your code to address QA feedback.`,
    `Title: ${spec.title}`,
    `Description: ${spec.description}`,
    `Acceptance criteria:`,
    criteria,
    ``,
    `Your previous code:`,
    "```",
    revision.code.code,
    "```",
    ``,
    `QA feedback on it:`,
    revision.review.feedback,
    ``,
    `Fix what QA reported and keep everything that already works.`,
    ...CODE_RULES,
    `Respond with only the full revised code, no explanation.`,
  ].join("\n");
};

export const toCodeArtifact = (
  specId: string,
  revision: number,
  text: string,
  previousReviewId?: string,
): Omit<CodeArtifact, "id"> => ({
  type: "code",
  specId,
  revision,
  previousReviewId,
  code: lastCodeBlock(text) ?? text.trim(),
});
