/**
 * Demo 07: Agent Handoff
 * ──────────────────────
 * createHandoffTool 创建"交接"工具，将对话委托给另一个 Agent。
 *
 * 与 createSubAgentTool 的区别:
 *   createSubAgentTool  — 子 Agent 独立运行任务，返回结果
 *   createHandoffTool  — 将当前对话上下文交接给目标 Agent，
 *                          目标 Agent 继续与用户对话
 *
 * includeHistory: 是否把当前对话历史传给目标 Agent
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-07-handoff.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  createHandoffTool,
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

// ─── 各领域专家 Agent ─────────────────────────────────────
const mathExpert = new AgentBuilder("MathExpert")
  .withLLM(llm)
  .withPrompt(
    "你是数学专家。擅长算术、代数、几何、概率统计。\n" +
    "回答要清晰简洁，展示关键步骤。"
  )
  .build();

const historyExpert = new AgentBuilder("HistoryExpert")
  .withLLM(llm)
  .withPrompt(
    "你是历史学家。擅长分析历史事件、人物和影响。\n" +
    "用生动的叙述方式讲解历史。"
  )
  .build();

const techExpert = new AgentBuilder("TechExpert")
  .withLLM(llm)
  .withPrompt(
    "你是科技专家。了解前沿技术、编程、数据科学。\n" +
    "回答要实用、有深度。"
  )
  .build();

// ─── 接待员 Agent — 判断问题类型并交接 ────────────────────
const receptionist = new AgentBuilder("Receptionist")
  .withLLM(llm)
  .withPrompt(
    "你是一个热情的接待员。用户会问你各种问题。\n" +
    "判断问题属于哪个领域，然后交接给对应专家：\n" +
    "  - 数学/计算问题 → MathExpert\n" +
    "  - 历史/文化问题 → HistoryExpert\n" +
    "  - 科技/编程问题 → TechExpert\n" +
    "  - 其他问题 → 自己回答\n\n" +
    "使用 handoff 工具交接给专家，includeHistory=true。"
  )
  // 添加所有专家的交接工具
  .withTool(createHandoffTool(mathExpert, {
    description: "数学专家，处理计算和数学问题",
    includeHistory: true,
  }))
  .withTool(createHandoffTool(historyExpert, {
    description: "历史专家，处理历史和文化问题",
    includeHistory: true,
  }))
  .withTool(createHandoffTool(techExpert, {
    description: "科技专家，处理技术和编程问题",
    includeHistory: true,
  }))
  .withMaxIterations(10)
  .onStep((step: ReActStep) => {
    if (step.type === "handoff") {
      console.log(`\n🔀 Handoff: ${step.from} → ${step.to}`);
      console.log(`   消息: ${step.message.slice(0, 80)}...`);
    } else if (step.type === "action") {
      console.log(`\n🔧 工具: ${step.tool}`);
    } else if (step.type === "final_answer") {
      console.log(`\n✅ 专家回答: ${step.content.slice(0, 150)}`);
    }
  })
  .build();

// ─── 直接使用 handoff() 方法 ───────────────────────────────
/**
 * Agent 接口提供 handoff() 方法，可直接调用：
 *
 * const result = await agentA.handoff(agentB, "任务描述", includeHistory?)
 *
 * 与 createHandoffTool 的区别:
 *   createHandoffTool — 工具化，供 LLM 自主决策何时交接
 *   agent.handoff()   — 代码层面强制交接，用于工作流编排
 */

// ─── 运行 ──────────────────────────────────────────────────
async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 07: Agent Handoff");
  console.log("═".repeat(60));

  const questions = [
    "解释一下斐波那契数列的通项公式",
    "工业革命对欧洲社会的影响是什么？",
    "React 的虚拟 DOM 是什么原理？",
  ];

  for (const q of questions) {
    console.log(`\n${"─".repeat(60)}`);
    console.log(`USER: ${q}`);
    console.log("─".repeat(60));
    const result = await receptionist.run(q);
    console.log(`\n📋 最终答案: ${result.answer.slice(0, 200)}...`);
  }

  // 演示直接调用 handoff
  console.log(`\n${"═".repeat(60)}`);
  console.log(" 直接调用 agent.handoff():");
  console.log("═".repeat(60));
  const handoffResult = await mathExpert.handoff(
    historyExpert,
    "请介绍一下第二次世界大战的起因",
    false  // 不传历史
  );
  console.log(`\n🔀 Handoff MathExpert → HistoryExpert`);
  console.log(`答案: ${handoffResult.answer.slice(0, 150)}...`);
}

main().catch(console.error);
