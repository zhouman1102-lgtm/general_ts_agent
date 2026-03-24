# LLM Agent Framework

一个轻量、生产可用的 TypeScript Agent 框架，基于 [LangChain](https://github.com/langchain-ai/langchain) 构建。核心是 ReAct (Reasoning + Acting) 推理循环，支持工具调用、记忆管理、上下文压缩、子 Agent 编排。

## 特性

| 特性 | 说明 |
|------|------|
| 🧠 **ReAct 循环** | Thought → Action → Observation，支持结构化工具调用和文本 fallback |
| 🔧 **工具系统** | Zod schema 定义输入，类型安全，支持并行执行 |
| 💾 **记忆管理** | 多种存储后端 + 自动 LLM 摘要压缩 |
| 🔄 **重试 + 熔断** | 指数退避重试，连续失败自动熔断 |
| 🛡️ **Human-in-the-loop** | 工具可声明需人工确认，支持 approve/reject/modify |
| 🔍 **Self-reflection** | 可选评审 Agent 对答案打分，决定是否重试 |
| 🤝 **Agent Handoff** | Agent 之间互调用，支持传递对话历史 |
| 📡 **Streaming** | 支持 LLM token 流式输出和工具调用 chunk 合并 |
| 💰 **Cost Tracking** | 自动追踪 prompt/completion/total tokens |
| 🧪 **测试** | 54 个测试，覆盖核心逻辑 |

## 快速开始

```bash
npm install
```

运行演示（需配置 API Key）：

```bash
# 基础演示
KIMI_API_KEY=sk-xxx npx tsx demo.ts

# 多 Agent 编排
KIMI_API_KEY=sk-xxx npx tsx subagent-demo.ts
```

## 使用示例

### 基本用法

```typescript
import { AgentBuilder, createTool } from "./src";
import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";

const weatherTool = createTool({
  name: "get_weather",
  description: "Get current weather for a city.",
  schema: z.object({
    city: z.string(),
    units: z.enum(["celsius", "fahrenheit"]).optional(),
  }),
  execute: async ({ city }) => {
    return { temp: "22°C", condition: "Sunny" };
  },
});

const agent = new AgentBuilder("Assistant")
  .withLLM(new ChatOpenAI({
    model: "moonshot-v1-8k",
    apiKey: process.env.KIMI_API_KEY,
    configuration: { baseURL: "https://api.moonshot.cn/v1" },
  }))
  .withPrompt("You are a helpful assistant. Use tools when needed.")
  .withTool(weatherTool)
  .withMaxIterations(10)
  .onStep(step => console.log(step))
  .build();

const result = await agent.run("What's the weather in Tokyo?");
console.log(result.answer); // "The weather in Tokyo is 22°C and sunny."
```

### Streaming 模式

```typescript
const agent = new AgentBuilder("Assistant")
  .withLLM(llm)
  .withPrompt("...")
  // ...
  .withStreaming()  // 启用 streaming
  .onStep(step => {
    if (step.type === "chunk") {
      process.stdout.write(step.content);  // 实时打印 token
    }
  })
  .build();
```

### Human-in-the-loop

```typescript
const sensitiveTool = createTool({
  name: "send_email",
  schema: z.object({ to: z.string(), body: z.string() }),
  requiresConfirmation: true,  // 执行前需人工确认
  execute: async ({ to, body }) => { /* ... */ },
});

const agent = new AgentBuilder("Assistant")
  .withLLM(llm)
  .withTool(sensitiveTool)
  .withAskHuman(async (req) => {
    console.log(`Tool: ${req.tool}, Input:`, req.input);
    return { decision: "approve" }; // 或 "reject" / { decision: "modify", modifiedInput: {...} }
  })
  .build();
```

### 多 Agent 编排

```typescript
import { createSubAgentTool } from "./src";

const researcher = new AgentBuilder("Researcher")
  .withLLM(llm)
  .withPrompt("You research topics thoroughly.")
  .withTool(webSearchTool)
  .build();

const analyst = new AgentBuilder("Analyst")
  .withLLM(llm)
  .withPrompt("You analyze data and draw conclusions.")
  .build();

const orchestrator = new AgentBuilder("Orchestrator")
  .withLLM(llm)
  .withPrompt("You coordinate specialists to complete complex tasks.")
  .withTool(createSubAgentTool(researcher))
  .withTool(createSubAgentTool(analyst))
  .build();

const result = await orchestrator.run("Research AI trends and summarize the findings.");
```

### Agent Handoff

```typescript
import { createHandoffTool } from "./src";

// 将对话委托给另一个 agent，传递当前上下文
const agent1 = new AgentBuilder("Agent1").withLLM(llm).withTool(t1).build();
const agent2 = new AgentBuilder("Agent2").withLLM(llm).withTool(t2).build();

const agent1WithHandoff = new AgentBuilder("Agent1")
  .withLLM(llm)
  .withTool(t1)
  .withTool(createHandoffTool(agent2, { includeHistory: true }))
  .build();
```

### 记忆与压缩

```typescript
const agent = new AgentBuilder("Assistant")
  .withLLM(llm)
  .withPrompt("...")
  .withAutoCompression({ maxTokens: 6000, keepRecentN: 10 })
  .withMemoryStore(new SlidingWindowStore(50))  // 或 InMemoryStore / FileStore
  .build();
```

### Self-reflection

```typescript
const reviewer = new AgentBuilder("Reviewer")
  .withLLM(reviewerLlm)
  .withPrompt("You review answers and rate them good/retry/poor.")
  .build();

const agent = new AgentBuilder("Assistant")
  .withLLM(llm)
  .withPrompt("...")
  .withReviewer(reviewer, { reviewerMaxIterations: 2 })
  .build();
```

---

## API 参考

### AgentBuilder

```typescript
new AgentBuilder(name: string)
  .withLLM(llm: BaseLanguageModel)              // 必需
  .withPrompt(systemPrompt: string)              // 必需
  .withTool(tool: AgentToolDef)                 // 可多次调用
  .withTools(tool: AgentToolDef[])              // 批量添加
  .withMemoryStore(store: MemoryStore)           // 默认 InMemoryStore
  .withAutoCompression(opts: CompressOptions)   // 上下文压缩
  .withMaxIterations(n: number)                  // 默认 20
  .withMaxRetries(n: number)                    // 默认 3
  .withLLMTimeout(ms: number)                    // 默认 120000
  .withStreaming()                              // 启用 streaming
  .withAskHuman(fn: AskHumanFn)                 // 人工确认回调
  .withReviewer(agent: Agent, opts?)           // 评审 Agent
  .onStep(fn: (step: ReActStep) => void)       // 步骤回调
  .build(): Agent
```

### createTool

```typescript
createTool({
  name: string,
  description: string,
  schema: ZodObject,           // Zod schema 定义输入
  requiresConfirmation?: boolean,
  execute: async (input, ctx) => unknown
}): AgentToolDef
```

### createSubAgentTool

```typescript
createSubAgentTool(subAgent: Agent): AgentToolDef
// 将子 Agent 包装为工具，主 Agent 通过工具调用委托任务
```

### createHandoffTool

```typescript
createHandoffTool(target: Agent, options?: {
  description?: string,
  includeHistory?: boolean
}): AgentToolDef
```

### AgentConfig

```typescript
interface AgentConfig {
  name: string
  systemPrompt: string
  llm: BaseLanguageModel
  tools?: AgentToolDef[]
  memory?: MemoryStore
  compression?: { maxTokens: number; keepRecentN: number }
  maxIterations?: number
  maxRetries?: number
  llmTimeoutMs?: number
  streamChunks?: boolean
  askHuman?: (req: HumanApprovalRequest) => Promise<HumanResponse>
  reviewerAgent?: Agent
  reviewerMaxIterations?: number
  parent?: Agent
}
```

### AgentRunResult

```typescript
interface AgentRunResult {
  answer: string
  steps: ReActStep[]        // 所有推理步骤
  iterations: number
  tokensUsed?: number
  cost?: {
    promptTokens: number
    completionTokens: number
    totalTokens: number
  }
  totalLatencyMs?: number
}
```

### ReActStep 类型

```typescript
type ReActStep =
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
  | { type: "reflection"; quality: "good" | "retry" | "poor"; reason: string; suggestion?: string }
```

### 内置工具

| 工具 | 说明 |
|------|------|
| `calculatorTool` | 安全的数学表达式求值 |
| `memorySearchTool` | 在对话历史中全文搜索 |
| `scratchpadWriteTool` | 写入会话级草稿板 |
| `scratchpadReadTool` | 从草稿板读取 |
| `httpFetchTool` | HTTP GET 请求 |
| `currentTimeTool` | 获取当前时间 |
| `finalAnswerTool` | `__FINAL_ANSWER__` — 声明最终答案 |

### 存储后端

| 存储 | 说明 |
|------|------|
| `InMemoryStore` | 默认，全量保留历史 |
| `SlidingWindowStore` | 只保留最近 N 条消息 |
| `FileStore` | JSON 文件持久化，可选 maxMessages 限制 |

实现 `MemoryStore` 接口即可扩展为 Redis、SQLite 等持久化存储。

---

## 架构

```
AgentBuilder ──builds──▶ ReactAgent
                              │
              ┌───────────────┼──────────────────┐
              ▼               ▼                  ▼
         MemoryStore      Tools[]           Compressor
              │
         ┌────┴────┐
         ▼         ▼
   InMemory   FileStore / 自定义实现
```

### ReAct 循环流程

```
用户消息
    │
    ▼
┌─────────────────────┐
│    LLM (bindTools)  │
└──────────┬──────────┘
           │
    ┌──────┴──────┐
    │             │
 有 tool_calls   无 tool_calls
    │             │
    ▼             ▼
 handleToolCalls  parseReActOutput
    │             │
    ├─ __FINAL   ├─ FINAL_ANSWER ──▶ return ✅
    │─ 执行工具  ├─ ACTION ──▶ fallback 执行 ──▶ 继续
    │─ 观察结果  └─ THOUGHT ──▶ 继续思考
    │
    ▼
  循环
```

---

## 测试

```bash
npm run build        # 编译 TypeScript
npx vitest run       # 运行所有测试
npx vitest --watch   # 监听模式
```

**当前覆盖**：54 个测试，涵盖解析器、存储、提示词构建、Builder、Agent 核心逻辑。

---

## 配置

### Kimi / Moonshot

```typescript
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});
```

### OpenAI

```typescript
const llm = new ChatOpenAI({
  model: "gpt-4o",
  apiKey: process.env.OPENAI_API_KEY,
});
```

### Anthropic

```typescript
const llm = new ChatAnthropic({
  model: "claude-3-5-sonnet-20241022",
  apiKey: process.env.ANTHROPIC_API_KEY,
});
```

---

## 项目结构

```
src/
  core/
    agent.ts         # ReactAgent: ReAct 循环、工具执行、重试熔断
    builder.ts      # AgentBuilder + 工具创建工具
    types.ts        # TypeScript 接口定义
    parser.ts       # ReAct 输出正则解析 (EN/CN)
    prompt.ts       # 系统提示词 + Zod → JSON Schema
    tool-adapter.ts # AgentToolDef → DynamicStructuredTool
    tokenizer.ts    # tiktoken 封装
  memory/
    stores.ts       # 存储后端: InMemory / SlidingWindow / File
    compressor.ts   # LLM 摘要压缩
  tools/
    builtins.ts     # 内置工具集
__tests__/           # Vitest 测试套件
demo.ts              # 基础演示
subagent-demo.ts     # 多 Agent 演示
```

---

## 依赖

- `langchain` / `@langchain/core` — LLM 抽象
- `@langchain/openai` — OpenAI/Moonshot 等兼容 API
- `zod` — 运行时 schema 校验
- `zod-to-json-schema` — Zod → JSON Schema (ESM)
- `tiktoken` — BPE token 计数
- `vitest` / `@vitest/ui` — 测试框架
- `tsx` — 直接运行 TypeScript
