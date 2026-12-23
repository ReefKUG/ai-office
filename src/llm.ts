import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { Mistral } from "@mistralai/mistralai";
import { DEPARTMENTS, PRICES, type Department } from "./config.js";

const anthropic = new Anthropic();
const openai = new OpenAI();
const google = new GoogleGenerativeAI(process.env.GOOGLE_API_KEY ?? "");
const mistral = new Mistral({ apiKey: process.env.MISTRAL_API_KEY ?? "" });

export interface LlmResult {
  department: Department;
  provider: string;
  model: string;
  text: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  durationMs: number;
  usageEstimated: boolean; // true when the provider didn't report tokens and we estimated them
}

// ~4 characters per token for English text and code. Rounded up so the budget errs on the safe side.
const CHARS_PER_TOKEN = 4;
export const estimateTokens = (text: string): number => {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
};

// Providers occasionally omit usage. Recording 0 would make the call look free and let spend slip
// past BUDGET_CAP_USD, so missing counts are estimated from the text and the call is flagged.
export const usageOrEstimate = (
  reported: { input?: number | null; output?: number | null },
  prompt: string,
  text: string,
): { inputTokens: number; outputTokens: number; usageEstimated: boolean } => {
  const usageEstimated = reported.input == null || reported.output == null;
  if (usageEstimated) console.warn("[llm] provider returned no token usage — estimating from text length");
  return {
    inputTokens: reported.input ?? estimateTokens(prompt),
    outputTokens: reported.output ?? estimateTokens(text),
    usageEstimated,
  };
};

const costOf = (model: string, inputTokens: number, outputTokens: number) => {
  const price = PRICES[model];
  if (!price) throw new Error(`No price entry for model "${model}" in config.ts`);
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
};

export const callLlm = async (
  department: Department,
  prompt: string,
): Promise<LlmResult> => {
  const { provider, model } = DEPARTMENTS[department];
  const start = Date.now();

  if (provider === "anthropic") {
    const response = await anthropic.messages.create({
      model,
      max_tokens: 4096,
      messages: [{ role: "user", content: prompt }],
    });
    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    return {
      department,
      provider,
      model,
      text,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      costUsd: costOf(model, response.usage.input_tokens, response.usage.output_tokens),
      durationMs: Date.now() - start,
      usageEstimated: false, // Anthropic always reports usage
    };
  }

  if (provider === "openai") {
    const response = await openai.chat.completions.create({
      model,
      messages: [{ role: "user", content: prompt }],
    });
    const text = response.choices[0]?.message?.content ?? "";
    const usage = usageOrEstimate(
      { input: response.usage?.prompt_tokens, output: response.usage?.completion_tokens },
      prompt,
      text,
    );
    return {
      department,
      provider,
      model,
      text,
      ...usage,
      costUsd: costOf(model, usage.inputTokens, usage.outputTokens),
      durationMs: Date.now() - start,
    };
  }

  if (provider === "google") {
    const response = await google.getGenerativeModel({ model }).generateContent(prompt);
    const text = response.response.text();
    const meta = response.response.usageMetadata;
    const usage = usageOrEstimate(
      { input: meta?.promptTokenCount, output: meta?.candidatesTokenCount },
      prompt,
      text,
    );
    return {
      department,
      provider,
      model,
      text,
      ...usage,
      costUsd: costOf(model, usage.inputTokens, usage.outputTokens),
      durationMs: Date.now() - start,
    };
  }

  const response = await mistral.chat.complete({
    model,
    messages: [{ role: "user", content: prompt }],
  });
  const firstContent = response.choices?.[0]?.message?.content;
  const text = typeof firstContent === "string" ? firstContent : "";
  const usage = usageOrEstimate(
    { input: response.usage?.promptTokens, output: response.usage?.completionTokens },
    prompt,
    text,
  );
  return {
    department,
    provider,
    model,
    text,
    ...usage,
    costUsd: costOf(model, usage.inputTokens, usage.outputTokens),
    durationMs: Date.now() - start,
  };
};
