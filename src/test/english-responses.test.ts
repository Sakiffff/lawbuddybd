import { describe, expect, it, vi } from "vitest";
import { answer, plainListing } from "@/lib/rag.server";
import { streamResponse } from "@lovable.dev/ai-gateway";

vi.mock("@lovable.dev/ai-gateway", () => ({ streamResponse: vi.fn(), generateEmbeddings: vi.fn(), RateLimitError: class extends Error {} }));

describe("English-only assistant", () => {
  it("gives English fallback guidance for a Bangla question", () => {
    const text = plainListing("মামলা দেখান", { sources: [], context: "", excerpts: [] });
    expect(text).toContain("Try again in English");
    expect(text).not.toMatch(/[\u0980-\u09FF]/);
  });
  it("instructs the existing model to answer in English regardless of input language", async () => {
    vi.mocked(streamResponse).mockResolvedValue({
      async *[Symbol.asyncIterator]() {},
      toResponse: () => new Response(),
    });
    for await (const _piece of answer([{ role: "user", content: "মামলা দেখান" }], "", new AbortController().signal)) {}
    expect(streamResponse).toHaveBeenCalledWith(expect.objectContaining({
      model: "openai/gpt-6-astra",
      instructions: expect.stringContaining("always reply in English, regardless of the language"),
    }), expect.anything());
  });
});