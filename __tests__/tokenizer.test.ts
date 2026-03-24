import { describe, it, expect } from "vitest";
import { countTokensSync } from "../src/core/tokenizer";

describe("tokenizer", () => {
  it("falls back to char/4 when encoder not ready", () => {
    const tokens = countTokensSync("hello world");
    expect(tokens).toBeGreaterThan(0);
  });

  it("handles empty string", () => {
    const tokens = countTokensSync("");
    expect(tokens).toBe(0);
  });
});
