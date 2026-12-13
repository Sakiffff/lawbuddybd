"""Scrape the ain.bd judgment catalogue into /tmp/ain/<name>.jsonl (same shape as scrape_scob.py).

The catalogue cards carry the parties, division, year, case reference and a link to the
judgment PDF (mostly on supremecourt.gov.bd), so only listing pages and PDFs are fetched.
Run: python3 scripts/scrape_ain.py [--topic criminal-procedure] [--pages 5] [--name criminal]
then: bun scripts/load_cases.ts /tmp/ain/<name>.jsonl ain
"""
import argparse, json, os, re, warnings
from concurrent.futures import ProcessPoolExecutor
from urllib.parse import quote, unquote
import requests
from bs4 import BeautifulSoup
from pypdf import PdfReader
from bijoy2unicode import converter
from scrape_scob import clean, chunk_pages

warnings.filterwarnings("ignore")
OUT = "/tmp/ain"
os.makedirs(OUT + "/pdf", exist_ok=True)
S = requests.Session()
S.headers["User-Agent"] = "Mozilla/5.0 (LawBuddy research library)"
S.verify = False
COURT = {"AD": "Appellate Division", "HCD": "High Court Division"}
SC_DOC = "supremecourt.gov.bd/resources/documents/"
BIJOY = converter.Unicode()


def page_text(page):
    """Page text with Bangla typed in legacy Bijoy fonts (SutonnyMJ etc.) converted to Unicode."""
    out, buf, state = [], [], [False]

    def flush():
        s = "".join(buf)
        buf.clear()
        if s and state[0]:
            try:
                s = BIJOY.convertBijoyToUnicode(s)
            except Exception:
                pass
        out.append(s)

    def visit(text, cm, tm, font, size):
        legacy = bool(font) and bool(re.search(r"MJ(\b|$)|Sutonny", str(font.get("/BaseFont", ""))))
        if text.strip() and legacy != state[0]:
            flush()
            state[0] = legacy
        buf.append(text)

    page.extract_text(visitor_text=visit)
    flush()
    return "".join(out)


def list_url(topic, page):
    return f"https://ain.bd/resources/?arl_tab=judgment{'&arl_topic=' + topic if topic else ''}&arl_page={page}"


def parse_list(topic, page):
    html = S.get(list_url(topic, page), timeout=60).text
    soup = BeautifulSoup(html, "html.parser")
    last = max([int(x) for x in re.findall(r"arl_page=(\d+)", html)] or [1])
    out = []
    for card in soup.select("article.arl-judgment"):
        a = card.select_one("h3 a")
        if a is None:
            continue
        text = lambda sel: (card.select_one(sel).get_text(" ", strip=True) if card.select_one(sel) else None)
        links = [x["href"] for x in card.select("a.arl-source")]
        pdf = next((l for l in links if ".pdf" in l.lower()), None)
        if not pdf:
            continue
        pdf = quote(unquote(pdf.strip()), safe=":/")
        year = text(".arl-year")
        # Supreme Court documents get a source-neutral key so the same PDF is never loaded twice.
        key = "scdoc:" + unquote(pdf.split(SC_DOC)[1]) if SC_DOC in pdf else "ain:" + a["href"].rstrip("/").rsplit("/", 1)[-1]
        out.append({
            "source_key": key, "title": a.get_text(" ", strip=True), "citation": text(".arl-reference"),
            "court": COURT.get(text(".arl-division-badge") or "", text(".arl-division-badge")),
            "judge": None, "year": int(year) if year and year.isdigit() else None,
            "keywords": None, "summary": None, "key_ratio": None,
            "source_url": a["href"], "document_url": pdf,
        })
    return out, last


def fetch_text(rec):
    path = f"{OUT}/pdf/{re.sub(r'[^A-Za-z0-9._-]', '_', rec['source_key'])}"
    try:
        if not os.path.exists(path) or os.path.getsize(path) < 1000:
            r = S.get(rec["document_url"], timeout=180)
            r.raise_for_status()
            open(path, "wb").write(r.content)
        reader = PdfReader(path)
        pages = [(i + 1, clean(page_text(p))) for i, p in enumerate(reader.pages)]
        rec["chunks"], rec["pages"] = chunk_pages(pages), len(pages)
    except Exception as e:
        rec["chunks"], rec["error"] = [], str(e)[:200]
    return rec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--topic", default="")
    ap.add_argument("--pages", type=int, default=0, help="listing pages to read; 0 = all")
    ap.add_argument("--name", default="cases")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()
    recs, page, last = {}, 1, 1
    while page <= last and (not args.pages or page <= args.pages):
        try:
            got, last = parse_list(args.topic, page)
        except Exception as e:
            print("list failed", page, e, flush=True); got = []
        for r in got:
            recs.setdefault(r["source_key"], r)
        print(f"page {page}/{last}: {len(got)}", flush=True)
        page += 1
    print("total cases", len(recs), flush=True)
    kept = unreadable = 0
    out_path = f"{OUT}/{args.name}.jsonl"
    done_path = out_path + ".done"  # every key already handled, so an interrupted run resumes
    done = set(open(done_path).read().split("\n")) if os.path.exists(done_path) else set()
    todo = [r for r in recs.values() if r["source_key"] not in done]
    print("already done", len(recs) - len(todo), flush=True)
    with ProcessPoolExecutor(args.workers) as ex, open(out_path, "a") as f, open(done_path, "a") as d:
        for n, rec in enumerate(ex.map(fetch_text, todo, chunksize=4), 1):
            if not rec.get("error"):  # a failed download is tried again on the next run
                d.write(rec["source_key"] + "\n"); d.flush()
            if rec["chunks"]:  # scanned or unreadable documents have nothing to search
                f.write(json.dumps(rec, ensure_ascii=False) + "\n"); f.flush(); kept += 1
            else:
                unreadable += 1
            print(n, rec["citation"], len(rec["chunks"]), rec.get("error", ""), flush=True)
    print("SCRAPE DONE", {"kept": kept, "unreadable": unreadable}, flush=True)


if __name__ == "__main__":
    main()
