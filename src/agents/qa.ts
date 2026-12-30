import type { CodeArtifact, ReviewArtifact, SpecArtifact } from "../../docs/office-contracts.js";
import { LOGIC_FILE } from "./app-rules.js";
import { lastCodeBlock } from "./code-block.js";
import { MODULE_FILE } from "./dev.js";
import { printFiles } from "./reply.js";

// What the tests import, and the name they are saved under next to it.
export const testedFile = (spec: Pick<SpecArtifact, "kind">) => {
  return spec.kind === "app"
    ? { code: LOGIC_FILE, tests: "logic.test.js", language: "js" }
    : { code: MODULE_FILE, tests: "code.test.ts", language: "ts" };
};

// Pure prompt builder — same "resolve by ID, pass only what's needed" rule as dev.ts.
export const buildQaPrompt = (spec: SpecArtifact, code: CodeArtifact): string => {
  const criteria = spec.acceptanceCriteria.map((c) => `- ${c}`).join("\n");
  const app = spec.kind === "app";
  const target = testedFile(spec);

  return [
    `You are the review department, checking the build department's work.`,
    `Title: ${spec.title}`,
    `Description: ${spec.description}`,
    `Acceptance criteria:`,
    criteria,
    ``,
    `Code to review:`,
    app ? printFiles(code.files) : `\`\`\`\n${code.files[0]?.content}\n\`\`\``,
    ``,
    ...(app
      ? [
          `Read the screen code as a user would use it: follow each criterion from the click or key`,
          `press to what appears on the page. Fail it for a criterion that isn't met, a broken`,
          `control or a crash. Don't fail it for taste.`,
          ``,
        ]
      : []),
    `Reply with "PASS" or "FAIL" on the first line.`,
    `On following lines, explain briefly why, citing any unmet acceptance criteria.`,
    `If PASS, end with one \`\`\`${target.language} block of tests that prove it. They will be run, and the code`,
    `only passes if they do. Rules for the tests:`,
    `- Use only "node:test" and "node:assert/strict", and import the code from "./${target.code}".`,
    app
      ? `- Test the rules in ${target.code} for every criterion that has any there. There is no DOM.`
      : `- At least one test per acceptance criterion, named after it.`,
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
