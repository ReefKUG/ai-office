import type {
  CodeArtifact,
  CodeFile,
  DesignArtifact,
  ReviewArtifact,
  SpecArtifact,
} from "../../docs/office-contracts.js";
import { APP_RULES } from "./app-rules.js";
import { lastCodeBlock } from "./code-block.js";
import { FILE_FORMAT, parseFiles, printFiles, ReplyError } from "./reply.js";

// Pure prompt builder — the orchestrator resolves artifact IDs and passes in only
// the objects this prompt needs, per the "reference by ID, never embed" rule.
// On a retry, `revision` is the code QA rejected plus that review — Dev fixes its own
// code instead of rewriting from scratch (which risks breaking what already worked).
export interface Revision {
  code: CodeArtifact;
  review: ReviewArtifact;
}

export const MODULE_FILE = "code.ts";

const MODULE_RULES = [
  `Write one self-contained TypeScript module (Node.js 22, ESM). No npm packages.`,
  `Use named exports for everything the spec asks for.`,
];

const describeDesign = (design: DesignArtifact): string[] => [
  ``,
  `The architecture department's plan. Follow it:`,
  design.summary,
  ...design.files.map((f) => `- ${f.path}: ${f.purpose}`),
  ...design.decisions.map((d) => `- ${d}`),
];

export const buildDevPrompt = (spec: SpecArtifact, design?: DesignArtifact, revision?: Revision): string => {
  const app = spec.kind === "app";
  return [
    revision
      ? `You are the build department. Revise your code to address QA feedback.`
      : `You are the build department. Write code that satisfies this spec.`,
    `Title: ${spec.title}`,
    `Description: ${spec.description}`,
    `Acceptance criteria:`,
    ...spec.acceptanceCriteria.map((c) => `- ${c}`),
    ...(design ? describeDesign(design) : []),
    ``,
    ...(revision
      ? [
          `Your previous code:`,
          app ? printFiles(revision.code.files) : `\`\`\`\n${revision.code.files[0]?.content}\n\`\`\``,
          ``,
          `QA feedback on it:`,
          revision.review.feedback,
          ``,
          `Fix what QA reported and keep everything that already works.`,
        ]
      : []),
    ...(app
      ? [
          `Rules:`,
          ...APP_RULES.map((rule) => `- ${rule}`),
          ``,
          ...FILE_FORMAT,
          revision
            ? `Send only the files you change, each one in full. The others stay as they are.`
            : `Send every file. Respond with only the files, no explanation.`,
        ]
      : [
          ...MODULE_RULES,
          `Respond with only the ${revision ? "full revised " : ""}code, no explanation.`,
        ]),
  ].join("\n");
};

// A revision holds only the changed files, which saves most of its output tokens.
const mergeFiles = (before: CodeFile[], changed: CodeFile[]): CodeFile[] => {
  const files = new Map([...before, ...changed].map((f) => [f.path, f]));
  return [...files.values()];
};

export const toCodeArtifact = (
  spec: Pick<SpecArtifact, "id" | "kind">,
  revision: number,
  text: string,
  previous?: Revision,
): Omit<CodeArtifact, "id"> => {
  const base = { type: "code" as const, specId: spec.id, revision, previousReviewId: previous?.review.id };
  if (spec.kind === "module") {
    return { ...base, files: [{ path: MODULE_FILE, content: lastCodeBlock(text) ?? text.trim() }] };
  }
  const written = parseFiles(text);
  if (!written.length) throw new ReplyError("Build's reply had no complete files in it");
  return { ...base, files: mergeFiles(previous?.code.files ?? [], written) };
};
