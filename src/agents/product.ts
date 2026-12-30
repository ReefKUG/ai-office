import type { Idea, SpecArtifact } from "../../docs/office-contracts.js";
import { parseJson, readText, readTexts } from "./reply.js";

export interface ProductBrief {
  goal: string;
  idea?: Idea; // the one a person picked, if Research was asked
  rejected?: { spec: SpecArtifact; note: string }; // the last draft, and what to change in it
}

export const buildProductPrompt = ({ goal, idea, rejected }: ProductBrief): string => {
  return [
    `You are the product department of a small software office. Write the spec for a web app.`,
    `The customer's goal:`,
    `"""`,
    goal,
    `"""`,
    ...(idea ? [``, `The idea they picked: ${idea.title}`, idea.pitch, `Why: ${idea.why}`] : []),
    ...(rejected
      ? [
          ``,
          `Your last draft:`,
          `${rejected.spec.title}: ${rejected.spec.description}`,
          ...rejected.spec.acceptanceCriteria.map((c) => `- ${c}`),
          ``,
          `The customer wants this changed:`,
          `"""`,
          rejected.note,
          `"""`,
        ]
      : []),
    ``,
    `The app runs in the browser alone: no server, no accounts, no external services.`,
    `Make it a complete product someone would use, not a demo of one function: the main task from`,
    `start to finish, editing and deleting, empty states, and handling of wrong input.`,
    `Leave out anything the goal doesn't need.`,
    ``,
    `Write in the language of the goal. Reply with only this JSON in a \`\`\`json block:`,
    `{ "title": "product name", "description": "what it is, who uses it and how, 3-6 sentences",`,
    `"acceptanceCriteria": ["6 to 10 rules, each one checkable, with concrete values"] }`,
  ].join("\n");
};

export const toSpecArtifact = (text: string): Omit<SpecArtifact, "id"> => {
  const reply = parseJson(text);
  return {
    type: "spec",
    kind: "app",
    title: readText(reply, "title"),
    description: readText(reply, "description"),
    acceptanceCriteria: readTexts(reply, "acceptanceCriteria"),
  };
};
