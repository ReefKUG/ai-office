import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPullRequest } from "../src/agents/delivery.js";
import { openPullRequest } from "../src/github.js";

const target = { repo: "o/r", token: "secret" };
const input = { branch: "office/x-123456", title: "X", body: "B", files: { "tasks/x/code.ts": "code" } };

// Answers each "METHOD /path" from a table; anything else is a 404, like GitHub.
const mockGithub = (answers: Record<string, unknown>) => {
  const calls: { key: string; body: any }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const key = `${init.method} ${url.split("/repos/o/r")[1]!.split("?")[0]}`;
    calls.push({ key, body: init.body ? JSON.parse(init.body as string) : undefined });
    return key in answers
      ? new Response(JSON.stringify(answers[key]), { status: 200 })
      : new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
  });
  return calls;
};

const repo = {
  "GET /pulls": [],
  "GET ": { default_branch: "main" },
  "GET /git/ref/heads/main": { object: { sha: "base" } },
  "POST /git/trees": { sha: "tree" },
  "POST /git/commits": { sha: "commit" },
  "POST /git/refs": {},
  "POST /pulls": { html_url: "https://github.com/o/r/pull/1" },
};

afterEach(() => vi.unstubAllGlobals());

describe("openPullRequest", () => {
  it("commits the files on a new branch and opens a PR against the default branch", async () => {
    const calls = mockGithub(repo);
    expect(await openPullRequest(target, input)).toBe("https://github.com/o/r/pull/1");
    const body = (key: string) => calls.find((c) => c.key === key)?.body;
    expect(body("POST /git/commits")).toMatchObject({ tree: "tree", parents: ["base"] });
    expect(body("POST /git/refs")).toEqual({ ref: "refs/heads/office/x-123456", sha: "commit" });
    expect(body("POST /pulls")).toMatchObject({ head: "office/x-123456", base: "main" });
  });

  it("returns the existing PR instead of opening a second one", async () => {
    const calls = mockGithub({ "GET /pulls": [{ html_url: "https://github.com/o/r/pull/7" }] });
    expect(await openPullRequest(target, input)).toBe("https://github.com/o/r/pull/7");
    expect(calls).toHaveLength(1);
  });

  it("reuses a branch left behind by a crashed attempt", async () => {
    const calls = mockGithub({
      ...repo,
      "GET /git/ref/heads/office/x-123456": { object: { sha: "old" } },
      "PATCH /git/refs/heads/office/x-123456": {},
    });
    await openPullRequest(target, input);
    expect(calls.map((c) => c.key)).not.toContain("POST /git/refs");
  });

  it("explains a missing repo without leaking the token", async () => {
    mockGithub({});
    const error = await openPullRequest(target, input).catch((e: Error) => e.message);
    expect(error).toContain('"o/r" not found');
    expect(error).not.toContain("secret");
  });
});

describe("buildPullRequest", () => {
  const build = (title: string) =>
    buildPullRequest(
      { id: "cmy33uths0001abc", specId: "s", status: "DELIVERING", loop: 2, totalCostUsd: 0.0093 },
      { id: "s", type: "spec", title, description: "D", acceptanceCriteria: ["C1"], kind: "module" as const },
      { id: "c", type: "code", specId: "s", revision: 2, files: [{ path: "code.ts", content: "code" }] },
      { id: "r", type: "review", specId: "s", codeId: "c", passed: true, feedback: "ok", tests: "tests" },
    );

  it("puts the code and its tests side by side, with a branch per task", () => {
    const pr = build("FizzBuzz function!");
    expect(pr.branch).toBe("office/fizzbuzz-function-001abc");
    expect(Object.keys(pr.files)).toEqual([
      "tasks/fizzbuzz-function-001abc/code.ts",
      "tasks/fizzbuzz-function-001abc/code.test.ts",
    ]);
    expect(pr.body).toContain("$0.0093");
  });

  it("makes a valid branch from a Hebrew title", () => {
    expect(build("פונקציית מיון").branch).toBe("office/task-001abc");
  });
});
