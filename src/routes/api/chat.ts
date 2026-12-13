import { createFileRoute } from "@tanstack/react-router";
import { GatewayError, PaymentRequiredError, RateLimitError } from "@lovable.dev/ai-gateway";
import { z } from "zod";
import { answer, planSearch, retrieve } from "@/lib/rag.server";
import type { ChatStreamEvent } from "@/lib/chat-types";

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(12000) }))
    .min(1)
    .max(40),
});

function explain(e: unknown): string {
  if (e instanceof PaymentRequiredError) return "LawBuddy has run out of AI credits. Please top up and try again.";
  if (e instanceof RateLimitError) return "LawBuddy is busy right now. Please try again in a moment.";
  if (e instanceof GatewayError) return "The AI service could not complete this answer. Please try again.";
  return "Something went wrong while preparing the answer. Please try again.";
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const parsed = Body.safeParse(await request.json().catch(() => null));
        if (!parsed.success || parsed.data.messages.at(-1)?.role !== "user") {
          return Response.json({ error: "Invalid request" }, { status: 400 });
        }
        const turns = parsed.data.messages;
        const signal = request.signal; // fires only when the lawyer presses Stop or leaves
        const enc = new TextEncoder();

        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            const send = (ev: ChatStreamEvent) => controller.enqueue(enc.encode(JSON.stringify(ev) + "\n"));
            try {
              send({ t: "status", v: "searching" });
              const queries = await planSearch(turns, signal);
              const found = await retrieve(queries);
              send({ t: "sources", v: found.sources });
              send({ t: "status", v: "reading" });
              for await (const piece of answer(turns, found.context, signal)) send({ t: "delta", v: piece });
              send({ t: "done" });
            } catch (e) {
              if (!signal.aborted) {
                console.error("chat failed", e instanceof GatewayError ? { code: e.code, ids: e.ids } : e);
                send({ t: "error", v: explain(e) });
              }
            } finally {
              try {
                controller.close();
              } catch {
                // already closed by a disconnect
              }
            }
          },
        });
        return new Response(body, {
          headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
        });
      },
    },
  },
});
