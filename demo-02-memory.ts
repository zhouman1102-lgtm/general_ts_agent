/**
 * Demo 02: 记忆管理
 * ─────────────
 * 演示三种存储后端和自动压缩。
 *
 *  - InMemoryStore:     全量保留，默认
 *  - SlidingWindowStore: 只保留最近 N 条
 *  - FileStore:         JSON 文件持久化
 *  - withAutoCompression: token 超量时自动 LLM 摘要
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-02-memory.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  InMemoryStore,
  SlidingWindowStore,
  FileStore,
  createTool,
  calculatorTool,
  currentTimeTool,
} from "./src/index";

// ─── LLM ───────────────────────────────────────────────────
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 存储后端对比 ──────────────────────────────────────────

/**
 * 1. InMemoryStore — 默认，最简单的实现
 *
 * 优点: 无 IO，开箱即用
 * 缺点: 进程重启后对话丢失
 */
const inMemoryStore = new InMemoryStore();

/**
 * 2. SlidingWindowStore — 只保留最近 N 条消息
 *
 * 适合: 只需要近期上下文、节省 token 的场景
 *
 * 注意: SlidingWindowStore 不做 token 估算，超量后直接丢弃旧消息。
 *       如果需要精确 token 控制，使用 withAutoCompression。
 */
const slidingWindowStore = new SlidingWindowStore(20); // 最多保留 20 条

/**
 * 3. FileStore — 持久化到 JSON 文件
 *
 * 适合: 需要跨会话保留对话历史
 *
 * 选项:
 *   - filePath:      文件路径
 *   - maxMessages:   最多保留多少条（默认无限）
 *   - persistOnAdd:  每次 add 后自动落盘（默认 true）
 */
const fileStore = new FileStore({
  filePath: "./tmp/chat-history.json",
  maxMessages: 100,
  persistOnAdd: true,
});

/**
 * 4. 自定义 MemoryStore — 实现 MemoryStore 接口即可
 *
 * interface MemoryStore {
 *   add(message: MemoryMessage): Promise<void>
 *   getHistory(): Promise<MemoryMessage[]>
 *   getRecent(n: number): Promise<MemoryMessage[]>
 *   clear(): Promise<void>
 *   estimatedTokens(): Promise<number>
 *   flush?(): Promise<void>         // 可选，用于批量持久化
 * }
 *
 * 示例: RedisStore, SQLiteStore, ChromaDBStore...
 */

// ─── 演示: 用 InMemoryStore 构建 Agent ────────────────────
const searchTool = createTool({
  name: "wiki_search",
  description: "模拟维基百科搜索",
  schema: z.object({ query: z.string() }),
  execute: async ({ query }) => `以下是与"${query}"相关的 Wikipedia 摘要：...(模拟内容)`,
});

const agent = new AgentBuilder("MemoryDemo")
  .withLLM(llm)
  .withPrompt("你是一个知识渊博的助手。使用工具搜索信息。")
  .withTool(searchTool)
  .withTool(calculatorTool)
  .withTool(currentTimeTool)
  // 使用 InMemoryStore（也可换成 fileStore / slidingWindowStore）
  .withMemory(inMemoryStore)
  // 自动压缩: token 超 500 时，摘要旧消息，保留最近 3 条
  .withAutoCompression({ maxTokens: 500, keepRecentN: 3 })
  .withMaxIterations(5)
  .build();

// ─── 多轮对话演示 ─────────────────────────────────────────
async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 02: 记忆管理");
  console.log("═".repeat(60));

  // 第一轮
  const q1 = "量子计算的基本原理是什么？";
  console.log(`\n[Round 1] USER: ${q1}`);
  const r1 = await agent.run(q1);
  console.log(`FINAL: ${r1.answer.slice(0, 100)}...`);
  console.log(`Token: ${r1.cost?.totalTokens ?? "N/A"}`);

  // 第二轮 — 依赖上下文
  const q2 = "能举一个具体的应用例子吗？";
  console.log(`\n[Round 2] USER: ${q2}`);
  const r2 = await agent.run(q2);
  console.log(`FINAL: ${r2.answer.slice(0, 100)}...`);

  // 第三轮
  const q3 = "和经典计算相比有什么优缺点？";
  console.log(`\n[Round 3] USER: ${q3}`);
  const r3 = await agent.run(q3);
  console.log(`FINAL: ${r3.answer.slice(0, 100)}...`);

  // 查看历史
  const history = await inMemoryStore.getHistory();
  console.log(`\n${"─".repeat(60)}`);
  console.log(`对话历史共 ${history.length} 条消息`);
  for (const msg of history) {
    const preview = msg.content.slice(0, 60).replace(/\n/g, " ");
    console.log(`  [${msg.role.padEnd(10)}] ${preview}...`);
  }

  // 手动保存（FileStore 适用）
  if ("flush" in inMemoryStore && inMemoryStore.flush) {
    await inMemoryStore.flush();
    console.log("\n✅ InMemoryStore.flush() 已调用");
  }
}

main().catch(console.error);
