/**
 * Demo 03: Streaming 模式
 * ───────────────────────
 * 启用 streamChunks 后，LLM 输出的 token 会实时 emit { type: "chunk" } 步骤。
 * 工具调用也会以 tool_call_chunks 的形式实时合并。
 *
 * 适合场景: 需要实时展示 AI 思考过程（类 ChatGPT 体验）
 *
 * 注意: streaming 会增加 API 调用耗时（需等完整 tool_calls 才能执行工具），
 *       对延迟敏感的场景建议关闭。
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-03-streaming.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  calculatorTool,
  type ReActStep,
} from "./src/index";

// ─── LLM ───────────────────────────────────────────────────
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 工具 ───────────────────────────────────────────────────
const weatherTool = createTool({
  name: "get_weather",
  description: "获取城市天气",
  schema: z.object({ city: z.string().describe("城市名") }),
  execute: async ({ city }) => ({ temp: "22°C", condition: "Sunny" }),
});

// ─── 流式步骤处理器 ─────────────────────────────────────────
function streamStep(step: ReActStep) {
  switch (step.type) {
    case "chunk":
      // 实时打印 token chunk
      process.stdout.write(step.content);
      break;

    case "action":
      console.log("\n\n🔧 工具调用:", step.tool);
      console.log("   输入:", JSON.stringify(step.input));
      break;

    case "observation":
      console.log("\n👁️  观察结果:", step.content.slice(0, 100));
      break;

    case "thought":
    case "reasoning":
      // 带标签的思考过程
      break;

    case "final_answer":
      console.log("\n\n✅ 最终答案:", step.content);
      break;

    case "error":
      console.error("\n❌ 错误:", step.content);
      break;

    case "retry":
      console.warn(`\n⚠️  重试 ${step.attempt}/${step.maxRetries}: ${step.error}`);
      break;
  }
}

// ─── 构建 Agent (streamChunks = true) ─────────────────────
const agent = new AgentBuilder("StreamingAgent")
  .withLLM(llm)
  .withPrompt("你是一个乐于助人的助手。用工具获取信息。")
  .withTool(weatherTool)
  .withTool(calculatorTool)
  .withMaxIterations(8)
  // 启用 streaming — 会在每个 token chunk emit 步骤事件
  .onStep(streamStep)
  .build();

// 手动设置 streamChunks（builder 没有 withStreaming 方法）
(agent as any).config.streamChunks = true;

async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 03: Streaming 模式");
  console.log("═".repeat(60));
  console.log("\nUSER: 上海和北京现在的天气怎么样？\n");
  console.log("AGENT: ");

  const start = Date.now();
  const result = await agent.run("上海和北京现在的天气怎么样？");
  console.log(`\n\n${"─".repeat(60)}`);
  console.log(`耗时: ${Date.now() - start}ms`);
  console.log(`迭代: ${result.iterations} | 步骤: ${result.steps.length}`);
}

main().catch(console.error);
