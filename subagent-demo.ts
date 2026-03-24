/**
 * Sub-agent demo: An orchestrator that delegates to specialized agents.
 *
 * Orchestrator
 *   ├── ResearchAgent  (web fetching, summarization)
 *   └── AnalystAgent   (math, data analysis)
 *
 * Run: ANTHROPIC_API_KEY=your_key tsx subagent-demo.ts
 */

import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import {
  AgentBuilder,
  createTool,
  createSubAgentTool,
  calculatorTool,
  httpFetchTool,
  type ReActStep,
} from "./src/index";

// ─── Shared LLM ───────────────────────────────────────────────────────────────

const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: {
    baseURL: "https://api.moonshot.cn/v1",
  },
});

function makeLogger(prefix: string) {
  return (step: ReActStep) => {
    const colors: Record<string, string> = {
      thought: "\x1b[36m",    // cyan
      action: "\x1b[33m",     // yellow
      observation: "\x1b[32m", // green
      final_answer: "\x1b[35m", // magenta
      error: "\x1b[31m",      // red
    };
    const reset = "\x1b[0m";
    const color = colors[step.type] ?? "";

    if (step.type === "action") {
      console.log(`${color}[${prefix}] ACTION → ${step.tool}${reset}`);
    } else {
      const preview =
        step.content.length > 120 ? step.content.slice(0, 120) + "…" : step.content;
      console.log(`${color}[${prefix}] ${step.type.toUpperCase()}: ${preview}${reset}`);
    }
  };
}

// ─── Specialist: Research Agent ───────────────────────────────────────────────

const mockNewsTool = createTool({
  name: "get_news",
  description: "Get recent news headlines for a topic.",
  schema: z.object({ topic: z.string() }),
  execute: async ({ topic }) => {
    // Mock news for demo
    return {
      topic,
      articles: [
        `${topic} sees significant growth in Q3 2025`,
        `Experts debate the future of ${topic} in global markets`,
        `New study reveals surprising trends in ${topic}`,
      ],
    };
  },
});

const researchAgent = new AgentBuilder("ResearchAgent")
  .withLLM(llm)
  .withPrompt(
    "You are a research specialist. Gather information, fetch data, and produce clear summaries. Be thorough and factual."
  )
  .withTool(mockNewsTool)
  .withTool(httpFetchTool)
  .withMaxIterations(8)
  .onStep(makeLogger("Research"))
  .build();

// ─── Specialist: Analyst Agent ────────────────────────────────────────────────

const dataAnalysisTool = createTool({
  name: "analyze_data",
  description: "Analyze a dataset and return statistics.",
  schema: z.object({
    data: z.array(z.number()).describe("Array of numeric values"),
    label: z.string().optional().describe("Label for the dataset"),
  }),
  execute: async ({ data, label }) => {
    const sum = data.reduce((a, b) => a + b, 0);
    const mean = sum / data.length;
    const sorted = [...data].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    const variance = data.reduce((acc, v) => acc + (v - mean) ** 2, 0) / data.length;

    return {
      label: label ?? "dataset",
      count: data.length,
      sum,
      mean: +mean.toFixed(4),
      median,
      min,
      max,
      stdDev: +Math.sqrt(variance).toFixed(4),
    };
  },
});

const analystAgent = new AgentBuilder("AnalystAgent")
  .withLLM(llm)
  .withPrompt(
    "You are a data analyst. Perform calculations, statistical analysis, and provide clear numerical insights."
  )
  .withTool(calculatorTool)
  .withTool(dataAnalysisTool)
  .withMaxIterations(8)
  .onStep(makeLogger("Analyst"))
  .build();

// ─── Orchestrator ─────────────────────────────────────────────────────────────

const orchestrator = new AgentBuilder("Orchestrator")
  .withLLM(llm)
  .withPrompt(`You are an orchestrator agent. You have access to specialist sub-agents:
- ResearchAgent: for gathering information, news, and web data
- AnalystAgent: for calculations, statistics, and data analysis

Delegate tasks to the appropriate specialist. Combine their outputs into a final answer.`)
  .withTool(
    createSubAgentTool(
      researchAgent,
      "Delegate research tasks: news gathering, web fetching, summarization"
    )
  )
  .withTool(
    createSubAgentTool(
      analystAgent,
      "Delegate analytical tasks: math, statistics, data analysis"
    )
  )
  .withMaxIterations(6)
  .onStep(makeLogger("Orchestrator"))
  .build();

// ─── Run ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log("\x1b[1m" + "═".repeat(70) + "\x1b[0m");
  console.log("\x1b[1m  Sub-Agent Architecture Demo\x1b[0m");
  console.log("\x1b[1m" + "═".repeat(70) + "\x1b[0m");

  const task =
    "Find recent news about AI, and also analyze this dataset for me: [42, 87, 13, 55, 96, 31, 74, 28, 61, 50]. Give me a combined summary.";

  console.log(`\nUSER: ${task}\n`);

  const result = await orchestrator.run(task);

  console.log("\n" + "\x1b[1m" + "═".repeat(70) + "\x1b[0m");
  console.log("\x1b[1mFINAL ANSWER:\x1b[0m");
  console.log(result.answer);
  console.log(`\nTotal orchestrator iterations: ${result.iterations}`);
  console.log("═".repeat(70));
}

main().catch(console.error);
