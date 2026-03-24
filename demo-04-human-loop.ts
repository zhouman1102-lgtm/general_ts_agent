/**
 * Demo 04: Human-in-the-Loop
 * ──────────────────────────
 * 工具可声明 requiresConfirmation: true，执行前会暂停并调用 askHuman 回调。
 * 用户可以 approve（直接执行）、reject（跳过）或 modify（修改参数后执行）。
 *
 * 适合场景: 敏感操作（发邮件/支付）、需要人工审核的决策
 *
 * 运行: KIMI_API_KEY=sk-xxx npx tsx demo-04-human-loop.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  type ReActStep,
  type HumanApprovalRequest,
  type HumanResponse,
} from "./src/index";

// ─── LLM ───────────────────────────────────────────────────
const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: { baseURL: "https://api.moonshot.cn/v1" },
});

// ─── 需要确认的工具 ────────────────────────────────────────
// 注意: requiresConfirmation 只在 askHuman 回调存在时生效
const sendEmailTool = createTool({
  name: "send_email",
  description: "发送邮件",
  schema: z.object({
    to: z.string().email().describe("收件人邮箱"),
    subject: z.string().describe("邮件主题"),
    body: z.string().describe("邮件正文"),
  }),
  // 需要人工确认
  requiresConfirmation: true,
  execute: async ({ to, subject, body }) => {
    // 模拟发送
    return { status: "sent", to, subject, timestamp: new Date().toISOString() };
  },
});

const deleteDataTool = createTool({
  name: "delete_user_data",
  description: "删除用户数据（危险操作）",
  schema: z.object({
    userId: z.string().describe("用户ID"),
    confirmCode: z.string().describe("二次确认码"),
  }),
  requiresConfirmation: true,
  execute: async ({ userId, confirmCode }) => {
    return { deleted: true, userId, confirmCode };
  },
});

const normalTool = createTool({
  name: "get_stock_price",
  description: "查询股票价格",
  schema: z.object({ symbol: z.string().describe("股票代码") }),
  execute: async ({ symbol }) => ({ symbol, price: Math.random() * 1000 }),
});

// ─── 人工确认回调 ───────────────────────────────────────────
// 演示中自动处理，生产环境替换为真实 UI 交互
let pendingRequest: HumanApprovalRequest | null = null;
let resolveResponse: ((r: HumanResponse) => void) | null = null;

// 模拟异步等待用户响应
function askHuman(req: HumanApprovalRequest): Promise<HumanResponse> {
  console.log(`\n${"█".repeat(60)}`);
  console.log("⚠️  需要人工确认:");
  console.log(`   工具: ${req.tool}`);
  console.log(`   参数:`, JSON.stringify(req.input, null, 2));
  console.log("   选项: [A]pprove / [R]eject / [M]odify");
  console.log("█".repeat(60));

  // 在演示中，演示 approve
  // 生产环境: 这里应该等待用户输入
  return new Promise((resolve) => {
    pendingRequest = req;
    resolveResponse = resolve;

    // 演示: 自动 approve
    setTimeout(() => {
      const response: HumanResponse = { decision: "approve" };
      console.log(`✅ 自动 [A]pprove (演示模式)`);
      resolve(response);
    }, 1000);
  });
}

function logStep(step: ReActStep) {
  if (step.type === "waiting_confirmation") {
    console.log(`\n⏳ 等待确认: ${step.tool}`);
    console.log(`   参数:`, JSON.stringify(step.input));
  } else if (step.type === "human_rejected") {
    console.log(`\n🚫 用户拒绝: ${step.tool}`);
  } else if (step.type === "action") {
    console.log(`\n🔧 工具: ${step.tool}`);
  } else if (step.type === "observation") {
    console.log(`👁️  结果: ${step.content.slice(0, 100)}`);
  } else if (step.type === "final_answer") {
    console.log(`\n✅ 最终答案: ${step.content}`);
  }
}

// ─── 构建 Agent ────────────────────────────────────────────
const agent = new AgentBuilder("Assistant")
  .withLLM(llm)
  .withPrompt("你是一个助手。对于敏感操作，你需要用户确认。")
  .withTool(sendEmailTool)
  .withTool(deleteDataTool)
  .withTool(normalTool)
  // 传入 askHuman 回调后，requiresConfirmation 才会生效
  .withAskHuman(askHuman)
  .onStep(logStep)
  .withMaxIterations(10)
  .build();

async function main() {
  console.log("═".repeat(60));
  console.log(" Demo 04: Human-in-the-Loop");
  console.log("═".repeat(60));

  // 场景1: 普通查询，不需要确认
  console.log("\n--- 场景1: 普通查询 ---");
  const r1 = await agent.run("帮我查一下 AAPL 的股价");
  console.log(`答案: ${r1.answer.slice(0, 80)}...`);

  // 场景2: 发送邮件，需要确认
  console.log("\n--- 场景2: 发送邮件 ---");
  const r2 = await agent.run(
    "给 test@example.com 发一封邮件，主题是'会议通知'，正文是'明天下午3点开会'"
  );
  console.log(`答案: ${r2.answer}`);

  // 场景3: 删除数据，需要确认
  console.log("\n--- 场景3: 删除用户数据 ---");
  const r3 = await agent.run('删除用户 "user_123" 的数据，确认码 "ABC123"');
  console.log(`答案: ${r3.answer}`);
}

main().catch(console.error);
