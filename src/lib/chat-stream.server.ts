import { GatewayError } from "@lovable.dev/ai-gateway";
import { answer, keywordRetrieve, plainListing, planSearch, retrieve, type Retrieved, type Turn } from "./rag.server";
import type { ChatStreamEvent } from "./chat-types";

/** Recovery never replays inference and never discards passages already retrieved. */
export async function* chatEvents(turns: Turn[], signal: AbortSignal): AsyncGenerator<ChatStreamEvent> {
  let found: Retrieved | undefined;
  let wrote = false;
  const question = turns.at(-1)!.content;
  try {
    yield { t: "status", v: "searching" };
    const queries = await planSearch(turns, signal);
    found = await retrieve(queries);
    yield { t: "sources", v: found.sources };
    yield { t: "status", v: "reading" };
    for await (const piece of answer(turns, found.context, signal)) {
      if (!piece) continue;
      wrote = true;
      yield { t: "delta", v: piece };
    }
    if (!wrote) throw new Error("AI returned no answer text");
  } catch (e) {
    if (signal.aborted) return;
    console.error("chat failed", e instanceof GatewayError ? { code: e.code, ids: e.ids } : e);
    if (wrote) {
      yield { t: "delta", v: /[\u0980-\u09FF]/.test(question)
        ? "\n\nউত্তরটি অসম্পূর্ণ। নিচের মূল রায়গুলো খুলে তথ্য যাচাই করুন।"
        : "\n\nThis answer was interrupted and is incomplete. Check the original judgments below before relying on it." };
    } else {
      try {
        if (!found?.sources.length) found = await keywordRetrieve(question);
        yield { t: "sources", v: found.sources };
        yield { t: "delta", v: plainListing(question, found) };
      } catch (searchError) {
        console.error("judgment fallback failed", searchError);
        yield { t: "error", v: /[\u0980-\u09FF]/.test(question)
          ? "এই মুহূর্তে রায়ের লাইব্রেরিতে অনুসন্ধান সম্পূর্ণ করা যায়নি। আপনার প্রশ্নটি রেখে আবার পাঠান।"
          : "The judgment library search could not finish. Keep your question and send it again." };
        return;
      }
    }
  }
  if (!signal.aborted) yield { t: "done" };
}