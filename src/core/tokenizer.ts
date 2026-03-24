let encoder: any = null;
let initPromise: Promise<void> | null = null;

async function ensureEncoder(): Promise<void> {
  if (encoder) return;
  if (!initPromise) {
    initPromise = (async () => {
      const { encoding_for_model } = await import("tiktoken");
      encoder = await encoding_for_model("gpt-4o");
    })();
  }
  await initPromise;
}

export async function countTokens(text: string): Promise<number> {
  await ensureEncoder();
  return encoder.encode(text).length;
}

export async function countTokensBatch(messages: Array<{ content: string }>): Promise<number> {
  await ensureEncoder();
  let total = 0;
  for (const msg of messages) {
    total += encoder.encode(msg.content).length;
  }
  return total;
}

export function countTokensSync(text: string): number {
  if (!encoder) return Math.ceil(text.length / 4);
  return encoder.encode(text).length;
}
