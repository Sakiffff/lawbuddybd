import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { chatEvents } from "@/lib/chat-stream.server";
import type { ChatStreamEvent } from "@/lib/chat-types";

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(12000) }))
    .min(1)
    .max(40),
});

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
              for await (const ev of chatEvents(turns, signal)) send(ev);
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
