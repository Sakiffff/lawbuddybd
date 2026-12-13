// Loads scraped judgments (JSON lines) into the case library with meaning-search vectors.
// Run from the project root: bun scripts/load_cases.ts /tmp/scob/cases.jsonl
// Safe to re-run: judgments that already have passages are skipped.
import { createClient } from "@supabase/supabase-js";
import { generateEmbeddings, PaymentRequiredError } from "@lovable.dev/ai-gateway";
import { readFileSync } from "node:fs";

type Rec = {
  source_key: string; title: string; citation: string | null; court: string | null;
  judge: string | null; year: number | null; keywords: string | null; summary: string | null;
  key_ratio: string | null; source_url: string | null; document_url: string | null;
  chunks: { page: number | null; content: string }[];
};

const file = process.argv[2];
if (!file) throw new Error("usage: bun scripts/load_cases.ts <cases.jsonl> [source]");
const source = process.argv[3] ?? "scob";
const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, {
  auth: { persistSession: false },
});
const BATCH = Number(process.env["LOAD_BATCH"] ?? 24);
const WORKERS = Number(process.env["LOAD_WORKERS"] ?? 3);

function split(text: string, size = 1800): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > size) {
    let cut = rest.lastIndexOf(". ", size);
    cut = cut > size / 2 ? cut + 1 : size;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

async function embed(inputs: string[]): Promise<number[][]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await generateEmbeddings({ model: "google/gemini-embedding-2", input: inputs });
      return res.data.map((d) => d.embedding as number[]);
    } catch (e) {
      if (e instanceof PaymentRequiredError) {
        // No credits left: retrying cannot help, so stop the whole run (partly loaded judgments are redone next time).
        console.log("STOPPED: out of AI credits");
        process.exit(2);
      }
      if (attempt >= 8) throw e;
      await new Promise((r) => setTimeout(r, Math.min(6000 * (attempt + 1), 40000)));
    }
  }
}

async function loadCase(rec: Rec): Promise<string> {
  const { data: row, error } = await db
    .from("cases")
    .upsert(
      {
        source, source_key: rec.source_key, title: rec.title, citation: rec.citation, court: rec.court,
        judge: rec.judge, year: rec.year, keywords: rec.keywords, summary: rec.summary,
        key_ratio: rec.key_ratio, source_url: rec.source_url, document_url: rec.document_url,
      },
      { onConflict: "source_key" },
    )
    .select("id")
    .single();
  if (error || !row) throw new Error(`case upsert failed: ${error?.message}`);

  const head = [
    rec.keywords && `Key words: ${rec.keywords}`,
    rec.summary && `Summary of the case: ${rec.summary}`,
    rec.key_ratio && `Key ratio: ${rec.key_ratio}`,
  ].filter(Boolean).join("\n\n");
  const chunks = [
    ...split(head).map((content) => ({ kind: "headnote", page: null as number | null, content })),
    ...rec.chunks.map((c) => ({ kind: "text", page: c.page, content: c.content })),
  ];
  // A complete judgment is skipped; a partly loaded one (interrupted run) is redone from scratch.
  const { count } = await db.from("case_chunks").select("id", { count: "exact", head: true }).eq("case_id", row.id);
  if ((count ?? 0) === chunks.length) return "skipped";
  if ((count ?? 0) > 0) await db.from("case_chunks").delete().eq("case_id", row.id);
  const label = `${rec.title}${rec.citation ? ` (${rec.citation})` : ""}`;
  for (let i = 0; i < chunks.length; i += BATCH) {
    const part = chunks.slice(i, i + BATCH);
    let vectors: number[][];
    try {
      vectors = await embed(part.map((c) => `${label}\n${c.content}`));
    } catch (e) {
      await db.from("case_chunks").delete().eq("case_id", row.id);
      throw e;
    }
    const rows = part.map((c, j) => ({
      case_id: row.id, chunk_index: i + j, kind: c.kind, page: c.page, content: c.content,
      embedding: JSON.stringify(vectors[j]),
    }));
    const ins = await db.from("case_chunks").insert(rows);
    if (ins.error) {
      await db.from("case_chunks").delete().eq("case_id", row.id);
      throw new Error(`chunk insert failed: ${ins.error.message}`);
    }
  }
  return `${chunks.length} passages`;
}

const recs = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Rec);
let next = 0, failed = 0;
async function worker() {
  while (next < recs.length) {
    const n = next++;
    const rec = recs[n]!;
    try {
      console.log(n + 1, "/", recs.length, rec.citation, await loadCase(rec));
    } catch (e) {
      failed++;
      console.log(n + 1, "FAILED", rec.source_key, e instanceof Error ? e.message : e);
    }
  }
}
await Promise.all(Array.from({ length: WORKERS }, () => worker()));
console.log("LOAD DONE", { total: recs.length, failed });
