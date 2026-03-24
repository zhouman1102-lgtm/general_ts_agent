/**
 * Demo 08: 纯推理模式 (无需工具)
 * ─────────────────────────────────
 * Agent 可以完全不注册任何工具，只靠文本 ReAct 解析工作。
 *
 * 当 LLM 不生成 tool_calls 时，框架会尝试用正则解析 LLM 的文本输出：
 *   - THOUGHT / 思考 → 推理步骤
 *   - ACTION / 操作 → 执行内置 fallback
 *   - OBSERVATION / 观察 → 结果
 *   - FINAL_ANSWER / 最终答案 → 结束
 *
 * 支持中英文解析。
 *
 * 注意: 纯推理模式不如工具调用可靠（依赖 prompt 和模型能力）。
 *       建议有明确动作的任务使用工具调用。
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-08-reasoning.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import {
  AgentBuilder,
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

// ─── 纯推理 Agent (无工具) ─────────────────────────────────
const reasoningAgent = new AgentBuilder("Reasoner")
  .withLLM(llm)
  .withPrompt(
    "你是一个善于思考的助手。\n" +
    "使用以下格式回答问题：\n\n" +
    "思考: [你的推理过程]\n" +
    "最终答案: [你的结论]\n\n" +
    "请一步步推理，不需要使用任何工具。"
  )
  .withMaxIterations(3)
  .onStep((step: ReActStep) => {
    if (step.type === "thought") {
      console.log(`💭 思考: ${step.content.slice(0, 100)}`);
    } else if (step.type === "reasoning") {
      console.log(`🧠 推理: ${step.content.slice(0, 100)}`);
    } else if (step.type === "final_answer") {
      console.log(`\n✅ 最终答案: ${step.content}`);
    } else if (step.type === "error") {
      console.log(`❌ 错误: ${step.content}`);
    }
  })
  .build();

// ─── 混合模式 Agent (有工具 + 有推理) ─────────────────────
const hybridAgent = new AgentBuilder("HybridAssistant")
  .withLLM(llm)
  .withPrompt(
    "你是一个多能力的助手。\n" +
    "简单问题直接推理回答。\n" +
    "需要精确计算时使用 calculator 工具。"
  )
  .withMaxIterations(5)
  .build();

// ─── ReAct 解析器支持的格式 ─────────────────────────────────
/**
 * 英文模式:
 *   THOUGHT: ...
 *   ACTION: tool_name[arg]
 *   OBSERVATION: ...
 *   FINAL ANSWER: ...
 *
 * 中文模式:
 *   思考: ...
 *   操作: tool_name[arg]
 *   观察: ...
 *   最终答案: ...
 *
 * 混合模式也支持。
 */

// ─── 运行 ──────────────────────────────────────────────────
async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 08: 纯推理模式");
  console.log("═".repeat(60));

  // 纯推理问题
  const reasoningQuestions = [
    "如果所有的猫都是动物，有些动物是黑的，所以？",
    "一个数列: 2, 6, 12, 20, 30... 下一个数字是什么？",
  ];

  console.log("\n=== 纯推理 (无工具) ===");
  for (const q of reasoningQuestions) {
    console.log(`\nUSER: ${q}`);
    const result = await reasoningAgent.run(q);
    console.log(`迭代: ${result.iterations}`);
    // 查看所有解析出的步骤
    const thoughts = result.steps.filter(
      (s) => s.type === "thought" || s.type === "reasoning"
    );
    console.log(`解析出的推理步骤: ${thoughts.length}`);
  }

  console.log(`\n${"═".repeat(60)}`);
  console.log("=== 查看 AgentRunResult 完整结构 ===");
  console.log("═".repeat(60));

  const r = await reasoningAgent.run("1 + 1 等于多少？");
  console.log("\nAgentRunResult:");
  console.log(`  answer:        ${r.answer}`);
  console.log(`  iterations:    ${r.iterations}`);
  console.log(`  steps.length:  ${r.steps.length}`);
  console.log(`  tokensUsed:    ${r.tokensUsed ?? "N/A"}`);
  console.log(`  totalLatencyMs: ${r.totalLatencyMs}ms`);

  console.log("\n所有步骤:");
  for (const s of r.steps) {
    if (s.type === "thought" || s.type === "reasoning") {
      console.log(`  💭 ${s.type}: ${s.content.slice(0, 80)}`);
    } else if (s.type === "final_answer") {
      console.log(`  ✅ final_answer: ${s.content}`);
    }
  }
}

main().catch(console.error);
