import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import type {
  Agent,
  AgentConfig,
  AgentContext,
  AgentSkill,
  AgentToolDef,
  CompressOptions,
  MemoryStore,
  ReActStep,
} from "./types";
import { ReactAgent } from "./agent";
import { InMemoryStore } from "../memory/stores";
import { z } from "zod";

export class AgentBuilder {
  private config: Partial<AgentConfig> & { name: string };

  constructor(name: string) {
    this.config = { name };
  }

  withLLM(llm: BaseLanguageModel): this {
    this.config.llm = llm;
    return this;
  }

  withPrompt(systemPrompt: string): this {
    this.config.systemPrompt = systemPrompt;
    return this;
  }

  withTool(...tools: AgentToolDef<any, any>[]): this {
    this.config.tools = [...(this.config.tools ?? []), ...tools];
    return this;
  }

  withSkill(...skills: AgentSkill[]): this {
    this.config.skills = [...(this.config.skills ?? []), ...skills];
    return this;
  }

  withMemory(store: MemoryStore): this {
    this.config.memory = store;
    return this;
  }

  withAutoCompression(opts: CompressOptions): this {
    this.config.compression = opts;
    return this;
  }

  withMaxIterations(n: number): this {
    this.config.maxIterations = n;
    return this;
  }

  withReviewer(agent: Agent, maxIterations?: number): this {
    this.config.reviewerAgent = agent;
    if (maxIterations !== undefined) this.config.reviewerMaxIterations = maxIterations;
    return this;
  }

  withHandoffs(...agents: Agent[]): this {
    this.config.handoffs = agents;
    return this;
  }

  onStep(handler: (step: ReActStep) => void): this {
    this.config.onStep = handler;
    return this;
  }

  build(): Agent {
    if (!this.config.llm) throw new Error("AgentBuilder: .withLLM() is required");
    if (!this.config.systemPrompt)
      throw new Error("AgentBuilder: .withPrompt() is required");

    return new ReactAgent({
      name: this.config.name,
      llm: this.config.llm,
      systemPrompt: this.config.systemPrompt,
      tools: this.config.tools ?? [],
      skills: this.config.skills ?? [],
      memory: this.config.memory ?? new InMemoryStore(),
      compression: this.config.compression,
      maxIterations: this.config.maxIterations ?? 15,
      onStep: this.config.onStep,
      reviewerAgent: this.config.reviewerAgent,
      reviewerMaxIterations: this.config.reviewerMaxIterations,
      handoffs: this.config.handoffs,
    });
  }
}

export function createTool<TInput>(opts: {
  name: string;
  description: string;
  schema: z.ZodType<TInput>;
  execute: AgentToolDef<TInput>["execute"];
}): AgentToolDef<TInput> {
  return opts;
}

export function createSkill(opts: {
  name: string;
  description: string;
  schema?: z.ZodType<any>;
  execute: (input: unknown, context: AgentContext) => Promise<unknown>;
}): AgentSkill {
  return {
    ...opts,
    enabled: true,
  };
}

export function createSubAgentTool(agent: Agent, description?: string): AgentToolDef<{ task: string }, string> {
  return {
    name: agent.name,
    description:
      description ??
      `Delegate a task to the "${agent.name}" sub-agent. It will complete the task and return the result.`,
    schema: z.object({
      task: z.string().describe("The full task description to send to the sub-agent"),
    }),
    execute: async ({ task }) => {
      const result = await agent.run(task);
      return result.answer;
    },
  };
}

export function createHandoffTool(
  agent: Agent,
  options?: {
    description?: string;
    includeHistory?: boolean;
  }
): AgentToolDef<{ message: string }, string> {
  return {
    name: `handoff_to_${agent.name.toLowerCase().replace(/\s+/g, "_")}`,
    description:
      options?.description ??
      `Hand off the conversation to the "${agent.name}" agent. Use this when the task requires specialized knowledge or capabilities that this agent doesn't have.`,
    schema: z.object({
      message: z.string().describe("The task or context to send to the target agent"),
    }),
    execute: async ({ message }, ctx) => {
      const result = await agent.handoff(ctx.agent, message, options?.includeHistory ?? false);
      return result.answer;
    },
  };
}
