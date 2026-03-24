import { describe, it, expect } from "vitest";
import { parseReActOutput, toReActSteps } from "../src/core/parser";

describe("parseReActOutput", () => {
  it("extracts final answer (early return, thought not captured)", () => {
    const result = parseReActOutput("THOUGHT: I know this\n\nFINAL ANSWER: The answer is 42");
    expect(result.finalAnswer).toBe("The answer is 42");
  });

  it("extracts action with JSON block", () => {
    const result = parseReActOutput(
      "THOUGHT: I need to calculate\n\nACTION:\n```json\n{" +
        '"tool": "calculator", "input": {"expression": "2+2"}\n}' +
        "\n```"
    );
    expect(result.action).toEqual({
      tool: "calculator",
      input: { expression: "2+2" },
    });
  });

  it("extracts action with tool and input keys", () => {
    const result = parseReActOutput(
      'ACTION:\n```\n{"tool": "weather", "input": {"city": "Tokyo"}}\n```'
    );
    expect(result.action).toEqual({
      tool: "weather",
      input: { city: "Tokyo" },
    });
  });

  it("treats plain text as thought when no structured output", () => {
    const result = parseReActOutput("Let me think about this step by step.");
    expect(result.thought).toBe("Let me think about this step by step.");
    expect(result.action).toBeUndefined();
    expect(result.finalAnswer).toBeUndefined();
  });

  it("prioritizes final answer over action", () => {
    const result = parseReActOutput(
      'THOUGHT: I know\nACTION:\n```json\n{"tool": "calc"}\n```\nFINAL ANSWER: done'
    );
    expect(result.finalAnswer).toBe("done");
  });

  it("handles action with bare JSON (no tool key)", () => {
    const result = parseReActOutput(
      'ACTION:\n```json\n{"city": "London"}\n```'
    );
    expect(result.action?.input).toEqual({ city: "London" });
  });

  it("case insensitive final answer", () => {
    const result = parseReActOutput("final answer: done");
    expect(result.finalAnswer).toBe("done");
  });

  it("detects final answer in Chinese", () => {
    const result = parseReActOutput("思考：我在想\n最终答案：答案是42");
    expect(result.finalAnswer).toBe("答案是42");
  });

  it("detects simple answer pattern", () => {
    const result = parseReActOutput("答案是：42");
    expect(result.finalAnswer).toBe("42");
  });

  it("detects thought in Chinese", () => {
    const result = parseReActOutput("思考：这是一个思考过程\n操作：...}");
    expect(result.thought).toBe("这是一个思考过程");
  });
});

describe("toReActSteps", () => {
  it("converts thought only", () => {
    const parsed = { thought: "thinking", raw: "" };
    const steps = toReActSteps(parsed);
    expect(steps).toEqual([{ type: "thought", content: "thinking" }]);
  });

  it("converts action only", () => {
    const parsed = {
      action: { tool: "calc", input: {} },
      raw: "",
    };
    const steps = toReActSteps(parsed);
    expect(steps).toEqual([{ type: "action", tool: "calc", input: {} }]);
  });

  it("converts final answer only", () => {
    const parsed = { finalAnswer: "done", raw: "" };
    const steps = toReActSteps(parsed);
    expect(steps).toEqual([{ type: "final_answer", content: "done" }]);
  });

  it("converts thought + action + final answer", () => {
    const parsed = {
      thought: "thought",
      action: { tool: "x", input: {} },
      finalAnswer: "done",
      raw: "",
    };
    const steps = toReActSteps(parsed);
    expect(steps).toMatchObject([
      { type: "thought" },
      { type: "action" },
      { type: "final_answer" },
    ]);
  });
});
