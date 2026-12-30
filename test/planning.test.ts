import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { findAppProblems } from "../src/agents/app-rules.js";
import { toDesignArtifact } from "../src/agents/architecture.js";
import { parseFiles, parseJson, printFiles } from "../src/agents/reply.js";

vi.stubEnv("ANTHROPIC_API_KEY", "x"); // the SDKs refuse to start without one
vi.stubEnv("OPENAI_API_KEY", "x");
const { readSearch } = await import("../src/llm.js");

describe("parseFiles", () => {
  const files = [
    { path: "index.html", content: "<p>\n</p>" },
    { path: "js/logic.js", content: "export const a = `=== not a marker`;" },
  ];

  it("reads back what printFiles writes, also with Windows line endings", () => {
    expect(parseFiles(printFiles(files))).toEqual(files);
    expect(parseFiles(printFiles(files).replace(/\n/g, "\r\n"))).toHaveLength(2);
  });

  it("ignores a file that was cut off, and a fence inside the markers", () => {
    expect(parseFiles("=== file: a.js ===\nlet x")).toEqual([]);
    expect(parseFiles("=== file: a.js ===\n```js\nlet x;\n```\n=== end ===")[0]!.content).toBe("let x;");
  });

  it("refuses paths that leave the app's folder", () => {
    for (const path of ["../x.js", "/etc/x.js", "a/../../x.js", "C:\\x.js"]) {
      expect(() => parseFiles(`=== file: ${path} ===\nx\n=== end ===`)).toThrow("isn't allowed");
    }
  });
});

describe("parseJson", () => {
  it("finds the object with or without a fence", () => {
    expect(parseJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJson('Here: {"a":1} done')).toEqual({ a: 1 });
    expect(() => parseJson("no")).toThrow("JSON");
  });
});

describe("toDesignArtifact", () => {
  it("needs the files every app has", () => {
    const text = JSON.stringify({ summary: "S", files: [{ path: "index.html", purpose: "p" }], decisions: ["d"] });
    expect(() => toDesignArtifact("s", text)).toThrow("logic.js");
  });
});

describe("findAppProblems", () => {
  const page = '<script type="module" src="ui.js"></script><link rel="stylesheet" href="./a.css">';
  const app = [
    { path: "index.html", content: page },
    { path: "ui.js", content: 'import { a } from "./logic.js";' },
    { path: "logic.js", content: "export const a = 1;" },
    { path: "a.css", content: "b { background: url(data:image/png;base64,x) }" },
  ];
  const withFile = (path: string, content: string) => app.map((f) => (f.path === path ? { path, content } : f));

  it("accepts an app that holds together", () => {
    expect(findAppProblems(app)).toEqual([]);
    const sample = ["index.html", "ui.js", "logic.js", "styles.css"].map((path) => ({
      path,
      content: readFileSync(new URL(`../web/src/demo-product/${path}`, import.meta.url), "utf8"),
    }));
    expect(findAppProblems(sample)).toEqual([]);
  });

  it("reads every way to import, and no other strings", () => {
    const lines = ['import"./a.js"', 'import {\n  b,\n} from "./b.js"', 'export * from "./c.js"', 'export { d } from "./d.js"'];
    for (const line of lines) expect(findAppProblems(withFile("logic.js", line))[0]).toContain("doesn't exist");
    expect(findAppProblems(withFile("logic.js", 'export const x = (s) => s.split(",");'))).toEqual([]);
  });

  it("finds missing files, the internet, and a page without a script", () => {
    expect(findAppProblems(app.slice(0, 3))).toEqual(["index.html refers to ./a.css, which doesn't exist."]);
    expect(findAppProblems(withFile("ui.js", 'import x from "https://esm.sh/x";'))[0]).toContain("no network");
    expect(findAppProblems(withFile("index.html", "<p>hi</p>"))[0]).toContain("does nothing");
  });
});

describe("readSearch", () => {
  it("counts every query, and keeps one web link per site", () => {
    const web = (uri: string, title: string) => ({ web: { uri, title } });
    const search = readSearch({
      webSearchQueries: ["a", "b"],
      groundingChunks: [web("https://x/1", "x.com"), web("https://x/2", "x.com"), web("javascript:1", "bad")],
    });
    expect(search.costUsd).toBeCloseTo(0.028);
    expect(search.sources).toEqual([{ url: "https://x/2", title: "x.com" }]);
    expect(readSearch(undefined)).toEqual({ sources: [], costUsd: 0, searchHtml: undefined });
  });
});
