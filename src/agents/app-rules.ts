import type { CodeFile } from "../../docs/office-contracts.js";

// How every web app is put together. Architecture, Build and Review all work from this list.
// Rules live apart from the screen so Review's tests can run them in Node, without a browser.

export const LOGIC_FILE = "logic.js";
export const REQUIRED_FILES = ["index.html", LOGIC_FILE];

export const APP_RULES = [
  `Plain HTML, CSS and JavaScript (ES modules). No build step, no npm packages, no frameworks.`,
  `index.html is the page. It loads its scripts with <script type="module" src="...">.`,
  `${LOGIC_FILE} holds all the rules and calculations as named exports. It never touches the DOM, storage, the clock or random numbers: pass those in as arguments.`,
  `Other files draw the screen and call ${LOGIC_FILE}.`,
  `No network at all: no CDN, web fonts, remote images, fetch or links to other sites. Draw icons with inline SVG or text.`,
  `Use relative paths between files, and names with only letters, digits, - and _.`,
  `localStorage can be blocked: wrap every use in try/catch and keep working without it.`,
  `Don't use alert, confirm or prompt. Show messages in the page.`,
  `Insert user text with textContent, never innerHTML.`,
  `The interface is in the language of the spec, with dir="rtl" for Hebrew or Arabic.`,
  `It works on a phone and by keyboard, has labels on its inputs, and looks finished: a clear layout, one accent color, good spacing and contrast.`,
];

// `import … from "x"`, `import "x"` and `export … from "x"`, but not other lines with a string.
const IMPORT =
  /^\s*(?:import\s*(?:[\w$*{}\s,]+?\s*from\s*)?|export\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*)["']([^"']+)["']/gm;

const resolve = (from: string, to: string): string => {
  return new URL(to, `http://app/${from}`).pathname.slice(1);
};

// Free checks that need no model and no Docker. Whatever they find goes straight back to Build.
export const findAppProblems = (files: CodeFile[]): string[] => {
  const paths = new Set(files.map((f) => f.path));
  const problems = REQUIRED_FILES.filter((path) => !paths.has(path)).map((path) => `${path} is missing.`);

  for (const { path, content } of files) {
    const links = path.endsWith(".html")
      ? [
          ...content.matchAll(/<(?:script|img|source|iframe)\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi),
          ...content.matchAll(/<link\b[^>]*?\shref\s*=\s*["']([^"']+)["']/gi),
        ]
      : path.endsWith(".js")
        ? [...content.matchAll(IMPORT)]
        : path.endsWith(".css")
          ? [...content.matchAll(/(?:@import\s+|url\(\s*)["']?([^"')\s]+)/gi)]
          : [];
    for (const [, link] of links) {
      if (!link || /^(data:|#)/i.test(link)) continue;
      if (/^([a-z]+:)?\/\//i.test(link)) problems.push(`${path} loads ${link}, but the app has no network.`);
      else if (!paths.has(resolve(path, link))) problems.push(`${path} refers to ${link}, which doesn't exist.`);
    }
  }

  const page = files.find((f) => f.path === "index.html")?.content;
  if (page && !/<script\b[^>]*type\s*=\s*["']module["']/i.test(page)) {
    problems.push(`index.html loads no <script type="module">, so the app does nothing.`);
  }
  return [...new Set(problems)];
};
