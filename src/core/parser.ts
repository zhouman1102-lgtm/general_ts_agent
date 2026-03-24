import type { ReActStep } from "./types";

export interface ParsedReActOutput {
  thought?: string;
  action?: { tool: string; input: unknown };
  finalAnswer?: string;
  raw: string;
}

export function parseReActOutput(raw: string): ParsedReActOutput {
  const result: ParsedReActOutput = { raw };

  const finalPatterns = [
    /FINAL\s+ANSWER:\s*([\s\S]+?)(?=THOUGHT:|ACTION:|$)/i,
    /最终答案[：:]\s*([\s\S]+?)(?=思考[：:]|操作[：:]|ACTION:|THOUGHT:|$)/i,
    /答案是[：:]\s*([\s\S]+)/,
    /answer[.:]\s*([\s\S]+)/i,
  ];
  for (const pattern of finalPatterns) {
    const match = raw.match(pattern);
    if (match) {
      result.finalAnswer = match[1].trim();
      return result;
    }
  }

  const actionMatch = raw.match(/ACTION:\s*```(?:json)?\s*([\s\S]+?)```/i);
  if (actionMatch) {
    try {
      const parsed = JSON.parse(actionMatch[1].trim());
      result.action = { tool: parsed.tool, input: parsed.input ?? parsed };
    } catch {
      const jsonMatch = actionMatch[1].match(/\{[\s\S]+\}/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]);
          result.action = { tool: parsed.tool, input: parsed.input ?? parsed };
        } catch {
        }
      }
    }
  }

  const thoughtPatterns = [
    /THOUGHT:\s*([\s\S]+?)(?=ACTION:|FINAL\s+ANSWER:|$)/i,
    /思考[：:]\s*([\s\S]+?)(?=操作[：:]|最终答案[：:]|ACTION:|$)/i,
  ];
  let thoughtMatch: RegExpMatchArray | null = null;
  for (const pattern of thoughtPatterns) {
    const match = raw.match(pattern);
    if (match) {
      thoughtMatch = match;
      break;
    }
  }
  if (thoughtMatch) {
    result.thought = thoughtMatch[1].trim();
  } else if (!result.action && !result.finalAnswer) {
    result.thought = raw.trim();
  }

  return result;
}

export function toReActSteps(parsed: ParsedReActOutput): ReActStep[] {
  const steps: ReActStep[] = [];

  if (parsed.thought) {
    steps.push({ type: "thought", content: parsed.thought });
  }

  if (parsed.action) {
    steps.push({ type: "action", tool: parsed.action.tool, input: parsed.action.input });
  }

  if (parsed.finalAnswer) {
    steps.push({ type: "final_answer", content: parsed.finalAnswer });
  }

  return steps;
}
