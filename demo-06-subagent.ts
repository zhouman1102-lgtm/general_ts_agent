/**
 * Demo 06: Sub-Agent (子 Agent)
 * ───────────────────────────────
 * 两种方式创建子 Agent：
 *
 * 1. spawnSubAgent() — 在主 Agent 内动态创建子 Agent，
 *                      继承主 Agent 的 memory 和工具
 *
 * 2. createSubAgentTool() — 将已有 Agent 包装为工具，
 *                           主 Agent 通过工具调用委托任务
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-06-subagent.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  createSubAgentTool,
  calculatorTool,
  type Agent,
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

// ─── 专用工具 ─────────────────────────────────────────────
const webSearchTool = createTool({
  name: "web_search",
  description: "搜索网络信息",
  schema: z.object({ query: z.string() }),
  execute: async ({ query }) =>
    `[搜索 "${query}"]: 模拟搜索结果，包含相关维基百科摘要。`,
});

const dataAnalysisTool = createTool({
  name: "analyze_data",
  description: "分析数据并生成报告",
  schema: z.object({
    data: z.string().describe("原始数据(JSON数组)"),
    method: z.enum(["trend", "summary", "comparison"]),
  }),
  execute: async ({ data, method }) => {
    let result: object;
    try {
      const parsed = JSON.parse(data);
      result = {
        method,
        count: parsed.length,
        sum: parsed.reduce((a: number, b: number) => a + b, 0),
        avg: parsed.reduce((a: number, b: number) => a + b, 0) / parsed.length,
      };
    } catch {
      result = { error: "无法解析数据" };
    }
    return result;
  },
});

const reportWritingTool = createTool({
  name: "write_report",
  description: "撰写结构化报告",
  schema: z.object({
    title: z.string(),
    sections: z.array(z.object({ heading: z.string(), content: z.string() })),
  }),
  execute: async ({ title, sections }) =>
    `报告: ${title}\n${sections.map((s) => `## ${s.heading}\n${s.content}`).join("\n")}`,
});

// ─── 方式一: createSubAgentTool ────────────────────────────
/**
 * 步骤:
 * 1. 创建专用的子 Agent (研究员、分析师、写作者)
 * 2. 用 createSubAgentTool 包装为工具
 * 3. 主 Agent 通过工具调用使用子 Agent
 */

// 研究员 Agent
const researcher = new AgentBuilder("Researcher")
  .withLLM(llm)
  .withPrompt("你是一个专业的研究员。使用 web_search 搜索可靠信息。")
  .withTool(webSearchTool)
  .withMaxIterations(5)
  .build();

// 分析师 Agent
const analyst = new AgentBuilder("DataAnalyst")
  .withLLM(llm)
  .withPrompt("你是一个数据分析专家。使用 analyze_data 分析数据。")
  .withTool(dataAnalysisTool)
  .withMaxIterations(3)
  .build();

// 写作者 Agent
const writer = new AgentBuilder("ReportWriter")
  .withLLM(llm)
  .withPrompt("你是一个专业的商业报告撰写者。使用 write_report 生成结构化报告。")
  .withTool(reportWritingTool)
  .withMaxIterations(3)
  .build();

// 主 Agent — 通过工具使用子 Agent
const orchestrator = new AgentBuilder("Orchestrator")
  .withLLM(llm)
  .withPrompt(
    "你是一个项目协调员。复杂的任务分解给专家子 Agent 处理。\n" +
    "子 Agent 会返回结果，你可以将多个结果汇总。\n" +
    "最后使用 __FINAL_ANSWER__ 给出完整答案。"
  )
  .withTool(createSubAgentTool(researcher, "搜索网络信息"))
  .withTool(createSubAgentTool(analyst, "分析数据"))
  .withTool(createSubAgentTool(writer, "撰写结构化报告"))
  .withMaxIterations(15)
  .onStep((step: ReActStep) => {
    if (step.type === "action") {
      console.log(`🔧 调用工具: ${step.tool}`);
    } else if (step.type === "observation") {
      console.log(`👁️  观察: ${step.content.slice(0, 80)}`);
    }
  })
  .build();

// ─── 方式二: spawnSubAgent (动态创建) ─────────────────────
/**
 * spawnSubAgent 在主 Agent 运行时动态创建子 Agent，
 * 继承主 Agent 的 memory（可选）和部分工具。
 *
 * 适合场景: 根据任务需要动态决定使用哪些工具/模型
 */
function demoSpawnSubAgent() {
  const main = new AgentBuilder("Main")
    .withLLM(llm)
    .withPrompt("主 Agent")
    .withTool(calculatorTool)
    .build();

  // 在运行时动态创建子 Agent
  const child = main.spawnSubAgent({
    name: "ChildAgent",
    llm,
    systemPrompt: "我是一个临时子 Agent，专门处理计算任务。",
    tools: [calculatorTool],
    maxIterations: 3,
  });

  console.log("spawnSubAgent 创建的子 Agent:", child.name);
  console.log("子 Agent 继承了父 Agent 的 memory:", child.config.parent === main);
  // child.run("计算 2^10")
}

// ─── 运行 ──────────────────────────────────────────────────
async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 06: Sub-Agent");
  console.log("═".repeat(60));

  console.log("\n=== 方式一: createSubAgentTool ===");
  console.log("任务: 研究 AI 发展趋势，分析数据，撰写报告\n");

  const task = `请完成以下任务：
1. 研究: "人工智能在医疗领域的应用"（使用 Researcher）
2. 分析: 数据 [10, 25, 47, 33, 89, 12, 67, 45, 78, 31]（使用 DataAnalyst）
3. 撰写报告（使用 ReportWriter）`;

  const result = await orchestrator.run(task);

  console.log(`\n${"─".repeat(60)}`);
  console.log(`最终答案: ${result.answer.slice(0, 200)}...`);
  console.log(`迭代: ${result.iterations} | 步骤: ${result.steps.length}`);

  console.log("\n=== 方式二: spawnSubAgent ===");
  demoSpawnSubAgent();
}

main().catch(console.error);
