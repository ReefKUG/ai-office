import { beforeEach, describe, expect, it, vi } from "vitest";

// llm.ts creates SDK clients at import time (they need API keys), so stub the SDKs out.
vi.mock("@anthropic-ai/sdk", () => ({ default: class {} }));
vi.mock("openai", () => ({ default: class {} }));
vi.mock("@google/generative-ai", () => ({ GoogleGenerativeAI: class {} }));
vi.mock("@mistralai/mistralai", () => ({ Mistral: class {} }));

const { estimateTokens, googleOutputTokens, usageOrEstimate, wasTruncated } = await import("../src/llm.js");

describe("wasTruncated", () => {
  it.each(["max_tokens", "length", "MAX_TOKENS", "model_length"])("detects cut-off reason %s", (reason) => {
    expect(wasTruncated(reason)).toBe(true);
  });

  it.each(["end_turn", "stop", "STOP", "SAFETY", null, undefined])("treats %s as not truncated", (reason) => {
    expect(wasTruncated(reason)).toBe(false);
  });
});

describe("usageOrEstimate", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("passes reported usage through unchanged and doesn't flag it", () => {
    expect(usageOrEstimate({ input: 120, output: 40 }, "prompt", "text")).toEqual({
      inputTokens: 120,
      outputTokens: 40,
      usageEstimated: false,
    });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("keeps a reported 0 — only a missing value is estimated", () => {
    expect(usageOrEstimate({ input: 10, output: 0 }, "prompt", "").usageEstimated).toBe(false);
  });

  it("estimates missing usage from the text instead of recording $0, and flags it", () => {
    const usage = usageOrEstimate({}, "x".repeat(400), "y".repeat(100));
    expect(usage).toEqual({ inputTokens: 100, outputTokens: 25, usageEstimated: true });
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it("estimates only the missing half when usage is partial", () => {
    const usage = usageOrEstimate({ input: 7, output: null }, "prompt", "y".repeat(8));
    expect(usage).toEqual({ inputTokens: 7, outputTokens: 2, usageEstimated: true });
  });
});

describe("estimateTokens", () => {
  it("rounds up so the budget errs on the safe side", () => {
    expect(estimateTokens("abcde")).toBe(2); // 5 chars / 4 = 1.25 -> 2
    expect(estimateTokens("")).toBe(0);
  });
});

describe("googleOutputTokens", () => {
  it("adds thinking tokens, which are billed as output", () => {
    expect(googleOutputTokens({ candidatesTokenCount: 50, thoughtsTokenCount: 200 })).toBe(250);
    expect(googleOutputTokens({ candidatesTokenCount: 50 })).toBe(50);
  });

  it("stays undefined when usage is missing, so it gets estimated", () => {
    expect(googleOutputTokens(undefined)).toBeUndefined();
    expect(googleOutputTokens({})).toBeUndefined();
  });
});
