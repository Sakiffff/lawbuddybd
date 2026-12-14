# Roadmap
- [x] LawBuddy chat screen with English and Bangla questions
- [x] Case library from the Supreme Court Online Bulletin (SCOB) with meaning-based search
- [ ] Load all ain.bd judgments (owner chose everything): 643 loaded of about 7,050 readable. /tmp was wiped, so re-read with /tmp/ain_scrape.sh-style run of `python3 scripts/scrape_ain.py --name all` (free, ~1.5 h), then `bun scripts/load_cases.ts /tmp/ain/all.jsonl ain`. Embedding costs about 0.43 credits per 1,000 passages, so the rest (~190k passages) needs roughly 80 credits; on Dec 14 the balance was 4.5, waiting on the owner's choice before spending it.
- [ ] Add the Supreme Court judgments archive (supremecourt.gov.bd/web/judgments) — very large, needs staged loading
- [ ] Add decision.bdcourts.gov.bd (lower-court decisions) — site is an interactive search app, needs a dedicated reader
