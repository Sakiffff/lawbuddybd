import { createClient } from "@supabase/supabase-js";
import { generateEmbeddings, RateLimitError, streamResponse } from "@lovable.dev/ai-gateway";
import type { Database } from "@/integrations/supabase/types";
import type { CaseSource } from "./chat-types";

export type Turn = { role: "user" | "assistant"; content: string };

const CHAT_MODEL = "openai/gpt-6-astra";
const EMBED_MODEL = "google/gemini-embedding-2";
const PER_QUERY = 10;
const MAX_PASSAGES = 16;
const MAX_CASES = 8;

function publicDb() {
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"]!;
  return createClient<Database>(process.env["SUPABASE_URL"]!, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

const PLAN_INSTRUCTIONS = `You prepare searches of a library of Bangladesh Supreme Court judgments (written mostly in English) for a lawyer's research assistant.
Read the conversation and decide whether the lawyer's latest message needs the case library.
- needs_search is false only for greetings, thanks, or questions about the assistant itself.
- Otherwise write 2 to 4 search queries IN ENGLISH, even when the lawyer wrote in Bangla. Each query is one or two sentences describing what a relevant judgment would discuss: the fact pattern, the offence or cause of action with likely statutes and sections (Penal Code 1860, CrPC 1898, Evidence Act, Nari-o-Shishu Nirjatan Daman Ain 2000, Narcotics Control Act, Negotiable Instruments Act s.138, Constitution art. 102, etc.), and the relief or defence sought (acquittal, benefit of doubt, commutation of death sentence, reduction of sentence, bail, quashing under s.561A, mitigating circumstances).
- Cover different angles: one query on the facts, one on the legal issue, one on defence or mitigation arguments when the lawyer is defending someone.`;

/** Turns the conversation into English search queries; reads the stream to its end. */
export async function planSearch(turns: Turn[], signal: AbortSignal): Promise<string[]> {
  const stream = await streamResponse(
    {
      model: CHAT_MODEL,
      instructions: PLAN_INSTRUCTIONS,
      input: turns.slice(-6).map((t) => ({ role: t.role, content: t.content.slice(0, 4000) })),
      reasoning: { effort: "low" },
      text: {
        format: {
          type: "json_schema",
          name: "search_plan",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["needs_search", "queries"],
            properties: {
              needs_search: { type: "boolean" },
              queries: { type: "array", items: { type: "string" } },
            },
          },
        },
      },
    },
    { signal },
  );
  let json = "";
  for await (const ev of stream) {
    if (ev.type === "response.output_text.delta") json += ev.delta;
  }
  try {
    const plan = JSON.parse(json) as { needs_search: boolean; queries: string[] };
    if (!plan.needs_search) return [];
    return plan.queries.filter((q) => q.trim().length > 0).slice(0, 4);
  } catch {
    const last = turns[turns.length - 1];
    return last ? [last.content.slice(0, 2000)] : [];
  }
}

/** Embeds the queries, waiting briefly when the library loader is using up the embedding allowance. */
async function embedQueries(queries: string[]) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await generateEmbeddings({ model: EMBED_MODEL, input: queries });
    } catch (e) {
      if (!(e instanceof RateLimitError) || attempt >= 8) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

export type Retrieved = { sources: CaseSource[]; context: string; excerpts: string[] };
type Hit = { chunk_id: number; case_id: string; kind: string; page: number | null; content: string; similarity: number };

/** Finds the passages closest in meaning to the queries and groups them by judgment. */
export async function retrieve(queries: string[]): Promise<Retrieved> {
  if (queries.length === 0) return { sources: [], context: "", excerpts: [] };
  const emb = await embedQueries(queries);
  const db = publicDb();
  const results = await Promise.all(
    emb.data.map((d) =>
      db.rpc("match_case_chunks", { query_embedding: JSON.stringify(d.embedding), match_count: PER_QUERY }),
    ),
  );
  const best = new Map<number, Hit>();
  for (const r of results) {
    if (r.error) throw new Error(`Case search failed: ${r.error.message}`);
    for (const h of (r.data ?? []) as Hit[]) {
      const prev = best.get(h.chunk_id);
      if (!prev || h.similarity > prev.similarity) best.set(h.chunk_id, h);
    }
  }
  return group(db, [...best.values()]);
}

/** Groups the best passages by judgment and numbers the judgments as sources. */
async function group(db: ReturnType<typeof publicDb>, found: Hit[]): Promise<Retrieved> {
  const hits = found.sort((a, b) => b.similarity - a.similarity).slice(0, MAX_PASSAGES);
  const caseIds: string[] = [];
  for (const h of hits) if (!caseIds.includes(h.case_id) && caseIds.length < MAX_CASES) caseIds.push(h.case_id);
  if (caseIds.length === 0) return { sources: [], context: "", excerpts: [] };

  const { data: cases, error } = await db
    .from("cases")
    .select("id,title,citation,court,year,judge,keywords,key_ratio,document_url,source_url")
    .in("id", caseIds);
  if (error) throw new Error(`Case lookup failed: ${error.message}`);

  const sources: CaseSource[] = [];
  const blocks: string[] = [];
  const excerpts: string[] = [];
  caseIds.forEach((id) => {
    const c = cases?.find((x) => x.id === id);
    if (!c) return;
    const n = sources.length + 1;
    sources.push({
      n, title: c.title, citation: c.citation, court: c.court, year: c.year, judge: c.judge,
      url: c.document_url ?? c.source_url,
    });
    const top = hits.find((h) => h.case_id === id);
    excerpts.push(top ? `${top.page ? `p. ${top.page}: ` : ""}${top.content.replace(/\s+/g, " ").slice(0, 420)}…` : "");
    const passages = hits
      .filter((h) => h.case_id === id)
      .map((h) => `${h.kind === "headnote" ? "(headnote)" : `(page ${h.page ?? "?"})`} ${h.content}`)
      .join("\n---\n");
    blocks.push(
      [
        `[${n}] ${c.title}${c.citation ? `, ${c.citation}` : ""} — ${c.court ?? "Supreme Court of Bangladesh"}${c.year ? `, ${c.year}` : ""}${c.judge ? ` (${c.judge})` : ""}`,
        c.keywords ? `Key words: ${c.keywords}` : "",
        c.key_ratio ? `Key ratio: ${c.key_ratio.slice(0, 1200)}` : "",
        `Passages:\n${passages}`,
      ].filter(Boolean).join("\n"),
    );
  });
  return { sources, context: blocks.join("\n\n==========\n\n"), excerpts };
}

/** Key-word search of the library: needs no AI service, so it still works when that is unavailable. */
export async function keywordRetrieve(question: string): Promise<Retrieved> {
  const db = publicDb();
  const { data, error } = await db.rpc("search_case_chunks", { query: question.slice(0, 2000), match_count: 30 });
  if (error) {
    console.error("Passage search failed; searching judgment metadata", { code: error.code, message: error.message });
    // The smaller judgments table provides an independent recovery if passage ranking fails.
    const terms = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
      .filter((term) => term.length >= 4 && !/^(client|show|similar|cases|case|judgment|judgments|please|with|that|this|have|from|what|where|which|been|were|their|against|court|আদালত|মামলা|আমার|মক্কেলের)$/.test(term))
      .slice(0, 8);
    if (!terms.length) throw new Error(`Key-word search failed: ${error.message}`);
    const { data: cases, error: lookupError } = await db.from("cases")
      .select("id,title,citation,court,year,judge,key_ratio,document_url,source_url")
      .or(terms.flatMap((term) => ["title", "keywords", "key_ratio"].map((field) => `${field}.ilike.%${term}%`)).join(","))
      .order("id").limit(MAX_CASES);
    if (lookupError) throw new Error(`Judgment search failed: ${lookupError.message}`);
    return {
      sources: (cases ?? []).map((c, i) => ({ n: i + 1, title: c.title, citation: c.citation, court: c.court,
        year: c.year, judge: c.judge, url: c.document_url ?? c.source_url })),
      excerpts: (cases ?? []).map((c) => c.key_ratio?.slice(0, 420) ?? ""),
      context: "",
    };
  }
  return group(db, (data ?? []) as Hit[]);
}

/** The reply shown when the AI service cannot write an answer: the closest judgments with one passage each. */
export function plainListing(question: string, found: Retrieved): string {
  const bn = /[\u0980-\u09FF]/.test(question);
  if (found.sources.length === 0) {
    return bn
      ? "এই মুহূর্তে এআই বিশ্লেষণ পাওয়া যাচ্ছে না, এবং শব্দ মিলিয়ে লাইব্রেরিতে কাছাকাছি কোনো রায় পাওয়া যায়নি। অনুগ্রহ করে ঘটনাটি ইংরেজিতে মূল শব্দসহ (অপরাধ, ধারা, আইন) লিখে আবার চেষ্টা করুন।"
      : "The AI analysis is unavailable at the moment, and a key-word search of the library found nothing close. Try again with the main terms spelled out (offence, section, statute).";
  }
  const intro = bn
    ? "এই মুহূর্তে এআই বিশ্লেষণ পাওয়া যাচ্ছে না, তাই আপনার প্রশ্নের শব্দের সাথে সবচেয়ে বেশি মেলে এমন রায়গুলো নিচে দেওয়া হলো। প্রতিটি রায় খুলে প্রাসঙ্গিকতা যাচাই করুন।"
    : "The AI analysis is unavailable at the moment, so here are the judgments in the library that match your wording most closely. Open each one to check how far it fits your client's facts.";
  const items = found.sources.map((s, i) => {
    const meta = [s.citation, s.court, s.year].filter(Boolean).join(" · ");
    const excerpt = found.excerpts[i];
    return `**[${s.n}] ${s.title}**${meta ? `\n${meta}` : ""}${excerpt ? `\n\n> ${excerpt}` : ""}`;
  });
  return `${intro}\n\n${items.join("\n\n")}`;
}

const ANSWER_INSTRUCTIONS = `You are LawBuddy, a legal research assistant for practising lawyers in Bangladesh. You work only with the law of Bangladesh.

Language: reply in the language of the lawyer's latest message — Bangla if they wrote in Bangla (Bengali script), English if they wrote in English. Keep case names, citations and statute names in their original form.

Grounding:
- Each turn you receive "Judgments from the LawBuddy library": passages from reported Bangladesh Supreme Court judgments, numbered [1], [2]…
- Cite a judgment only if it appears in that list, using its bracket number right after the statement it supports, e.g. [2]. Give the case name and citation the first time you rely on it.
- Never invent a case, citation, quotation, section number or holding. If the supplied judgments do not cover the point, say plainly that the library holds nothing close on it.
- You may add well-established general principles of Bangladesh law (statutes, sections, settled doctrine) from your own knowledge, but put them under a clearly labelled heading such as "General principles (verify before relying)" and attach no bracket number to them.
- Judgments that are only loosely related: say how they differ rather than stretching them.

When the lawyer describes a client's situation and wants similar cases or arguments:
1. Start with a two or three line read of the legal issues (likely offences/sections, forum, stage).
2. "Similar cases": for each relevant judgment, the facts in brief, what the court held, and why it helps or hurts this client.
3. "Arguments that worked": the specific arguments counsel made or the court accepted — for acquittal, benefit of doubt, lesser offence, commutation, reduction of sentence, bail or quashing — tied to the cited judgments.
4. "How to use this for your client": practical lines of argument and the facts the lawyer should establish, plus risks and what the prosecution will likely say.
Answer other questions directly and briefly. Use short headings and bullet points; no filler, no disclaimers beyond one closing line reminding the lawyer to read the full judgment before citing it.`;

/** Streams the grounded answer; yields text pieces as they arrive. */
export async function* answer(turns: Turn[], context: string, signal: AbortSignal): AsyncGenerator<string> {
  const history = turns.slice(-12).map((t) => ({ role: t.role, content: t.content.slice(0, 8000) }));
  const library = context
    ? `Judgments from the LawBuddy library for the lawyer's latest message:\n\n${context}`
    : "Judgments from the LawBuddy library: none retrieved for this message.";
  const stream = await streamResponse(
    {
      model: CHAT_MODEL,
      instructions: ANSWER_INSTRUCTIONS,
      input: [...history, { role: "developer", content: library }],
    },
    { signal },
  );
  for await (const ev of stream) {
    if (ev.type === "response.output_text.delta") yield ev.delta;
  }
}
