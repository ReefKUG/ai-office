import type { DesignArtifact, SpecArtifact } from "../../docs/office-contracts.js";
import { APP_RULES, LOGIC_FILE, REQUIRED_FILES } from "./app-rules.js";
import { isSafePath, parseJson, readObjects, readText, readTexts, ReplyError } from "./reply.js";

export const buildArchitecturePrompt = (spec: SpecArtifact): string => {
  return [
    `You are the architecture department of a small software office. Plan this web app, so the`,
    `build department can write it without making design decisions. Don't write the code.`,
    `Title: ${spec.title}`,
    `Description: ${spec.description}`,
    `Acceptance criteria:`,
    ...spec.acceptanceCriteria.map((c) => `- ${c}`),
    ``,
    `The office's rules for every app:`,
    ...APP_RULES.map((rule) => `- ${rule}`),
    ``,
    `Use as few files as you can. Reply with only this JSON in a \`\`\`json block:`,
    `{ "summary": "the approach and the data model, 2-4 sentences",`,
    `"files": [{ "path": "index.html", "purpose": "what belongs in it" }],`,
    `"decisions": ["one per function ${LOGIC_FILE} exports: its signature and exact behavior", "other decisions that matter"] }`,
  ].join("\n");
};

export const toDesignArtifact = (specId: string, text: string): Omit<DesignArtifact, "id"> => {
  const reply = parseJson(text);
  const files = readObjects(reply, "files").map((file) => ({
    path: readText(file, "path").replace(/^\.\//, ""),
    purpose: readText(file, "purpose"),
  }));
  for (const { path } of files) {
    if (!isSafePath(path)) throw new ReplyError(`The design has a file path that isn't allowed: "${path}"`);
  }
  for (const path of REQUIRED_FILES) {
    if (!files.some((f) => f.path === path)) throw new ReplyError(`The design is missing ${path}`);
  }
  return { type: "design", specId, summary: readText(reply, "summary"), files, decisions: readTexts(reply, "decisions") };
};
