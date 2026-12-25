// LLMs usually wrap code in a ``` fence even when told not to. Returns what's inside the last
// fence, or undefined if there is none. An unclosed fence (truncated reply) runs to the end.
export const lastCodeBlock = (text: string): string | undefined => {
  const blocks = [...text.matchAll(/^```[^\n`]*\n([\s\S]*?)(?:^```[ \t]*\r?$|(?![\s\S]))/gm)];
  return blocks.at(-1)?.[1]?.trim();
};
