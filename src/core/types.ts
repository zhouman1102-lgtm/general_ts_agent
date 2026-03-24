import { z } from "zod";
import { BaseLanguageModel } from "@langchain/core/language_models/base";

export interface AgentToolDef<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  schema: z.ZodType<TInput>;
  execute: (input: TInput, context: AgentContext) => Promise<TOutput>;
  requiresConfirmation?: boolean;
}

export interface AgentSkill {
  name: string;
  description: string;
  schema?: z.ZodType<any>;
  execute: (input: unknown, context: AgentContext) => Promise<unknown>;
  enabled?: boolean;
}

export interface MemoryMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

export interface MemoryStore {
  add(message: MemoryMessage): Promise<void>;
  getHistory(): Promise<MemoryMessage[]>;
  getRecent(n: number): Promise<MemoryMessage[]>;
  clear(): Promise<void>;
  estimatedTokens(): Promise<number>;
  flush?(): Promise<void>;
}

export interface ContextCompressor {
  compress(
    messages: MemoryMessage[],
    llm: BaseLanguageModel,
    options: CompressOptions
  ): Promise<MemoryMessage[]>;
}

export interface CompressOptions {
  maxTokens: number;
  keepRecentN: number;
}

export type ReActStep =
  | { type: "thought"; content: string }
  | { type: "action"; tool: string; input: unknown }
  | { type: "observation"; content: string }
  | { type: "final_answer"; content: string }
  | { type: "error"; content: string }
  | { type: "reasoning"; content: string }
  | { type: "waiting_confirmation"; tool: string; input: unknown }
  | { type: "human_input"; content: string }
  | { type: "human_rejected"; tool: string }
  | { type: "chunk"; content: string }
  | { type: "retry"; attempt: number; maxRetries: number; error: string }
  | { type: "handoff"; from: string; to: string; message: string }
  | { type: "reflection"; quality: "good" | "retry" | "poor"; reason: string; suggestion?: string };

export interface HumanApprovalRequest {
  tool: string;
  input: unknown;
  reason?: string;
}

export type HumanDecision = "approve" | "reject" | "modify";
export interface HumanResponse {
  decision: HumanDecision;
  modifiedInput?: unknown;
  reason?: string;
}

export interface AgentConfig {
  name: string;
  systemPrompt: string;
  llm: BaseLanguageModel;
  tools?: AgentToolDef[];
  skills?: AgentSkill[];
  memory?: MemoryStore;
  compression?: CompressOptions;
  maxIterations?: number;
  onStep?: (step: ReActStep) => void;
  parent?: Agent;
  askHuman?: (req: HumanApprovalRequest) => Promise<HumanResponse>;
  maxRetries?: number;
  llmTimeoutMs?: number;
  streamChunks?: boolean;
}

export interface AgentContext {
  agent: Agent;
  memory: MemoryStore;
  scratch: Map<string, unknown>;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AgentRunResult {
  answer: string;
  steps: ReActStep[];
  iterations: number;
  tokensUsed?: number;
  cost?: TokenUsage;
  totalLatencyMs?: number;
}

export interface Agent {
  readonly name: string;
  readonly config: AgentConfig;
  run(userMessage: string): Promise<AgentRunResult>;
  registerTool(tool: AgentToolDef): void;
  spawnSubAgent(config: Omit<AgentConfig, "parent">): Agent;
  handoff(target: Agent, message: string, includeHistory?: boolean): Promise<AgentRunResult>;
}

export interface ReviewerResult {
  quality: "good" | "retry" | "poor";
  reason: string;
  suggestions?: string[];
}

export interface AgentConfig {
  name: string;
  systemPrompt: string;
  llm: BaseLanguageModel;
  tools?: AgentToolDef[];
  memory?: MemoryStore;
  compression?: CompressOptions;
  maxIterations?: number;
  onStep?: (step: ReActStep) => void;
  parent?: Agent;
  askHuman?: (req: HumanApprovalRequest) => Promise<HumanResponse>;
  maxRetries?: number;
  llmTimeoutMs?: number;
  streamChunks?: boolean;
  reviewerAgent?: Agent;
  reviewerMaxIterations?: number;
  handoffs?: Agent[];
}


export interface LLMWithTools {
  bindTools(tools: any[]): { invoke(messages: any[]): Promise<any> };
}

