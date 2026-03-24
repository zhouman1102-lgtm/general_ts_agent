import type { MemoryMessage, MemoryStore } from "../core/types";
import { countTokensSync } from "../core/tokenizer";

export class InMemoryStore implements MemoryStore {
  private messages: MemoryMessage[] = [];

  async add(message: MemoryMessage): Promise<void> {
    this.messages.push(message);
  }

  async getHistory(): Promise<MemoryMessage[]> {
    return [...this.messages];
  }

  async getRecent(n: number): Promise<MemoryMessage[]> {
    return this.messages.slice(-n);
  }

  async clear(): Promise<void> {
    this.messages = [];
  }

  async estimatedTokens(): Promise<number> {
    let total = 0;
    for (const m of this.messages) {
      total += countTokensSync(m.content);
    }
    return total;
  }
}

export class SlidingWindowStore implements MemoryStore {
  private messages: MemoryMessage[] = [];
  constructor(private readonly windowSize: number = 50) {}

  async add(message: MemoryMessage): Promise<void> {
    this.messages.push(message);
    if (this.messages.length > this.windowSize) {
      this.messages = this.messages.slice(-this.windowSize);
    }
  }

  async getHistory(): Promise<MemoryMessage[]> {
    return [...this.messages];
  }

  async getRecent(n: number): Promise<MemoryMessage[]> {
    return this.messages.slice(-n);
  }

  async clear(): Promise<void> {
    this.messages = [];
  }

  async estimatedTokens(): Promise<number> {
    let total = 0;
    for (const m of this.messages) {
      total += countTokensSync(m.content);
    }
    return total;
  }
}

export interface FileStoreOptions {
  filePath: string;
  maxMessages?: number;
  persistOnAdd?: boolean;
}

export class FileStore implements MemoryStore {
  private messages: MemoryMessage[] = [];
  private readonly filePath: string;
  private readonly maxMessages: number;
  private readonly persistOnAdd: boolean;
  private dirty = false;

  constructor(options: FileStoreOptions) {
    this.filePath = options.filePath;
    this.maxMessages = options.maxMessages ?? Infinity;
    this.persistOnAdd = options.persistOnAdd ?? true;
  }

  async load(): Promise<void> {
    try {
      const { readFileSync } = await import("fs");
      const content = readFileSync(this.filePath, "utf-8");
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) {
        this.messages = parsed;
      }
    } catch {
      this.messages = [];
    }
  }

  async save(): Promise<void> {
    const { writeFileSync, mkdirSync } = await import("fs");
    const dir = this.filePath.replace(/[/\\][^/\\]+$/, "");
    if (dir) mkdirSync(dir, { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.messages, null, 2), "utf-8");
    this.dirty = false;
  }

  async add(message: MemoryMessage): Promise<void> {
    this.messages.push(message);
    if (this.messages.length > this.maxMessages) {
      this.messages = this.messages.slice(-this.maxMessages);
    }
    this.dirty = true;
    if (this.persistOnAdd) await this.save();
  }

  async getHistory(): Promise<MemoryMessage[]> {
    return [...this.messages];
  }

  async getRecent(n: number): Promise<MemoryMessage[]> {
    return this.messages.slice(-n);
  }

  async clear(): Promise<void> {
    this.messages = [];
    this.dirty = true;
    if (this.persistOnAdd) await this.save();
  }

  async estimatedTokens(): Promise<number> {
    const totalChars = this.messages.reduce((sum, m) => sum + m.content.length, 0);
    return Math.ceil(totalChars / 4);
  }

  async flush(): Promise<void> {
    if (this.dirty) await this.save();
  }
}
