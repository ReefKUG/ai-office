import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { assertSandboxReady, runTests as runFiles, testsPassed, trimOutput } from "../src/sandbox.js";

const runTests = (code: string, tests: string) =>
  runFiles([{ path: "code.ts", content: code }, { path: "code.test.ts", content: tests }], "code.test.ts");

describe("testsPassed", () => {
  it("needs exit code 0, at least one pass and no failures", () => {
    expect(testsPassed(0, "# pass 2\n# fail 0")).toBe(true);
    expect(testsPassed(1, "# pass 1\n# fail 1")).toBe(false);
    expect(testsPassed(0, "# pass 0\n# fail 0")).toBe(false);
    expect(testsPassed(0, "")).toBe(false);
  });
});

describe("trimOutput", () => {
  it("drops stack traces but keeps the error", () => {
    const text = trimOutput("not ok 1 - a\n  ---\n  error: 'wrong'\n  stack: |-\n    at x\n  ...\n# fail 1");
    expect(text).toBe("not ok 1 - a\n  error: 'wrong'\n# fail 1");
  });
});

// Real containers. Skipped where Docker or the image isn't available — except in CI, where
// a silent skip would hide a broken sandbox.
const ready = await assertSandboxReady().then(() => true, () => false);

describe.skipIf(!ready && !process.env["CI"])("runTests (Docker)", { timeout: 60_000 }, () => {
  const header = `import test from "node:test";\nimport assert from "node:assert/strict";\n`;
  const tests = `${header}import { add } from "./code.ts";\ntest("adds", () => assert.equal(add(2, 2), 4));`;

  it("passes correct TypeScript", async () => {
    const code = "enum Op { Add }\nexport const add = (a: number, b: number): number => a + b + Op.Add;";
    expect(await runTests(code, tests)).toMatchObject({ passed: true });
  });

  it("fails wrong code and shows expected vs. actual", async () => {
    const run = await runTests("export const add = (a: number, b: number) => a - b;", tests);
    expect(run.passed).toBe(false);
    expect(run.output).toContain("not ok 1 - adds");
    expect(run.output).toContain("expected: 4");
    expect(run.output).toContain("actual: 0");
  });

  it("fails code that doesn't export what's tested, or doesn't parse", async () => {
    expect((await runTests("export const x = 1;", tests)).passed).toBe(false);
    expect((await runTests("export const add = (", tests)).passed).toBe(false);
  });

  it("isn't fooled by code that exits 0 before the tests run", async () => {
    expect((await runTests("export const add = () => 4; process.exit(0);", tests)).passed).toBe(false);
  });

  it("has no network, no host environment and a read-only disk", async () => {
    const probe = `${header}import fs from "node:fs";
test("network", () => assert.rejects(fetch("http://1.1.1.1", { signal: AbortSignal.timeout(3000) })));
test("disk", () => assert.throws(() => fs.writeFileSync("/tmp/x", "x")));
test("env", () => assert.equal(process.env.ANTHROPIC_API_KEY ?? process.env.PNPM_HOME ?? process.env.VITEST, undefined));
test("user", () => assert.equal(process.getuid(), 1000));`;
    const run = await runTests("", probe);
    expect(run.output).toContain("# pass 4");
    expect(run.passed).toBe(true);
  });

  const sample = (path: string) => ({
    path,
    content: readFileSync(new URL(`../web/src/demo-product/${path}`, import.meta.url), "utf8"),
  });

  it("runs a whole app", async () => {
    const files = ["index.html", "ui.js", "logic.js", "logic.test.js"].map(sample);
    expect(await runFiles(files, "logic.test.js")).toMatchObject({ passed: true });
  });

  it("fails an app whose screen imports something that doesn't exist, though its tests pass", async () => {
    const files = ["ui.js", "logic.js", "logic.test.js"].map(sample);
    files[0]!.content = files[0]!.content.replace("settle }", "settleUp }");
    const run = await runFiles(files, "logic.test.js");
    expect(run.passed).toBe(false);
    expect(run.output).toContain("settleUp");
  });

  it("stops an endless loop", async () => {
    const run = await runTests("export const add = () => { while (true) {} };", tests);
    expect(run.passed).toBe(false);
    expect(run.output).toContain("endless loop");
  });
});
