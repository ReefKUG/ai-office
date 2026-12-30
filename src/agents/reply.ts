import type { CodeFile } from "../../docs/office-contracts.js";
import { lastCodeBlock } from "./code-block.js";

// Reads structured replies. An unusable reply throws: the step is retried, never guessed at.

export class ReplyError extends Error {}

type Json = Record<string, unknown>;

export const parseJson = (text: string): Json => {
  const candidate = lastCodeBlock(text) ?? text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    const value: unknown = JSON.parse(candidate);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Json;
  } catch {
    // reported below
  }
  throw new ReplyError("The model's reply wasn't the JSON object it was asked for");
};

export const readText = (from: Json, key: string): string => {
  const value = from[key];
  if (typeof value !== "string" || !value.trim()) throw new ReplyError(`The model's reply has no "${key}"`);
  return value.trim();
};

export const readList = (from: Json, key: string): unknown[] => {
  const value = from[key];
  if (!Array.isArray(value) || !value.length) throw new ReplyError(`The model's reply has no "${key}"`);
  return value;
};

export const readTexts = (from: Json, key: string): string[] => {
  return readList(from, key).filter((v): v is string => typeof v === "string" && v.trim() !== "");
};

export const readObjects = (from: Json, key: string): Json[] => {
  return readList(from, key).filter((v): v is Json => !!v && typeof v === "object" && !Array.isArray(v));
};

// Files come as plain text between markers rather than JSON: no escaping, so fewer tokens and
// fewer mistakes. A file without an end marker was cut off, so it doesn't count.
const FILE = /^=== file: (.+?) ===[ \t]*\r?\n([\s\S]*?)^=== end ===[ \t]*\r?$/gm;

export const FILE_FORMAT = [
  `Write every file exactly like this, with nothing between the files:`,
  `=== file: name.ext ===`,
  `(the full content of the file)`,
  `=== end ===`,
];

// Paths become file names on disk and in URLs, so only plain relative ones are accepted.
export const isSafePath = (path: string): boolean => {
  return /^[a-z0-9_-]+(\/[a-z0-9_-]+)*(\.[a-z0-9]+)+$/i.test(path);
};

export const parseFiles = (text: string): CodeFile[] => {
  const files = [...text.matchAll(FILE)].map(([, path, content]) => ({
    path: path!.trim().replace(/^\.\//, ""),
    // Some models put a ``` fence inside the markers as well.
    content: content!.replace(/^```[^\n]*\n([\s\S]*?)\n?```\s*$/, "$1").trimEnd(),
  }));
  const unsafe = files.find((f) => !isSafePath(f.path));
  if (unsafe) throw new ReplyError(`The model used a file path that isn't allowed: "${unsafe.path}"`);
  return files;
};

export const printFiles = (files: CodeFile[]): string => {
  return files.map((f) => `=== file: ${f.path} ===\n${f.content}\n=== end ===`).join("\n");
};
