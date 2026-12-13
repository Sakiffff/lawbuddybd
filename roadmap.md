# Roadmap
- [x] LawBuddy chat screen with English and Bangla questions
- [x] Case library from the Supreme Court Online Bulletin (SCOB) with meaning-based search
- [ ] Load all ain.bd judgments (owner chose everything): 7,051 read into /tmp/ain/all.jsonl, 637 loaded; paused on Dec 13 because the workspace ran out of AI credits. Resume with `bun scripts/load_cases.ts /tmp/ain/all.jsonl ain` (re-run scripts/scrape_ain.py --name all first if /tmp was wiped)
- [ ] Add the Supreme Court judgments archive (supremecourt.gov.bd/web/judgments) — very large, needs staged loading
- [ ] Add decision.bdcourts.gov.bd (lower-court decisions) — site is an interactive search app, needs a dedicated reader
