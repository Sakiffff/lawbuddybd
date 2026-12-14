<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## LawBuddy architecture
- Chat goes through `POST /api/chat` (src/routes/api/chat.ts), which streams newline-delimited JSON events typed in src/lib/chat-types.ts; the client in src/components/chat reads that stream. Why: answers take long, so status, sources and text must arrive progressively.
- Retrieval lives in src/lib/rag.server.ts: plan English search queries with the chat model, embed them, call the `match_case_chunks` database function, then answer with numbered sources. Why: lawyers write fact patterns in English or Bangla while judgments are mostly English.
- Judgments are data, not code: `cases` (one row per judgment) and `case_chunks` (passages with `halfvec(3072)` embeddings) are publicly readable and written only by the loader. Embed stored passages and queries with the same embedding model and native size.
- New sources are added offline: a scraper under scripts/ writes JSON lines (same shape as scripts/scrape_scob.py output) to /tmp, then `bun scripts/load_cases.ts <file> <source>` embeds and inserts them; it is safe to re-run. Why: scraping and PDF reading cannot run in the app's server runtime.
- Supreme Court PDFs are keyed `scdoc:<file name>` whatever site listed them (scripts/scrape_ain.py), and PDF text typed in legacy Bijoy fonts (SutonnyMJ) is converted to Unicode Bangla before chunking. Why: several sources list the same documents, and unconverted Bijoy text is unsearchable.
- The embedding allowance is rate-limited (about 6 passages a second): bulk loads take hours, and chat retries its query embedding while a load runs.
- When the AI service fails before any answer text is sent (no credits, outage), `/api/chat` falls back to `keywordRetrieve` + `plainListing` in src/lib/rag.server.ts: the `search_case_chunks` database function ranks passages by the question's rarest words and the reply lists judgments with one excerpt each. Why: the owner wants the chat usable even when AI credits run out; never show a credits message to lawyers.
