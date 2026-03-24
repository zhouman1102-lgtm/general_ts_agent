/**
 * Demo 01: 基础用法
 * ─────────────
 * 演示 AgentBuilder 的链式调用、createTool 自定义工具、全部内置工具。
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-01-basic.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  calculatorTool,
  memorySearchTool,
  currentTimeTool,
  type ReActStep,
} from "./src/index";

// ─── LLM 配置 ──────────────────────────────────────────────
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 自定义工具 ────────────────────────────────────────────
const weatherTool = createTool({
  name: "get_weather",
  description: "获取城市当前天气（演示用 mock 数据）",
  schema: z.object({
    city: z.string().describe("城市名称"),
  }),
  execute: async ({ city }) => {
    const data: Record<string, object> = {
      tokyo: { temp: "22°C", condition: "Sunny", humidity: "60%" },
      london: { temp: "15°C", condition: "Cloudy", humidity: "78%" },
      paris: { temp: "18°C", condition: "Rainy", humidity: "85%" },
    };
    return data[city.toLowerCase()] ?? { error: `未知城市: ${city}` };
  },
});

const unitConverterTool = createTool({
  name: "convert_units",
  description: "单位换算",
  schema: z.object({
    value: z.number().describe("数值"),
    from: z.enum(["km", "m", "cm", "mm", "kg", "g", "lb"]),
    to: z.enum(["km", "m", "cm", "mm", "kg", "g", "lb"]),
  }),
  execute: async ({ value, from, to }) => {
    const conversions: Record<string, Record<string, number>> = {
      km: { km: 1, m: 1000, cm: 100000, mm: 1e6, kg: 0, g: 0, lb: 0 },
      m: { km: 0.001, m: 1, cm: 100, mm: 1000, kg: 0, g: 0, lb: 0 },
      kg: { km: 0, m: 0, cm: 0, mm: 0, kg: 1, g: 1000, lb: 2.20462 },
      g: { km: 0, m: 0, cm: 0, mm: 0, kg: 0.001, g: 1, lb: 0.00220462 },
      lb: { km: 0, m: 0, cm: 0, mm: 0, kg: 0.453592, g: 453.592, lb: 1 },
    };
    const factor = conversions[from]?.[to] ?? 0;
    if (factor === 0) return { error: `不支持 ${from} → ${to} 换算` };
    return { result: value * factor, from, to, value };
  },
});

// ─── 步骤日志 ─────────────────────────────────────────────
function logStep(step: ReActStep) {
  const icons: Record<string, string> = {
    thought: "💭", action: "🔧", observation: "👁️",
    final_answer: "✅", error: "❌", reasoning: "🧠",
  };
  const icon = icons[step.type] ?? "•";
  if (step.type === "action") {
    console.log(`\n${icon} ACTION   tool=${step.tool}`);
    console.log(`   input:`, JSON.stringify(step.input, null, 2));
  } else if (step.type === "observation") {
    console.log(`\n${icon} OBS      ${step.content.slice(0, 200)}`);
  } else {
    console.log(`\n${icon} ${step.type.padEnd(12)} ${step.content.slice(0, 120)}`);
  }
}

// ─── 构建 Agent ────────────────────────────────────────────
const agent = new AgentBuilder("ResearchAssistant")
  .withLLM(llm)
  .withPrompt(
    "你是一个乐于助人的研究助手。必须使用工具来准确回答问题。" +
    "当你准备好给出最终答案时，必须调用 __FINAL_ANSWER__ 工具。"
  )
  // 内置工具
  .withTool(calculatorTool)
  .withTool(memorySearchTool)
  .withTool(currentTimeTool)
  // 自定义工具
  .withTool(weatherTool)
  .withTool(unitConverterTool)
  // 压缩配置：token 超 3000 时自动摘要，保留最近 5 条
  .withAutoCompression({ maxTokens: 3000, keepRecentN: 5 })
  // 最多推理 10 步
  .withMaxIterations(10)
  // 步骤回调
  .onStep(logStep)
  .build();

// ─── 运行 ──────────────────────────────────────────────────
async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 01: 基础用法");
  console.log("═".repeat(60));

  const question = "东京和伦敦哪个更暖和？差多少度？";
  console.log(`\nUSER: ${question}\n`);

  const result = await agent.run(question);

  console.log(`\n${"─".repeat(60)}`);
  console.log(`FINAL ANSWER: ${result.answer}`);
  console.log(`迭代次数: ${result.iterations} | 步骤数: ${result.steps.length}`);
  if (result.cost) {
    console.log(
      `Token 使用: prompt=${result.cost.promptTokens} ` +
      `completion=${result.cost.completionTokens} ` +
      `total=${result.cost.totalTokens}`
    );
  }
  console.log(`耗时: ${result.totalLatencyMs}ms`);
}

main().catch(console.error);
