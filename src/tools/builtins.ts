import { z } from "zod";
import { createTool } from "../core/builder";

export const finalAnswerTool = createTool({
  name: "__FINAL_ANSWER__",
  description: "Provide the final answer to the user. Use this when you have completed the task and are ready to respond.",
  schema: z.object({
    answer: z.string().describe("The final answer to provide to the user"),
  }),
  execute: async ({ answer }) => answer,
});

export const calculatorTool = createTool({
  name: "calculator",
  description:
    "Evaluate a mathematical expression. Input: a JavaScript-safe math expression string.",
  schema: z.object({
    expression: z
      .string()
      .describe("A math expression, e.g. '(42 * 3) / 7 + Math.sqrt(16)'"),
  }),
  execute: async ({ expression }) => {
    try {
      const sanitized = expression.replace(/[^0-9+\-*/().%\s,MathsqrtlogpowabsroundfloorceIinfty]/g, "");
      const result = new Function(`"use strict"; return (${sanitized})`)();
      return { result, expression };
    } catch (err) {
      return { error: String(err), expression };
    }
  },
});

export const memorySearchTool = createTool({
  name: "memory_search",
  description:
    "Search the agent's conversation memory for relevant past messages. Use when you need to recall something said earlier.",
  schema: z.object({
    query: z.string().describe("Keyword or phrase to search for in past messages"),
  }),
  execute: async ({ query }, ctx) => {
    const history = await ctx.memory.getHistory();
    const lower = query.toLowerCase();
    const matches = history.filter((m) => m.content.toLowerCase().includes(lower));

    if (matches.length === 0) return "No relevant memory found.";

    return matches
      .slice(-5)
      .map((m) => `[${m.role}]: ${m.content}`)
      .join("\n\n");
  },
});

export const scratchpadWriteTool = createTool({
  name: "scratchpad_write",
  description: "Write a value to the session scratchpad for later retrieval.",
  schema: z.object({
    key: z.string(),
    value: z.string(),
  }),
  execute: async ({ key, value }, ctx) => {
    ctx.scratch.set(key, value);
    return `Written: ${key} = ${value}`;
  },
});

export const scratchpadReadTool = createTool({
  name: "scratchpad_read",
  description: "Read a value from the session scratchpad.",
  schema: z.object({
    key: z.string(),
  }),
  execute: async ({ key }, ctx) => {
    const val = ctx.scratch.get(key);
    return val !== undefined ? String(val) : `Key "${key}" not found in scratchpad.`;
  },
});

export const httpFetchTool = createTool({
  name: "http_fetch",
  description:
    "Make an HTTP GET request to a URL and return the response text. Useful for fetching APIs or web pages.",
  schema: z.object({
    url: z.string().url().describe("The URL to fetch"),
    headers: z
      .record(z.string())
      .optional()
      .describe("Optional HTTP headers as key-value pairs"),
  }),
  execute: async ({ url, headers }) => {
    const response = await fetch(url, { headers });
    const text = await response.text();
    return text.length > 4000 ? text.slice(0, 4000) + "\n... [truncated]" : text;
  },
});

export const currentTimeTool = createTool({
  name: "current_time",
  description: "Get the current date and time in ISO format.",
  schema: z.object({}),
  execute: async () => ({ iso: new Date().toISOString(), unix: Date.now() }),
});
