import { DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";
import type { AgentToolDef, AgentContext } from "./types";

let sharedCtx: AgentContext | null = null;

export function setToolContext(ctx: AgentContext): void {
  sharedCtx = ctx;
}

export function toLangChainTool(tool: AgentToolDef): DynamicStructuredTool {
  return new DynamicStructuredTool({
    name: tool.name,
    description: tool.description,
    schema: tool.schema as z.ZodObject<Record<string, z.ZodTypeAny>>,
    func: async (input: Record<string, unknown>) => {
      if (!sharedCtx) throw new Error("Tool context not set");
      const result = await tool.execute(input, sharedCtx);
      return typeof result === "string" ? result : JSON.stringify(result, null, 2);
    },
  });
}
