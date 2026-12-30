import type { CodeArtifact, ReviewArtifact, SpecArtifact, Task } from "../../docs/office-contracts.js";
import type { PullRequestInput } from "../github.js";
import { testedFile } from "./qa.js";

// Delivery needs no LLM: everything a PR says is already in the artifacts, so it costs $0.
export const buildPullRequest = (
  task: Task,
  spec: SpecArtifact,
  code: CodeArtifact,
  review: ReviewArtifact,
): PullRequestInput => {
  // Titles can be in any language; without Latin letters the slug is just "task".
  const slug =
    spec.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "") || "task";
  const name = `${slug}-${task.id.slice(-6)}`;
  const title = spec.title.replace(/\s+/g, " ").trim().slice(0, 100);

  const folder = spec.kind === "app" ? "apps" : "tasks";
  const files = Object.fromEntries(code.files.map((f) => [`${folder}/${name}/${f.path}`, `${f.content}\n`]));
  // Same file names as in the sandbox, so the tests' import still works.
  if (review.tests) files[`${folder}/${name}/${testedFile(spec).tests}`] = `${review.tests}\n`;

  return {
    branch: `office/${name}`,
    title,
    files,
    body: [
      spec.description,
      ``,
      `**Acceptance criteria**`,
      ...spec.acceptanceCriteria.map((c) => `- ${c}`),
      ``,
      `**Review:** ${review.feedback || "passed"}`,
      ``,
      `Tests passed in the sandbox · ${task.loop} build loop(s) · $${task.totalCostUsd.toFixed(4)}`,
      ``,
      `_Written by AI Dev Office (task ${task.id}). Read it before merging._`,
    ].join("\n"),
  };
};
