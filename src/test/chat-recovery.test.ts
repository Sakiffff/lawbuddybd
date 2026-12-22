import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatEvents } from "@/lib/chat-stream.server";
import { answer, keywordRetrieve, plainListing, planSearch, retrieve } from "@/lib/rag.server";
import type { Retrieved } from "@/lib/rag.server";

vi.mock("@/lib/rag.server", () => ({ answer: vi.fn(), keywordRetrieve: vi.fn(), plainListing: vi.fn(), planSearch: vi.fn(), retrieve: vi.fn() }));
const found: Retrieved = { sources: [{ n: 1, title: "A judgment", citation: null, court: null, year: null, judge: null, url: null }], context: "passages", excerpts: ["Original passage"] };
const collect = async (question = "Show similar cases") => {
  const events = [];
  for await (const event of chatEvents([{ role: "user", content: question }], new AbortController().signal)) events.push(event);
  return events;
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(planSearch).mockResolvedValue(["query"]);
  vi.mocked(retrieve).mockResolvedValue(found);
  vi.mocked(keywordRetrieve).mockResolvedValue(found);
  vi.mocked(plainListing).mockReturnValue("[1] Original passage");
});
describe("Chat recovery", () => {
  it("lists judgments when AI planning fails instead of showing its payment error", async () => {
    vi.mocked(planSearch).mockRejectedValue(new Error("payment_required"));
    const events = await collect();
    expect(keywordRetrieve).toHaveBeenCalled();
    expect(events).toContainEqual({ t: "delta", v: "[1] Original passage" });
    expect(events.at(-1)).toEqual({ t: "done" });
  });
  it("uses already retrieved passages when answer generation fails", async () => {
    vi.mocked(answer).mockImplementation(async function* () { throw new Error("payment_required"); });
    const events = await collect();
    expect(keywordRetrieve).not.toHaveBeenCalled();
    expect(plainListing).toHaveBeenCalledWith("Show similar cases", found);
    expect(events.at(-1)).toEqual({ t: "done" });
  });
  it("preserves partial output and sources on a stream failure", async () => {
    vi.mocked(answer).mockImplementation(async function* () { yield "Partial answer [1]"; throw new Error("payment_required"); });
    const events = await collect();
    expect(events).toContainEqual({ t: "delta", v: "Partial answer [1]" });
    expect(events.some((e) => e.t === "error")).toBe(false);
    expect(events.at(-1)).toEqual({ t: "done" });
  });
  it("falls back when the AI stream ends without any text", async () => {
    vi.mocked(answer).mockImplementation(async function* () {});
    expect(await collect()).toContainEqual({ t: "delta", v: "[1] Original passage" });
  });
  it("reports a library failure rather than blaming AI if recovery also fails", async () => {
    vi.mocked(planSearch).mockRejectedValue(new Error("payment_required"));
    vi.mocked(keywordRetrieve).mockRejectedValue(new Error("search failed"));
    expect((await collect()).at(-1)).toEqual({ t: "error", v: "The judgment library search could not finish. Keep your question and send it again." });
  });
  it("keeps recovery messages in English even when the question is in Bangla", async () => {
    vi.mocked(planSearch).mockRejectedValue(new Error("payment_required"));
    vi.mocked(keywordRetrieve).mockRejectedValue(new Error("search failed"));
    expect((await collect("মামলা দেখান")).at(-1)).toEqual({ t: "error", v: "The judgment library search could not finish. Keep your question and send it again." });
  });
});