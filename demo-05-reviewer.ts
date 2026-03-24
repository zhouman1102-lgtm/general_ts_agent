/**
 * Demo 05: Self-Reflection (评审 Agent)
 * ──────────────────────────────────────
 * 配置 withReviewer 后，Agent 得到初答后会交给评审 Agent 打分：
 *   - good   → 直接返回
 *   - retry  → 把评审意见注入上下文，让原 Agent 重试
 *   - poor   → 同 retry，但会多注入一条提示
 *
 * 适合场景: 需要高准确率的任务（客服、医疗、法律）
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-05-reviewer.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  calculatorTool,
  type ReActStep,
  type Agent,
} from "./src/index";

// ─── 主 LLM ────────────────────────────────────────────────
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 评审 LLM ──────────────────────────────────────────────
// 可以用更便宜的模型或专门的评审模型
const reviewerLlm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 0,
  maxTokens: 256,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 工具 ─────────────────────────────────────────────────
const searchTool = createTool({
  name: "web_search",
  description: "网络搜索",
  schema: z.object({ query: z.string() }),
  execute: async ({ query }) =>
    `[搜索结果 for "${query}"]: 这是一条模拟搜索结果。真实场景请接入 DuckDuckGo/Bing API。`,
});

const agentTool = createTool({
  name: "calculate",
  description: "数学计算",
  schema: z.object({ expression: z.string() }),
  execute: async ({ expression }) => {
    const sanitized = expression.replace(/[^0-9+\-*/().%\s]/g, "");
    const result = new Function(`return ${sanitized}`)();
    return { result, expression };
  },
});

// ─── 评审 Agent ────────────────────────────────────────────
const reviewer = new AgentBuilder("Reviewer")
  .withLLM(reviewerLlm)
  .withPrompt(
    "你是一个严谨的评审员。评审给定答案的质量。\n" +
    "分析答案是否正确、完整、有帮助。\n\n" +
    "回复格式（必须严格遵循）：\n" +
    "quality: good | retry | poor\n" +
    "reason: 详细说明判断理由\n" +
    "如果 retry 或 poor，必须在 reason 中给出具体的修正建议（以 'suggest: ...' 开头）"
  )
  .build();

const mainAgent = new AgentBuilder("Researcher")
  .withLLM(llm)
  .withPrompt(
    "你是一个严谨的研究助手。必须使用工具获取准确信息。\n" +
    "计算时必须使用 calculatorTool。"
  )
  .withTool(searchTool)
  .withTool(agentTool)
  .withTool(calculatorTool)
  .withMaxIterations(8)
  // 评审配置: 最多重审 2 次
  .withReviewer(reviewer, 2)
  .onStep((step: ReActStep) => {
    if (step.type === "reflection") {
      const qualityIcon = step.quality === "good" ? "✅" : step.quality === "retry" ? "🔄" : "⚠️";
      console.log(`\n${qualityIcon} 评审: ${step.quality}`);
      console.log(`   理由: ${step.reason.slice(0, 120)}`);
      if (step.suggestion) console.log(`   建议: ${step.suggestion.slice(0, 120)}`);
    }
  })
  .build();

async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 05: Self-Reflection");
  console.log("═".repeat(60));

  // 问题: 评审 Agent 会检查初答是否足够准确
  const q = "太阳到地球的距离是多少公里？光速每秒多少公里？光从太阳到地球需要多少时间？";
  console.log(`\nUSER: ${q}\n`);

  const result = await mainAgent.run(q);

  console.log(`\n${"─".repeat(60)}`);
  console.log(`✅ 最终答案: ${result.answer}`);
  console.log(`迭代: ${result.iterations} | 步骤: ${result.steps.length}`);

  // 统计评审次数
  const reflections = result.steps.filter((s) => s.type === "reflection");
  console.log(`评审次数: ${reflections.length}`);
  for (const r of reflections) {
    if (r.type === "reflection") {
      console.log(`  - ${r.quality}: ${r.reason.slice(0, 80)}`);
    }
  }
}

main().catch(console.error);
