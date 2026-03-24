import { describe, it, expect, vi, beforeEach } from "vitest";
import { AgentBuilder, createTool, createSubAgentTool } from "../src/core/builder";
import { z } from "zod";

const mockLlm = {
  invoke: vi.fn().mockResolvedValue({
    content: "FINAL ANSWER: test",
    tool_calls: [],
  }),
  bindTools: (tools: any[]) => ({
    invoke: mockLlm.invoke,
    _tools: tools,
  }),
} as any;

describe("createTool", () => {
  it("returns tool definition", () => {
    const tool = createTool({
      name: "test",
      description: "desc",
      schema: z.object({ q: z.string() }),
      execute: async ({ q }) => q,
    });
    expect(tool.name).toBe("test");
    expect(tool.description).toBe("desc");
  });
});

describe("AgentBuilder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires llm", () => {
    expect(
      () =>
        new AgentBuilder("test")
          .withPrompt("You are helpful")
          .build()
    ).toThrow("withLLM");
  });

  it("requires prompt", () => {
    expect(
      () =>
        new AgentBuilder("test")
          .withLLM(mockLlm)
          .build()
    ).toThrow("withPrompt");
  });

  it("builds successfully with required fields", () => {
    const agent = new AgentBuilder("TestAgent")
      .withLLM(mockLlm)
      .withPrompt("You are helpful")
      .build();
    expect(agent.name).toBe("TestAgent");
  });

  it("registers tools", () => {
    const tool = createTool({
      name: "my_tool",
      description: "desc",
      schema: z.object({}),
      execute: async () => "ok",
    });
    const agent = new AgentBuilder("TestAgent")
      .withLLM(mockLlm)
      .withPrompt("You are helpful")
      .withTool(tool)
      .build();
    expect(agent).toBeDefined();
  });

  it("supports fluent chaining", () => {
    const agent = new AgentBuilder("TestAgent")
      .withLLM(mockLlm)
      .withPrompt("You are helpful")
      .withMaxIterations(5)
      .withAutoCompression({ maxTokens: 1000, keepRecentN: 5 })
      .build();
    expect(agent.name).toBe("TestAgent");
  });
});

describe("createSubAgentTool", () => {
  it("wraps agent as tool", () => {
    const mockAgent = {
      name: "SubAgent",
      config: {},
      run: async () => ({ answer: "sub result", steps: [], iterations: 1 }),
      registerTool: () => {},
      spawnSubAgent: () => {},
    } as any;

    const tool = createSubAgentTool(mockAgent, "Custom desc");
    expect(tool.name).toBe("SubAgent");
    expect(tool.description).toBe("Custom desc");
  });
});
