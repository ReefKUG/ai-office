import { GITHUB_API_URL } from "./config.js";

// Opens a pull request with a set of files, using GitHub's REST API directly (no clone, no git
// on the host). GitHub lives only in this file.

export interface PullRequestInput {
  branch: string;
  title: string;
  body: string;
  files: Record<string, string>; // path → content
}

export interface GithubTarget {
  repo: string; // "owner/name"
  token: string;
}

type Method = "GET" | "POST" | "PATCH";

// null = 404, which is a normal answer when checking if a branch exists.
const request = async <T>(target: GithubTarget, method: Method, path: string, body?: unknown): Promise<T | null> => {
  const response = await fetch(`${GITHUB_API_URL}/repos/${target.repo}${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${target.token}`,
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404 && method === "GET") return null;
  if (!response.ok) {
    const { message } = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(`GitHub ${method} ${path} failed (${response.status}): ${message ?? "no details"}`);
  }
  return (await response.json()) as T;
};

const required = <T>(value: T | null, message: string): T => {
  if (value === null) throw new Error(message);
  return value;
};

// Safe to run again after a crash or a retry: an existing PR for the branch is returned as is,
// and a branch left behind without a PR is reused.
export const openPullRequest = async (target: GithubTarget, input: PullRequestInput): Promise<string> => {
  const call = <T>(method: Method, path: string, body?: unknown) => request<T>(target, method, path, body);
  const owner = target.repo.split("/")[0];

  const head = encodeURIComponent(`${owner}:${input.branch}`);
  const existing = await call<{ html_url: string }[]>("GET", `/pulls?state=all&head=${head}`);
  if (existing?.[0]) return existing[0].html_url;

  const repo = required(
    await call<{ default_branch: string }>("GET", ""),
    `GitHub repo "${target.repo}" not found, or GITHUB_TOKEN has no access to it`,
  );
  const base = required(
    await call<{ object: { sha: string } }>("GET", `/git/ref/heads/${repo.default_branch}`),
    `GitHub repo "${target.repo}" has no commits yet — add a README first`,
  );

  // One commit with all the files, on top of the default branch.
  const tree = await call<{ sha: string }>("POST", "/git/trees", {
    base_tree: base.object.sha,
    tree: Object.entries(input.files).map(([path, content]) => ({ path, mode: "100644", type: "blob", content })),
  });
  const commit = await call<{ sha: string }>("POST", "/git/commits", {
    message: input.title,
    tree: tree!.sha,
    parents: [base.object.sha],
  });

  const branchPath = `/heads/${input.branch}`;
  if (await call("GET", `/git/ref${branchPath}`)) {
    await call("PATCH", `/git/refs${branchPath}`, { sha: commit!.sha, force: true });
  } else {
    await call("POST", "/git/refs", { ref: `refs${branchPath}`, sha: commit!.sha });
  }

  const pull = await call<{ html_url: string }>("POST", "/pulls", {
    title: input.title,
    body: input.body,
    head: input.branch,
    base: repo.default_branch,
  });
  return pull!.html_url;
};
