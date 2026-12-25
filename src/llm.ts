import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { Mistral } from "@mistralai/mistralai";
import { DEPARTMENTS, MAX_OUTPUT_TOKENS, PRICES, type Department } from "./config.js";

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

// Stop reasons meaning "cut off at the output limit", across all four providers:
// Anthropic "max_tokens", OpenAI/Mistral "length", Google "MAX_TOKENS", Mistral "model_length".
const TRUNCATED_REASONS = new Set(["max_tokens", "length", "MAX_TOKENS", "model_length"]);

export const wasTruncated = (stopReason: string | null | undefined): boolean => {
  return stopReason != null && TRUNCATED_REASONS.has(stopReason);
};

// Truncated code is incomplete, so QA will reject it — make that visible instead of silent.
const warnIfTruncated = (department: Department, stopReason: string | null | undefined): void => {
  if (wasTruncated(stopReason)) {
    console.warn(`[llm] ${department} response hit MAX_OUTPUT_TOKENS (${MAX_OUTPUT_TOKENS}) — output truncated`);
  }
};

// Google bills thinking tokens as output but reports them apart from the answer's tokens
// (and the SDK's types don't know the field yet), so counting only the answer undercounts cost.
export const googleOutputTokens = (
  meta: { candidatesTokenCount?: number; thoughtsTokenCount?: number } | undefined,
): number | undefined => {
  if (meta?.candidatesTokenCount == null) return undefined;
  return meta.candidatesTokenCount + (meta.thoughtsTokenCount ?? 0);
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
      max_tokens: MAX_OUTPUT_TOKENS,
      messages: [{ role: "user", content: prompt }],
    });
    warnIfTruncated(department, response.stop_reason);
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
      max_completion_tokens: MAX_OUTPUT_TOKENS,
      messages: [{ role: "user", content: prompt }],
    });
    warnIfTruncated(department, response.choices[0]?.finish_reason);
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
    const response = await google
      .getGenerativeModel({ model, generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS } })
      .generateContent(prompt);
    warnIfTruncated(department, response.response.candidates?.[0]?.finishReason);
    const text = response.response.text();
    const meta = response.response.usageMetadata;
    const usage = usageOrEstimate(
      { input: meta?.promptTokenCount, output: googleOutputTokens(meta) },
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
    maxTokens: MAX_OUTPUT_TOKENS,
    messages: [{ role: "user", content: prompt }],
  });
  warnIfTruncated(department, response.choices?.[0]?.finishReason);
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
