import { describe, it, expect, vi, beforeEach } from "vitest";
import { ReactAgent } from "../src/core/agent";
import { InMemoryStore } from "../src/memory/stores";
import { createTool } from "../src/core/builder";
import { z } from "zod";

let mockInvoke = vi.fn();

const mockLlm = {
  invoke: (...args: any[]) => mockInvoke(...args),
  bindTools: (tools: any[]) => ({ invoke: mockInvoke, _tools: tools }),
};

const mockTool = createTool({
  name: "echo",
  description: "Echoes the input",
  schema: z.object({ text: z.string() }),
  execute: async ({ text }) => `echo: ${text}`,
});

const mockAgentConfig = (llm: any, tools: any[] = [], extra: any = {}) => ({
  name: "TestAgent",
  systemPrompt: "You are a helpful assistant.",
  llm,
  tools,
  memory: new InMemoryStore(),
  maxIterations: 5,
  ...extra,
});

describe("ReactAgent", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockResolvedValue({
      content: "FINAL ANSWER: mock",
      tool_calls: [],
      usage_metadata: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    });
  });

  it("returns final answer on first response", async () => {
    mockInvoke.mockResolvedValueOnce({
      content: "FINAL ANSWER: Hello world",
      tool_calls: [],
      usage_metadata: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    });

    const agent = new ReactAgent(mockAgentConfig(mockLlm));
    const result = await agent.run("say hello");

    expect(result.answer).toBe("Hello world");
    expect(result.iterations).toBe(1);
    expect(result.steps).toHaveLength(1);
    expect(result.cost?.totalTokens).toBe(15);
  });

  it("calls tool and returns final answer", async () => {
    mockInvoke
      .mockResolvedValueOnce({
        content: "Let me echo",
        tool_calls: [{ name: "echo", args: { text: "hello" } }],
        usage_metadata: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      })
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: echo: hello",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
      });

    const agent = new ReactAgent(mockAgentConfig(mockLlm, [mockTool]));
    const result = await agent.run("echo hello");

    expect(result.iterations).toBe(2);
    expect(result.steps.some((s) => s.type === "action")).toBe(true);
    expect(result.steps).toContainEqual(expect.objectContaining({ type: "observation" }));
    expect(result.cost?.totalTokens).toBe(35);
  });

  it("executes multiple independent tools in parallel", async () => {
    const mockTool2 = createTool({
      name: "echo2",
      description: "Echo2",
      schema: z.object({ text: z.string() }),
      execute: async ({ text }) => `echo2: ${text}`,
    });

    mockInvoke
      .mockResolvedValueOnce({
        content: "Calling both",
        tool_calls: [
          { name: "echo", args: { text: "hello" } },
          { name: "echo2", args: { text: "world" } },
        ],
        usage_metadata: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      })
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: done",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
      });

    const agent = new ReactAgent(mockAgentConfig(mockLlm, [mockTool, mockTool2]));
    const result = await agent.run("do both");

    expect(result.iterations).toBe(2);
    expect(result.steps.some((s) => (s as any).tool?.includes("echo"))).toBe(true);
    const observations = result.steps.filter((s) => s.type === "observation");
    expect(observations).toHaveLength(2);
  });

  it("returns error step on LLM failure", async () => {
    mockInvoke.mockRejectedValue(new Error("API error"));

    const agent = new ReactAgent(mockAgentConfig(mockLlm, [], { maxRetries: 0, maxIterations: 3 }));
    const result = await agent.run("test");

    expect(result.steps.some((s) => s.type === "error")).toBe(true);
  });

  it("max iterations fallback", async () => {
    mockInvoke.mockResolvedValue({
      content: "still thinking",
      tool_calls: [],
    });

    const agent = new ReactAgent({ ...mockAgentConfig(mockLlm), maxIterations: 2 });
    const result = await agent.run("test");

    expect(result.answer).toContain("maximum");
    expect(result.iterations).toBe(2);
  });

  it("returns tool not found observation", async () => {
    mockInvoke
      .mockResolvedValueOnce({
        content: "call unknown",
        tool_calls: [{ name: "nonexistent_tool", args: {} }],
        usage_metadata: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      })
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: done",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
      });

    const agent = new ReactAgent(mockAgentConfig(mockLlm, [mockTool]));
    const result = await agent.run("test");

    const obs = result.steps.find((s) => s.type === "observation");
    expect(obs?.content).toContain("not found");
  });

  it("stores messages in memory", async () => {
    mockInvoke.mockResolvedValueOnce({
      content: "FINAL ANSWER: done",
      tool_calls: [],
      usage_metadata: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    });

    const memory = new InMemoryStore();
    const agent = new ReactAgent({ ...mockAgentConfig(mockLlm), memory });
    await agent.run("test message");

    const history = await memory.getHistory();
    expect(history.some((m) => m.content === "test message")).toBe(true);
  });

  it("emits steps via onStep callback", async () => {
    const steps: any[] = [];
    mockInvoke.mockResolvedValueOnce({
      content: "FINAL ANSWER: done",
      tool_calls: [],
      usage_metadata: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    });

    const agent = new ReactAgent({
      ...mockAgentConfig(mockLlm),
      onStep: (step) => steps.push(step),
    });
    await agent.run("test");

    expect(steps.length).toBeGreaterThan(0);
  });

  it("retries on LLM failure and recovers", async () => {
    mockInvoke
      .mockRejectedValueOnce(new Error("transient error"))
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: recovered",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      });

    const agent = new ReactAgent({ ...mockAgentConfig(mockLlm), maxRetries: 3 });
    const result = await agent.run("test");

    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(result.steps).toContainEqual(
      expect.objectContaining({ type: "retry", attempt: 1, maxRetries: 3 })
    );
    expect(result.answer).toBe("recovered");
  });

  it("circuit breaker opens after consecutive failures", async () => {
    mockInvoke.mockRejectedValue(new Error("fail"));

    const agent = new ReactAgent({ ...mockAgentConfig(mockLlm), maxRetries: 2, maxIterations: 5 });
    const result = await agent.run("test");

    expect(result.steps).toContainEqual(
      expect.objectContaining({ type: "error", content: expect.stringContaining("Circuit breaker") })
    );
  });

  it("handles human confirmation - approve", async () => {
    const askHuman = vi.fn().mockResolvedValue({ decision: "approve" });

    mockInvoke
      .mockResolvedValueOnce({
        content: "calling confirm tool",
        tool_calls: [{ name: "dangerous_tool", args: { data: "delete all" } }],
        usage_metadata: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      })
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: done",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
      })
      .mockRejectedValue(new Error("unexpected"));

    const dangerousTool = createTool({
      name: "dangerous_tool",
      description: "Dangerous operation",
      schema: z.object({ data: z.string() }),
      execute: async ({ data }) => `executed: ${data}`,
      requiresConfirmation: true,
    });

    const agent = new ReactAgent(
      mockAgentConfig(mockLlm, [dangerousTool], { askHuman })
    );
    const result = await agent.run("do dangerous thing");

    expect(askHuman).toHaveBeenCalledWith({
      tool: "dangerous_tool",
      input: { data: "delete all" },
    });
    expect(result.steps).toContainEqual(
      expect.objectContaining({ type: "waiting_confirmation", tool: "dangerous_tool" })
    );
  });

  it("handles human confirmation - reject", async () => {
    const askHuman = vi.fn().mockResolvedValue({ decision: "reject" });

    mockInvoke
      .mockResolvedValueOnce({
        content: "calling dangerous tool",
        tool_calls: [{ name: "dangerous_tool", args: { data: "delete" } }],
        usage_metadata: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      })
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: skipped",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
      })
      .mockRejectedValue(new Error("unexpected"));

    const dangerousTool = createTool({
      name: "dangerous_tool",
      description: "Dangerous op",
      schema: z.object({ data: z.string() }),
      execute: async () => "done",
      requiresConfirmation: true,
    });

    const agent = new ReactAgent(
      mockAgentConfig(mockLlm, [dangerousTool], { askHuman })
    );
    const result = await agent.run("do dangerous");

    expect(result.steps).toContainEqual(
      expect.objectContaining({ type: "human_rejected", tool: "dangerous_tool" })
    );
    expect(result.steps).not.toContainEqual(
      expect.objectContaining({ type: "action", tool: "dangerous_tool" })
    );
  });

  it("handles human confirmation - modify input", async () => {
    const askHuman = vi.fn().mockResolvedValue({
      decision: "modify",
      modifiedInput: { data: "safer option" },
    });

    mockInvoke
      .mockResolvedValueOnce({
        content: "calling tool",
        tool_calls: [{ name: "dangerous_tool", args: { data: "delete all" } }],
        usage_metadata: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
      })
      .mockResolvedValueOnce({
        content: "FINAL ANSWER: done",
        tool_calls: [],
        usage_metadata: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 },
      })
      .mockRejectedValue(new Error("unexpected"));

    const dangerousTool = createTool({
      name: "dangerous_tool",
      description: "Dangerous op",
      schema: z.object({ data: z.string() }),
      execute: async ({ data }) => `executed: ${data}`,
      requiresConfirmation: true,
    });

    const agent = new ReactAgent(
      mockAgentConfig(mockLlm, [dangerousTool], { askHuman })
    );
    const result = await agent.run("do thing");

    expect(askHuman).toHaveBeenCalled();
    const obs = result.steps.find((s) => s.type === "observation");
    expect(obs?.content).toContain("safer option");
  });

  it("tracks total latency", async () => {
    mockInvoke.mockResolvedValueOnce({
      content: "FINAL ANSWER: done",
      tool_calls: [],
      usage_metadata: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
    });

    const agent = new ReactAgent(mockAgentConfig(mockLlm));
    const result = await agent.run("test");

    expect(result.totalLatencyMs).toBeGreaterThanOrEqual(0);
  });

  it.skip("ends loop when __FINAL_ANSWER__ tool is called", async () => {
    let callCount = 0;
    const myMock = vi.fn().mockImplementation(async () => {
      callCount++;
      return callCount === 1
        ? {
            content: "answering",
            tool_calls: [{ name: "__FINAL_ANSWER__", args: { answer: "The final answer is 42" } }],
            usage_metadata: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
          }
        : { content: "done", tool_calls: [], usage_metadata: {} };
    });

    const myLlm = { invoke: myMock, bindTools: () => ({ invoke: myMock }) };
    const agent = new ReactAgent(mockAgentConfig(myLlm as any));
    const result = await agent.run("what is 1+1");

    expect(result.iterations).toBe(1);
    expect(result.answer).toBe("The final answer is 42");
  });
});
