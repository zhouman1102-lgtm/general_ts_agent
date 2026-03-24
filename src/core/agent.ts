import { HumanMessage, SystemMessage, AIMessage } from "@langchain/core/messages";
import type {
  Agent,
  AgentConfig,
  AgentContext,
  AgentRunResult,
  AgentSkill,
  AgentToolDef,
  LLMWithTools,
  MemoryMessage,
  ReActStep,
  ReviewerResult,
  TokenUsage,
} from "./types";
import { InMemoryStore } from "../memory/stores";
import { SummarizationCompressor } from "../memory/compressor";
import { buildReActSystemPrompt } from "./prompt";
import { parseReActOutput, toReActSteps } from "./parser";
import { toLangChainTool, setToolContext } from "./tool-adapter";
import { countTokensSync } from "./tokenizer";
import { finalAnswerTool } from "../tools/builtins";

const DEFAULT_MAX_ITERATIONS = 15;
const DEFAULT_MAX_TOKENS = 8000;
const DEFAULT_KEEP_RECENT = 10;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 60000;

export class ReactAgent implements Agent {
  readonly name: string;
  readonly config: AgentConfig;

  private tools: Map<string, AgentToolDef> = new Map();
  private skills: Map<string, AgentSkill> = new Map();
  private compressor = new SummarizationCompressor();
  private totalUsage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  private circuitBreakerFailures = 0;
  private readonly CIRCUIT_BREAKER_THRESHOLD = 3;

  constructor(config: AgentConfig) {
    this.name = config.name;
    this.config = config;

    this.tools.set(finalAnswerTool.name, finalAnswerTool as unknown as AgentToolDef);

    for (const tool of config.tools ?? []) {
      if (tool.name !== "__FINAL_ANSWER__") {
        this.tools.set(tool.name, tool);
      }
    }

    for (const skill of config.skills ?? []) {
      this.skills.set(skill.name, { ...skill, enabled: skill.enabled ?? true });
    }

    if (!config.memory) {
      (this.config as AgentConfig).memory = new InMemoryStore();
    }
  }

  registerTool(tool: AgentToolDef): void {
    if (tool.name !== "__FINAL_ANSWER__") {
      this.tools.set(tool.name, tool);
    }
  }

  registerSkill(skill: AgentSkill): void {
    this.skills.set(skill.name, skill);
    if (!skill.enabled && skill.enabled !== false) {
      const s = this.skills.get(skill.name)!;
      s.enabled = true;
    }
  }

  enableSkill(name: string): void {
    const skill = this.skills.get(name);
    if (skill) {
      skill.enabled = true;
    }
  }

  disableSkill(name: string): void {
    const skill = this.skills.get(name);
    if (skill) {
      skill.enabled = false;
    }
  }

  getSkill(name: string): AgentSkill | undefined {
    return this.skills.get(name);
  }

  listSkills(): AgentSkill[] {
    return Array.from(this.skills.values());
  }

  spawnSubAgent(config: Omit<AgentConfig, "parent">): Agent {
    return new ReactAgent({
      ...config,
      parent: this,
      memory: config.memory ?? this.config.memory,
    });
  }

  async handoff(target: Agent, message: string, includeHistory = false): Promise<AgentRunResult> {
    const step: ReActStep = {
      type: "handoff",
      from: this.name,
      to: target.name,
      message,
    };
    this.emit(step);

    const history = includeHistory ? (await this.config.memory?.getHistory() ?? []) : [];
    if (history.length > 0) {
      const handoverNote = `[Handover from ${this.name}]: The following is the conversation history for context:\n` +
        history.map((m) => `[${m.role}]: ${m.content}`).join("\n\n") +
        `\n\nNow continue with this task: ${message}`;
      const result = await target.run(handoverNote);
      return result;
    }

    return target.run(message);
  }

  async run(userMessage: string): Promise<AgentRunResult> {
    const startTime = Date.now();
    this.totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    this.circuitBreakerFailures = 0;

    const memory = this.config.memory!;
    const scratch = new Map<string, unknown>();
    const ctx: AgentContext = { agent: this, memory, scratch };

    const allSteps: ReActStep[] = [];
    let iterations = 0;
    const maxIter = this.config.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    const maxRetries = this.config.maxRetries ?? DEFAULT_MAX_RETRIES;

    await memory.add({ role: "user", content: userMessage, timestamp: Date.now() });

    const systemPrompt = await buildReActSystemPrompt(
      this.config.systemPrompt,
      Array.from(this.tools.values())
    );

    const runMessages: MemoryMessage[] = [];
    runMessages.push({ role: "user", content: userMessage, timestamp: Date.now() });

    const lcTools = Array.from(this.tools.values()).map(toLangChainTool);
    const llmWithTools = (this.config.llm as unknown as LLMWithTools).bindTools(lcTools);

    let finalResult: AgentRunResult | null = null;
    try {
      while (iterations < maxIter) {
        iterations++;

        setToolContext(ctx);

        const history = await this.maybeCompress(await memory.getHistory(), systemPrompt);
        const llmMessages = this.buildLLMMessages(systemPrompt, history, runMessages);

        let lcToolCalls: any[] = [];
        let textContent = "";

        if (this.config.streamChunks) {
          const streamGen = this.streamCallLLM(llmMessages, llmWithTools, maxRetries, allSteps, ctx);
          const result = await streamGen.next();
          if (result.done || !result.value) {
            break;
          }
          textContent = result.value.accumulatedText;
          lcToolCalls = result.value.mergedToolCalls;
        } else {
          const rawResponse = await this.callLLMWithRetry(llmMessages, llmWithTools, maxRetries, allSteps);
          if (!rawResponse) {
            if (this.circuitBreakerFailures >= this.CIRCUIT_BREAKER_THRESHOLD) {
              const step: ReActStep = {
                type: "error",
                content: `Circuit breaker open: ${this.CIRCUIT_BREAKER_THRESHOLD} consecutive LLM failures`,
              };
              this.emit(step);
              allSteps.push(step);
            }
            break;
          }
          lcToolCalls = rawResponse?.tool_calls ?? [];
          textContent = rawResponse?.content?.toString() ?? "";
          this.updateTokenUsage(rawResponse);

        }

        if (lcToolCalls.length > 0) {
          const answer = await this.handleToolCalls(
            lcToolCalls,
            textContent,
            ctx,
            runMessages,
            allSteps
          );
          if (answer !== null) {
            finalResult = this.buildResult(answer, allSteps, iterations, this.totalUsage, startTime);
            break;
          }
          continue;
        }

        const parsed = parseReActOutput(textContent);
        const steps = toReActSteps(parsed);

        for (const step of steps) {
          this.emit(step);
          allSteps.push(step);
        }

        runMessages.push({ role: "assistant", content: textContent, timestamp: Date.now() });

        if (parsed.finalAnswer) {
          const answer = parsed.finalAnswer;
          await memory.add({ role: "assistant", content: answer, timestamp: Date.now() });

          const shouldReflect = this.config.reviewerAgent && iterations <= (this.config.reviewerMaxIterations ?? 1);
          if (shouldReflect) {
            const reflectionStep: ReActStep = {
              type: "reflection",
              quality: "good",
              reason: "Initial answer obtained",
            };
            this.emit(reflectionStep);
            allSteps.push(reflectionStep);

            try {
              const review = await this.config.reviewerAgent!.run(
                `Review this answer and respond with quality (good/retry/poor) and reason.\n\nQuestion: ${userMessage}\n\nAnswer: ${answer}`
              );
              const quality = this.extractReviewQuality(review.answer);
              const reflectStep: ReActStep = {
                type: "reflection",
                quality,
                reason: review.answer,
                suggestion: review.answer.includes("suggest") ? review.answer : undefined,
              };
              this.emit(reflectStep);
              allSteps.push(reflectStep);

              if (quality === "retry") {
                const userMsg = `[Review feedback - please revise]: ${review.answer}`;
                runMessages.push({ role: "user", content: userMsg, timestamp: Date.now() });
                await memory.add({ role: "user", content: userMsg, timestamp: Date.now() });
                continue;
              }
            } catch (err) {
              const errStep: ReActStep = {
                type: "error",
                content: `Reviewer failed: ${String(err)}`,
              };
              this.emit(errStep);
              allSteps.push(errStep);
            }
          }

          finalResult = this.buildResult(answer, allSteps, iterations, this.totalUsage, startTime);
          break;
        }

        if (parsed.action) {
          const stop = await this.executeFallbackAction(parsed.action, ctx, runMessages, allSteps);
          if (stop) break;
        } else if (!parsed.finalAnswer) {
          runMessages.push({
            role: "user",
            content: "Continue. Take an ACTION or provide a FINAL ANSWER.",
            timestamp: Date.now(),
          });
        }
      }

      if (!finalResult) {
        const fallback = "I've reached the maximum number of reasoning steps without a final answer.";
        await memory.add({ role: "assistant", content: fallback, timestamp: Date.now() });
        finalResult = this.buildResult(fallback, allSteps, iterations, this.totalUsage, startTime);
      }
    } finally {
      if (memory.flush) await memory.flush();
    }
    return finalResult;
  }

  private async callLLMWithRetry(
    messages: any[],
    llmWithTools: any,
    maxRetries: number,
    allSteps: ReActStep[]
  ): Promise<any> {
    let lastError: unknown;
    const timeoutMs = this.config.llmTimeoutMs ?? DEFAULT_TIMEOUT_MS;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (this.circuitBreakerFailures >= this.CIRCUIT_BREAKER_THRESHOLD) {
        return null;
      }

      if (attempt > 0) {
        const step: ReActStep = {
          type: "retry",
          attempt,
          maxRetries,
          error: String(lastError),
        };
        this.emit(step);
        allSteps.push(step);
        await this.sleep(Math.pow(2, attempt) * 500);
      }

      try {
        const result = await this.withTimeout(
          llmWithTools.invoke(messages),
          timeoutMs
        );
        this.circuitBreakerFailures = 0;
        return result;
      } catch (err: unknown) {
        lastError = err;
        this.circuitBreakerFailures++;
        if (attempt < maxRetries) continue;
        const step: ReActStep = { type: "error", content: `LLM call failed: ${String(err)}` };
        this.emit(step);
        allSteps.push(step);
        return null;
      }
    }
    return null;
  }

  private async withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return Promise.race([
      promise,
      new Promise<T>((_, reject) =>
        setTimeout(() => reject(new Error(`LLM call timed out after ${ms}ms`)), ms)
      ),
    ]);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async *streamCallLLM(
    messages: any[],
    llmWithTools: any,
    maxRetries: number,
    allSteps: ReActStep[],
    _ctx: AgentContext
  ): AsyncGenerator<{ accumulatedText: string; mergedToolCalls: any[] }, any, undefined> {
    let lastError: unknown;
    const timeoutMs = this.config.llmTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.circuitBreakerFailures = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (this.circuitBreakerFailures >= this.CIRCUIT_BREAKER_THRESHOLD) {
        const step: ReActStep = {
          type: "error",
          content: `Circuit breaker open: ${this.CIRCUIT_BREAKER_THRESHOLD} consecutive LLM failures`,
        };
        this.emit(step);
        allSteps.push(step);
        return;
      }

      if (attempt > 0) {
        const step: ReActStep = { type: "retry", attempt, maxRetries, error: String(lastError) };
        this.emit(step);
        allSteps.push(step);
        await this.sleep(Math.pow(2, attempt) * 500);
      }

      try {
        let accumulatedText = "";
        const toolCallMap = new Map<string, { name?: string; args: string; index: number }>();

        const streamGen = await this.withTimeout(
          llmWithTools.stream(messages),
          timeoutMs
        ) as AsyncGenerator<any, void, unknown>;

        for await (const chunk of streamGen) {
          const textContent = typeof chunk.content === "string"
            ? chunk.content
            : Array.isArray(chunk.content)
              ? (chunk.content.map((c: any) => (typeof c === "string" ? c : c.text ?? "")).join(""))
              : "";

          if (textContent) {
            accumulatedText += textContent;
            const step: ReActStep = { type: "chunk", content: textContent };
            this.emit(step);
            allSteps.push(step);
          }

          const toolCallChunks: any[] = chunk.tool_call_chunks ?? chunk.tool_calls ?? [];
          for (const tc of toolCallChunks) {
            const key = tc.id ?? `index_${tc.index ?? 0}`;
            if (!toolCallMap.has(key)) {
              toolCallMap.set(key, { args: "", index: tc.index ?? 0 });
            }
            const entry = toolCallMap.get(key)!;
            if (tc.name) entry.name = tc.name;
            if (tc.args) entry.args += tc.args;
          }
        }

        this.circuitBreakerFailures = 0;

        const mergedToolCalls: any[] = [];
        for (const [, entry] of toolCallMap.entries()) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(entry.args || "{}");
          } catch {
            parsedArgs = {};
          }
          mergedToolCalls.push({ name: entry.name, args: parsedArgs, id: undefined });
        }

        yield { accumulatedText, mergedToolCalls };
        return;
      } catch (err: unknown) {
        lastError = err;
        this.circuitBreakerFailures++;
        if (attempt < maxRetries) continue;
        const step: ReActStep = { type: "error", content: `LLM streaming failed: ${String(err)}` };
        this.emit(step);
        allSteps.push(step);
        return;
      }
    }
  }

  private updateTokenUsage(response: any): void {
    const usage = response?.usage_metadata ?? response?.response_metadata?.tokenUsage;
    if (usage) {
      this.totalUsage.promptTokens += usage.prompt_tokens ?? 0;
      this.totalUsage.completionTokens += usage.completion_tokens ?? 0;
      this.totalUsage.totalTokens += usage.total_tokens ?? 0;
    }
  }

  private async handleToolCalls(
    lcToolCalls: any[],
    textContent: string,
    ctx: AgentContext,
    runMessages: MemoryMessage[],
    allSteps: ReActStep[]
  ): Promise<string | null> {
    const callResults: Array<{ tool: string; input: unknown; observation?: string; rejected?: boolean; answer?: string }> = [];

    for (const call of lcToolCalls) {
      const toolName = call.name;
      const toolArgs = call.args ?? {};

      if (toolName === "__FINAL_ANSWER__") {
        const answer: string = (toolArgs as { answer?: string }).answer ?? textContent;
        const step: ReActStep = { type: "final_answer", content: answer };
        this.emit(step);
        allSteps.push(step);
        return answer as string | null;
      }

      const toolDef = this.tools.get(toolName);

      runMessages.push({ role: "assistant", content: textContent, timestamp: Date.now() });

      if (toolDef?.requiresConfirmation && this.config.askHuman) {
        const waitStep: ReActStep = {
          type: "waiting_confirmation",
          tool: toolName,
          input: toolArgs,
        };
        this.emit(waitStep);
        allSteps.push(waitStep);

        const response = await this.config.askHuman({
          tool: toolName,
          input: toolArgs,
        });

        if (response.decision === "reject") {
          const rejectStep: ReActStep = { type: "human_rejected", tool: toolName };
          this.emit(rejectStep);
          allSteps.push(rejectStep);
          runMessages.push({
            role: "tool",
            content: `[Human rejected execution of ${toolName}]`,
            timestamp: Date.now(),
          });
          callResults.push({ tool: toolName, input: toolArgs, rejected: true });
          continue;
        }

        const approvedInput = response.decision === "modify" && response.modifiedInput
          ? response.modifiedInput
          : toolArgs;

        runMessages.push({
          role: "user",
          content: `[Human approved (${response.decision === "modify" ? "modified" : "original"}) input]`,
          timestamp: Date.now(),
        });

        const obsContent = await this.executeTool(toolName, approvedInput, ctx);
        this.appendObservation(obsContent, runMessages, allSteps);
        callResults.push({ tool: toolName, input: approvedInput, observation: obsContent });
      } else {
        callResults.push({ tool: toolName, input: toolArgs });
      }
    }

    const parallelCalls = callResults.filter((r) => !r.observation && !r.rejected);
    const confirmedCalls = callResults.filter((r) => r.observation || r.rejected);

    if (parallelCalls.length > 0) {
      const toolNames = parallelCalls.map((r) => r.tool).join(", ");
      const multiStep: ReActStep = {
        type: "action",
        tool: `[parallel] ${toolNames}`,
        input: parallelCalls.map((r) => r.input),
      };
      this.emit(multiStep);
      allSteps.push(multiStep);

      const results = await Promise.all(
        parallelCalls.map(async (call) => {
          const obs = await this.executeTool(call.tool, call.input, ctx);
          return { tool: call.tool, observation: obs };
        })
      );

      for (const { tool, observation } of results) {
        callResults.find((r) => r.tool === tool)!.observation = observation;
        const obsStep: ReActStep = { type: "observation", content: observation };
        this.emit(obsStep);
        allSteps.push(obsStep);
        runMessages.push({
          role: "tool",
          content: `[${tool}] OBSERVATION:\n${observation}`,
          timestamp: Date.now(),
        });
      }
    }

    for (const call of confirmedCalls) {
      if (call.observation) {
        runMessages.push({
          role: "tool",
          content: `OBSERVATION:\n${call.observation}`,
          timestamp: Date.now(),
        });
      }
    }

    return null;
  }

  private async executeFallbackAction(
    action: { tool: string; input: unknown },
    ctx: AgentContext,
    runMessages: MemoryMessage[],
    allSteps: ReActStep[]
  ): Promise<boolean> {
    const { tool: toolName, input } = action;
    const toolDef = this.tools.get(toolName);

    if (toolDef?.requiresConfirmation && this.config.askHuman) {
      const waitStep: ReActStep = {
        type: "waiting_confirmation",
        tool: toolName,
        input,
      };
      this.emit(waitStep);
      allSteps.push(waitStep);

      const response = await this.config.askHuman({ tool: toolName, input });

      if (response.decision === "reject") {
        const rejectStep: ReActStep = { type: "human_rejected", tool: toolName };
        this.emit(rejectStep);
        allSteps.push(rejectStep);
        runMessages.push({
          role: "tool",
          content: `[Human rejected execution of ${toolName}]`,
          timestamp: Date.now(),
        });
        return null as any;
      }

      const approvedInput = response.decision === "modify" && response.modifiedInput
        ? response.modifiedInput
        : input;

      runMessages.push({
        role: "user",
        content: `[Human approved]`,
        timestamp: Date.now(),
      });

      const obsContent = await this.executeTool(toolName, approvedInput, ctx);
      this.appendObservation(obsContent, runMessages, allSteps);
    } else {
      const actionStep: ReActStep = { type: "action", tool: toolName, input };
      this.emit(actionStep);
      allSteps.push(actionStep);

      const obsContent = await this.executeTool(toolName, input, ctx);
      this.appendObservation(obsContent, runMessages, allSteps);
    }

    return null as any;
  }

  private async executeTool(toolName: string, input: unknown, ctx: AgentContext): Promise<string> {
    const tool = this.tools.get(toolName);

    if (!tool) {
      return `Error: Tool "${toolName}" not found. Available tools: ${[...this.tools.keys()].join(", ")}`;
    }

    try {
      const validated = tool.schema.parse(input);
      const result = await tool.execute(validated, ctx);
      return typeof result === "string" ? result : JSON.stringify(result, null, 2);
    } catch (err: unknown) {
      return `Tool error: ${String(err)}`;
    }
  }

  private appendObservation(content: string, runMessages: MemoryMessage[], allSteps: ReActStep[]): void {
    const obsStep: ReActStep = { type: "observation", content };
    this.emit(obsStep);
    allSteps.push(obsStep);
    runMessages.push({ role: "tool", content: `OBSERVATION:\n${content}`, timestamp: Date.now() });
  }

  private buildResult(
    answer: string,
    steps: ReActStep[],
    iterations: number,
    usage: TokenUsage,
    startTime: number
  ): AgentRunResult {
    return {
      answer,
      steps,
      iterations,
      tokensUsed: usage.totalTokens,
      cost: usage,
      totalLatencyMs: Date.now() - startTime,
    };
  }

  private emit(step: ReActStep): void {
    this.config.onStep?.(step);
  }

  private extractReviewQuality(answer: string): "good" | "retry" | "poor" {
    const lower = answer.toLowerCase();
    if (lower.includes("retry") || lower.includes("revise") || lower.includes("incorrect")) return "retry";
    if (lower.includes("poor") || lower.includes("wrong") || lower.includes("bad")) return "poor";
    return "good";
  }

  private async maybeCompress(
    history: MemoryMessage[],
    _systemPrompt: string
  ): Promise<MemoryMessage[]> {
    const opts = this.config.compression ?? {
      maxTokens: DEFAULT_MAX_TOKENS,
      keepRecentN: DEFAULT_KEEP_RECENT,
    };

    const tokens = history.reduce((sum, m) => sum + countTokensSync(m.content), 0);
    if (tokens < opts.maxTokens) return history;

    console.log(`[${this.name}] Context too large (${tokens} tokens) — compressing...`);

    const compressed = await this.compressor.compress(history, this.config.llm, opts);

    const mem = this.config.memory!;
    await mem.clear();
    for (const m of compressed) await mem.add(m);

    return compressed;
  }

  private buildLLMMessages(
    systemPrompt: string,
    history: MemoryMessage[],
    runMessages: MemoryMessage[]
  ) {
    const msgs: Array<SystemMessage | HumanMessage | AIMessage> = [
      new SystemMessage(systemPrompt),
    ];

    const currentContent = new Set(runMessages.map((m) => m.content));
    for (const msg of history) {
      if (currentContent.has(msg.content)) continue;
      if (msg.role === "user") msgs.push(new HumanMessage(msg.content));
      else if (msg.content.trim()) msgs.push(new AIMessage(msg.content));
    }

    for (const msg of runMessages) {
      if (msg.role === "user") msgs.push(new HumanMessage(msg.content));
      else if (msg.content.trim()) msgs.push(new AIMessage(msg.content));
      else if (msg.content === "") {
        continue;
      }
    }

    return msgs;
  }
}
