import { describe, it, expect } from "vitest";
import { buildReActSystemPrompt } from "../src/core/prompt";
import { z } from "zod";

describe("buildReActSystemPrompt", () => {
  it("includes system prompt", async () => {
    const result = await buildReActSystemPrompt("You are a helpful assistant.", []);
    expect(result).toContain("You are a helpful assistant.");
  });

  it("includes tools section when tools provided", async () => {
    const tool = {
      name: "test_tool",
      description: "A test tool",
      schema: z.object({ input: z.string() }),
      execute: async () => "ok" as any,
    };
    const result = await buildReActSystemPrompt("You are helpful.", [tool]);
    expect(result).toContain("test_tool");
    expect(result).toContain("A test tool");
    expect(result).toContain("input");
  });

  it("includes no tools message when empty", async () => {
    const result = await buildReActSystemPrompt("You are helpful.", []);
    expect(result).toContain("No tools available");
  });

  it("includes instruction section", async () => {
    const result = await buildReActSystemPrompt("You are helpful.", []);
    expect(result).toContain("Instructions");
  });
});
