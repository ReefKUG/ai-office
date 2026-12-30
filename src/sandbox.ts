import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { CodeFile } from "../docs/office-contracts.js";
import { SANDBOX_IMAGE, SANDBOX_OUTPUT_CHARS, SANDBOX_TIMEOUT_MS } from "./config.js";

// Runs LLM-written code against LLM-written tests in a throwaway Docker container.
// That code is untrusted, so it never runs on the host. Docker lives only in this file.

export interface TestRun {
  passed: boolean;
  output: string;
}

// Docker itself is broken or missing — not a verdict on the code. Thrown, so the job is retried.
export class SandboxError extends Error {}

// Runs inside the container, before the tests: links every script the way a browser does, without
// running it. That catches syntax errors and imports of things that don't exist, which tests of
// the rules alone would miss.
const LINKER = `
const vm = require("node:vm"), fs = require("node:fs"), path = require("node:path");
const seen = new Map();
const load = (file) => {
  if (!seen.has(file)) seen.set(file, new vm.SourceTextModule(fs.readFileSync(file, "utf8"), { identifier: file }));
  return seen.get(file);
};
(async () => {
  for (const file of process.argv.slice(1)) {
    const entry = load(file);
    if (entry.status === "unlinked") {
      await entry.link((to, from) => load(path.join(path.dirname(from.identifier), to)));
    }
  }
})().catch((err) => {
  console.log("not ok - the scripts don't load: " + String(err.stack || err).split("\\n    at ")[0]);
  process.exit(1);
});
`;

// Runs inside the container: reads the files from stdin, checks that they load, runs the tests.
// Files go in through stdin rather than a volume, so no host folder is ever shared
// (and there are no Windows path problems).
const RUNNER = `
const fs = require("node:fs");
const path = require("node:path");
const { files, testFile, linker } = JSON.parse(fs.readFileSync(0, "utf8"));
process.chdir("/work");
for (const file of files) {
  fs.mkdirSync(path.dirname(file.path), { recursive: true });
  fs.writeFileSync(file.path, file.content);
}
fs.writeFileSync("package.json", '{"type":"module"}');
const node = (args) => require("node:child_process").spawnSync(
  process.execPath, ["--no-warnings", ...args], { stdio: ["ignore", "inherit", "inherit"] },
).status;

const scripts = files.map((f) => f.path).filter((p) => p.endsWith(".js") && p !== testFile);
if (scripts.length) {
  if (node(["--experimental-vm-modules", "-e", linker, ...scripts]) !== 0) process.exit(1);
}
process.exit(node(["--experimental-transform-types", "--test-reporter=tap", testFile]) === 0 ? 0 : 1);
`;

const dockerArgs = (name: string): string[] => [
  "run", "--rm", "--interactive", "--name", name,
  "--pull", "never", // assertSandboxReady already checked it's here
  "--network", "none",
  "--read-only",
  "--tmpfs", "/work:rw,size=16m,mode=1777",
  "--memory", "256m", "--memory-swap", "256m",
  "--cpus", "1",
  "--pids-limit", "64",
  "--cap-drop", "ALL",
  "--security-opt", "no-new-privileges",
  "--user", "1000:1000",
  SANDBOX_IMAGE,
  "node", "-e", RUNNER,
];

// An exit code of 0 is not enough: code that calls process.exit(0) on import, or a file with
// no tests in it, also exits 0. Require a summary with at least one pass and no failures.
export const testsPassed = (exitCode: number | null, output: string): boolean => {
  const count = (label: string): number => {
    return Number(output.match(new RegExp(`^# ${label} (\\d+)$`, "m"))?.[1] ?? 0);
  };
  return exitCode === 0 && count("pass") > 0 && count("fail") === 0;
};

// Drops stack traces and timings, and caps the length: on a FAIL this goes into Build's next
// prompt, so every line is paid for.
export const trimOutput = (output: string): string => {
  const lines: string[] = [];
  let inStack = false;
  for (const line of output.split("\n")) {
    if (/^\s*stack: /.test(line)) inStack = true;
    else if (inStack && /^\s*\.\.\.$/.test(line)) inStack = false;
    if (!inStack && !/^\s*(duration_ms: |# duration_ms |type: 'test'|---$|\.\.\.$)/.test(line)) lines.push(line);
  }
  const text = lines.join("\n").trim();
  return text.length > SANDBOX_OUTPUT_CHARS ? `${text.slice(0, SANDBOX_OUTPUT_CHARS)}\n[output cut]` : text;
};

// Called before paying for a Review, so a stopped Docker doesn't cost an LLM call per retry.
export const assertSandboxReady = async (): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("docker", ["image", "inspect", SANDBOX_IMAGE], { stdio: "ignore" });
    child.on("error", () => reject(new SandboxError("Docker isn't installed or isn't on the PATH")));
    child.on("close", (exitCode) => {
      if (exitCode === 0) return resolve();
      reject(new SandboxError(`Docker isn't running, or the image is missing — try: docker pull ${SANDBOX_IMAGE}`));
    });
  });
};

// `files` includes the test file itself, named by `testFile`.
export const runTests = async (files: CodeFile[], testFile: string): Promise<TestRun> => {
  const name = `ai-office-${randomUUID()}`;

  return new Promise<TestRun>((resolve, reject) => {
    const child = spawn("docker", dockerArgs(name), { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let stopReason = "";

    // Killing the docker CLI would leave the container running, so kill the container itself.
    const stop = (reason: string): void => {
      if (stopReason) return;
      stopReason = reason;
      spawn("docker", ["kill", name], { stdio: "ignore" }).on("error", () => {});
    };
    const timer = setTimeout(() => {
      stop(`Stopped after ${SANDBOX_TIMEOUT_MS / 1000}s — probably an endless loop.`);
    }, SANDBOX_TIMEOUT_MS);

    const collect = (chunk: Buffer): void => {
      if (output.length < 1_000_000) output += chunk.toString();
      else stop("Stopped: the code printed too much output.");
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.stdin.on("error", () => {}); // container died early; "close" reports it

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new SandboxError(`Could not start Docker: ${err.message}`));
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      if (stopReason) return resolve({ passed: false, output: `${stopReason}\n${trimOutput(output)}`.trim() });
      // 125-127 are docker's own errors (daemon, image, command), never the runner's.
      if (exitCode !== null && exitCode >= 125 && exitCode <= 127) {
        return reject(new SandboxError(`docker run failed (${exitCode}): ${trimOutput(output)}`));
      }
      resolve({ passed: testsPassed(exitCode, output), output: trimOutput(output) });
    });

    child.stdin.end(JSON.stringify({ files, testFile, linker: LINKER }));
  });
};
