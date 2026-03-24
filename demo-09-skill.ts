/**
 * Demo 09: Skill 机制
 * ───────────────
 * Skills 是更高级别的能力抽象，与工具类似但更轻量。
 * 支持动态启用/禁用，可用于能力管理。
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-09-skill.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createSkill,
  createTool,
  type AgentSkill,
} from "./src/index";

// ─── LLM ───────────────────────────────────────────────────
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 定义 Skill ─────────────────────────────────────────────
/**
 * Skill 与 Tool 的区别：
 * - Tool: 用于 LLM 调用，需要 schema 定义输入
 * - Skill: 更轻量，可用于代码层面能力管理，支持启用/禁用
 *
 * 适用场景：
 * - 能力分组（如"数据分析"、"内容生成"）
 * - 运行时动态启用/禁用能力
 * - 权限管理
 */

// Skill 示例: 数据分析
const dataAnalysisSkill = createSkill({
  name: "data_analysis",
  description: "高级数据分析能力，包括统计、图表、趋势分析",
  execute: async (input, _ctx) => {
    return { skill: "data_analysis", result: "分析完成", data: input };
  },
});

// Skill 示例: 内容创作
const contentCreationSkill = createSkill({
  name: "content_creation",
  description: "写作、摘要、改写等文本生成能力",
  execute: async (input, _ctx) => {
    return { skill: "content_creation", result: "创作完成", content: input };
  },
});

// Skill 示例: 翻译
const translationSkill = createSkill({
  name: "translation",
  description: "多语言翻译能力",
  schema: z.object({
    text: z.string(),
    targetLang: z.string(),
  }),
  execute: async (input, _ctx) => {
    const { text, targetLang } = input as { text: string; targetLang: string };
    return { skill: "translation", original: text, translated: `[${targetLang}] ${text}` };
  },
});

// ─── 使用 Skills ─────────────────────────────────────────────
const agent = new AgentBuilder("Assistant")
  .withLLM(llm)
  .withPrompt("你是一个多功能的助手。")
  .withSkill(dataAnalysisSkill)
  .withSkill(contentCreationSkill)
  .withSkill(translationSkill)
  .withMaxIterations(5)
  .build();

async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 09: Skill 机制");
  console.log("═".repeat(60));

  // 列出所有 skills
  console.log("\n📋 已注册的 Skills:");
  const skills = agent.listSkills();
  for (const s of skills) {
    console.log(`  - ${s.name}: ${s.description} [${s.enabled ? "enabled" : "disabled"}]`);
  }

  // 测试技能注册
  console.log("\n🔧 测试 skill 注册:");
  const daSkill = agent.getSkill("data_analysis");
  console.log(`  getSkill('data_analysis'): ${daSkill?.name ?? "not found"}`);

  // 测试启用/禁用
  console.log("\n🔄 测试启用/禁用:");
  agent.disableSkill("content_creation");
  console.log("  禁用 content_creation 后:");
  console.log(`    content_creation: ${agent.getSkill("content_creation")?.enabled}`);
  
  agent.enableSkill("content_creation");
  console.log("  启用 content_creation 后:");
  console.log(`    content_creation: ${agent.getSkill("content_creation")?.enabled}`);

  // 执行 skill（通过代码直接调用，不通过 LLM）
  console.log("\n⚡ 直接调用 skill:");
  const skillResult = await agent.getSkill("translation")?.execute(
    { text: "Hello World", targetLang: "中文" },
    { agent, memory: {} as any, scratch: new Map() }
  );
  console.log(`  翻译 result:`, skillResult);

  console.log("\n✅ Skill 机制演示完成");
  console.log("\n💡 与 Tool 的配合使用:");
  console.log("   - Tool: LLM 自动调用，需要 schema");
  console.log("   - Skill: 代码层面管理，支持动态启用/禁用");
}

main().catch(console.error);