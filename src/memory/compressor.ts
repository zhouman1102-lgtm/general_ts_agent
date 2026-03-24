import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { BaseLanguageModel } from "@langchain/core/language_models/base";
import type { ContextCompressor, MemoryMessage, CompressOptions } from "../core/types";

export class SummarizationCompressor implements ContextCompressor {
  async compress(
    messages: MemoryMessage[],
    llm: BaseLanguageModel,
    options: CompressOptions
  ): Promise<MemoryMessage[]> {
    const { keepRecentN } = options;

    if (messages.length <= keepRecentN) {
      return messages;
    }

    const toSummarize = messages.slice(0, messages.length - keepRecentN);
    const toKeep = messages.slice(messages.length - keepRecentN);

    const transcript = toSummarize
      .map((m) => `[${m.role.toUpperCase()}]: ${m.content}`)
      .join("\n\n");

    const summaryResponse = await (llm as any).invoke([
      new SystemMessage(
        "You are a memory compression assistant. Summarize the following conversation transcript concisely, preserving all key facts, decisions, tool results, and context that may be needed later. Output only the summary, no preamble."
      ),
      new HumanMessage(`Transcript to summarize:\n\n${transcript}`),
    ]);

    const summaryContent =
      typeof summaryResponse === "string"
        ? summaryResponse
        : summaryResponse?.content?.toString() ?? "";

    const summaryMessage: MemoryMessage = {
      role: "system",
      content: `[MEMORY SUMMARY — covers ${toSummarize.length} earlier messages]\n${summaryContent}`,
      timestamp: Date.now(),
      metadata: { compressed: true, originalCount: toSummarize.length },
    };

    return [summaryMessage, ...toKeep];
  }
}
