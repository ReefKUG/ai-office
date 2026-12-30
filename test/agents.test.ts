import { describe, expect, it } from "vitest";
import { lastCodeBlock } from "../src/agents/code-block.js";
import { buildDevPrompt, toCodeArtifact } from "../src/agents/dev.js";
import { buildQaPrompt, parseQaResponse } from "../src/agents/qa.js";
import type { CodeArtifact, ReviewArtifact, SpecArtifact } from "../docs/office-contracts.js";

const spec: SpecArtifact = {
  id: "spec-1",
  type: "spec",
  title: "FizzBuzz",
  description: "Return FizzBuzz output for 1..n.",
  acceptanceCriteria: ["Multiples of 3 return 'Fizz'", "Multiples of 5 return 'Buzz'"],
  kind: "module",
};

describe("buildDevPrompt", () => {
  it("includes the spec and every acceptance criterion", () => {
    const prompt = buildDevPrompt(spec);
    expect(prompt).toContain("FizzBuzz");
    expect(prompt).toContain("- Multiples of 3 return 'Fizz'");
    expect(prompt).toContain("- Multiples of 5 return 'Buzz'");
    expect(prompt).not.toContain("QA feedback");
  });

  const code: CodeArtifact = {
    id: "code-1",
    type: "code",
    specId: spec.id,
    revision: 1,
    files: [{ path: "code.ts", content: "const fizz = (n) => (n % 3 === 0 ? 'Fizz' : n);" }],
  };
  const review: ReviewArtifact = {
    id: "review-1",
    type: "review",
    specId: spec.id,
    codeId: code.id,
    passed: false,
    feedback: "15 returns 'Fizz' instead of 'FizzBuzz'",
  };

  it("includes the previous code and QA's feedback on it on a retry", () => {
    const prompt = buildDevPrompt(spec, undefined, { code, review });
    expect(prompt).toContain("Your previous code:");
    expect(prompt).toContain(code.files[0]!.content);
    expect(prompt).toContain("QA feedback on it:");
    expect(prompt).toContain(review.feedback);
  });

  it("never leaks artifact IDs into the prompt", () => {
    expect(buildDevPrompt(spec)).not.toContain(spec.id);
    const retry = buildDevPrompt(spec, undefined, { code, review });
    for (const id of [spec.id, code.id, review.id]) expect(retry).not.toContain(id);
  });
});

describe("buildQaPrompt", () => {
  it("includes the code under review", () => {
    const code: CodeArtifact = { id: "code-1", type: "code", specId: spec.id, revision: 1, files: [{ path: "code.ts", content: "const x = 1;" }] };
    expect(buildQaPrompt(spec, code)).toContain("const x = 1;");
  });
});

describe("lastCodeBlock", () => {
  it("returns the last block, without its fence", () => {
    expect(lastCodeBlock("a\n```ts\nold\n```\nb\n```typescript\nconst x = 1;\n```\n")).toBe("const x = 1;");
  });

  it("handles a truncated reply and Windows line endings", () => {
    expect(lastCodeBlock("```ts\nconst x = 1;")).toBe("const x = 1;");
    expect(lastCodeBlock("```ts\r\nconst x = 1;\r\n```\r\n")).toBe("const x = 1;");
  });

  it("returns undefined when there is no fence", () => {
    expect(lastCodeBlock("const x = `a`;")).toBeUndefined();
  });
});

describe("toCodeArtifact", () => {
  it("stores clean code whether or not Build used a fence", () => {
    const files = [{ path: "code.ts", content: "const x = 1;" }];
    expect(toCodeArtifact(spec, 1, "```ts\nconst x = 1;\n```").files).toEqual(files);
    expect(toCodeArtifact(spec, 1, "const x = 1;\n").files).toEqual(files);
  });
});

describe("parseQaResponse", () => {
  it("separates the tests from the feedback", () => {
    expect(parseQaResponse("PASS\nAll good.\n\n```ts\ntest();\n```")).toEqual({
      passed: true,
      feedback: "All good.",
      tests: "test();",
    });
  });

  it("keeps code examples in the feedback of a FAIL", () => {
    const { feedback, tests } = parseQaResponse("FAIL\nTry:\n```ts\nfix();\n```");
    expect(feedback).toContain("fix();");
    expect(tests).toBeUndefined();
  });

  it("reads PASS from the first line and the rest as feedback", () => {
    expect(parseQaResponse("PASS\nAll criteria met.")).toEqual({ passed: true, feedback: "All criteria met." });
  });

  it("reads FAIL", () => {
    expect(parseQaResponse("FAIL\nMissing FizzBuzz case.").passed).toBe(false);
  });

  it("is case- and whitespace-tolerant", () => {
    expect(parseQaResponse("  pass.  \n").passed).toBe(true);
  });

  it("treats anything that doesn't start with PASS as a failure", () => {
    expect(parseQaResponse("Looks good to me, PASS").passed).toBe(false);
    expect(parseQaResponse("").passed).toBe(false);
  });
});
