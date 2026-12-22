import { describe, expect, it, vi } from "vitest";
import { keywordRetrieve } from "@/lib/rag.server";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => mocks }));

describe("Judgment search recovery", () => {
  it("searches judgment metadata if passage ranking fails", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "statement timeout" } });
    const limit = vi.fn().mockResolvedValue({ error: null, data: [{ id: "case-1", title: "Narcotics appeal", citation: null, court: null, year: null, judge: null, key_ratio: "Acquittal", document_url: "https://example.com/judgment", source_url: null }] });
    const or = vi.fn().mockReturnValue({ order: () => ({ limit }) });
    mocks.from.mockReturnValue({ select: () => ({ or }) });
    const result = await keywordRetrieve("My client faces narcotics charges");
    expect(mocks.from).toHaveBeenCalledWith("cases");
    expect(or.mock.calls[0]?.[0]).toContain("keywords.ilike.%narcotics%");
    expect(limit).toHaveBeenCalledWith(8);
    expect(result.sources[0]?.title).toBe("Narcotics appeal");
    expect(result.excerpts).toEqual(["Acquittal"]);
  });
});