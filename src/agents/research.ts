import type { ResearchArtifact, Source } from "../../docs/office-contracts.js";
import { parseJson, readObjects, readText } from "./reply.js";

// Research searches the web (Gemini with Google Search) and suggests what to build.
export const buildResearchPrompt = (goal: string): string => {
  return [
    `You are the research department of a small software office.`,
    `A customer came in with this goal:`,
    `"""`,
    goal,
    `"""`,
    ``,
    `Search the web for what people talk about and complain about around this goal now: recent`,
    `news, discussions, reviews of existing tools. Then suggest 3 clearly different products.`,
    `Each must be useful as a small web app that runs in the browser alone: no server, no`,
    `accounts, no paid data. If the goal already names a product, suggest 3 takes on it.`,
    ``,
    `Write in the language of the goal. Reply with only this JSON in a \`\`\`json block:`,
    `{ "ideas": [{ "title": "short name", "pitch": "what it does and for whom, 1-2 sentences",`,
    `"why": "what you found that makes it worth building, 1-2 sentences" }] }`,
  ].join("\n");
};

export const toResearchArtifact = (
  goal: string,
  text: string,
  search: { sources: Source[]; searchHtml?: string } = { sources: [] },
): Omit<ResearchArtifact, "id"> => {
  const ideas = readObjects(parseJson(text), "ideas").map((idea) => ({
    title: readText(idea, "title"),
    pitch: readText(idea, "pitch"),
    why: readText(idea, "why"),
  }));
  return { type: "research", goal, ideas: ideas.slice(0, 4), ...search };
};
