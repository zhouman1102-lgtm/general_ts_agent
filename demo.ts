/**
 * Basic demo: A research assistant with calculator + memory search + time tools.
 * Run: ANTHROPIC_API_KEY=your_key tsx demo.ts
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

// ─── Step Logger ──────────────────────────────────────────────────────────────

function logStep(step: ReActStep) {
  const icons: Record<string, string> = {
    thought: "💭",
    action: "🔧",
    observation: "👁️",
    final_answer: "✅",
    error: "❌",
  };
  const icon = icons[step.type] ?? "•";
  const label = step.type.toUpperCase().padEnd(12);

  if (step.type === "action") {
    console.log(`\n${icon} ${label} tool=${step.tool}`);
    console.log(`   input:`, JSON.stringify(step.input, null, 2));
  } else {
    console.log(`\n${icon} ${label} ${step.content}`);
  }
}

// ─── Custom Tool ──────────────────────────────────────────────────────────────

const weatherTool = createTool({
  name: "get_weather",
  description: "Get the current weather for a city (mock data for demo).",
  schema: z.object({
    city: z.string().describe("City name"),
  }),
  execute: async ({ city }) => {
    // Mock data
    const mock: Record<string, object> = {
      london: { temp: "15°C", condition: "Cloudy", humidity: "78%" },
      tokyo: { temp: "22°C", condition: "Sunny", humidity: "60%" },
      "new york": { temp: "18°C", condition: "Partly cloudy", humidity: "65%" },
    };
    return mock[city.toLowerCase()] ?? { error: `No data for ${city}` };
  },
});

// ─── Build Agent ──────────────────────────────────────────────────────────────

const llm = new ChatOpenAI({
  model: "moonshot-v1-8k",
  apiKey: process.env.KIMI_API_KEY,
  temperature: 1.0,
  maxTokens: 2048,
  configuration: {
    baseURL: "https://api.moonshot.cn/v1",
  },
});

const agent = new AgentBuilder("ResearchAssistant")
  .withLLM(llm)
  .withPrompt(
    "You are a helpful research assistant. Use tools to answer questions accurately. Always show your reasoning."
  )
  .withTool(calculatorTool)
  .withTool(memorySearchTool)
  .withTool(currentTimeTool)
  .withTool(weatherTool)
  .withAutoCompression({ maxTokens: 6000, keepRecentN: 8 })
  .withMaxIterations(10)
  .onStep(logStep)
  .build();

// ─── Run ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log("═".repeat(60));
  console.log("  LLM Agent Demo");
  console.log("═".repeat(60));

  const questions = [
    "What's the weather in Tokyo and London? Which is warmer?",
    "If I have $1,250 and spend 37.5% of it, how much do I have left?",
  ];

  for (const question of questions) {
    console.log(`\n${"─".repeat(60)}`);
    console.log(`USER: ${question}`);
    console.log("─".repeat(60));

    const result = await agent.run(question);

    console.log(`\n${"═".repeat(60)}`);
    console.log(`FINAL ANSWER: ${result.answer}`);
    console.log(`Iterations: ${result.iterations} | Steps: ${result.steps.length}`);
    console.log("═".repeat(60));
  }
}

main().catch(console.error);
