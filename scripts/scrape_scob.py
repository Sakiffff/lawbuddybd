"""Scrape the Supreme Court Online Bulletin (SCOB) into /tmp/scob/cases.jsonl.

One JSON line per reported judgment: listing details (parties, citation, key words,
summary, key ratio) plus the judgment text split into passages with page numbers.
Run: python3 scripts/scrape_scob.py   then   bun scripts/load_cases.ts /tmp/scob/cases.jsonl
"""
import json, os, re, sys, io, warnings
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin, quote, unquote
import requests
from bs4 import BeautifulSoup
from pypdf import PdfReader

warnings.filterwarnings("ignore")
OUT = "/tmp/scob"
os.makedirs(OUT + "/pdf", exist_ok=True)
BASE = "https://www.supremecourt.gov.bd/web/"
S = requests.Session()
S.headers["User-Agent"] = "Mozilla/5.0 (LawBuddy research library)"
S.verify = False
DIV = {1: ("AD", "Appellate Division"), 2: ("HD", "High Court Division")}
CHUNK, OVERLAP = 1800, 200


def clean(t):
    t = t.replace("\u00a0", " ").replace("\ufffd", "'").replace("\x00", "")
    t = re.sub(r"[ \t]+", " ", t)
    t = re.sub(r" ?\n ?", "\n", t)
    return re.sub(r"\n{3,}", "\n\n", t).strip()


def list_url(div, issue):
    if issue >= 15:
        return f"{BASE}index.php?page=bulletin/bulletin_list_{DIV[div][0]}_{issue}.php&menu=00&div_id={div}&issue={issue}"
    return f"{BASE}index.php?page=bulletin/bulletin_list.php&menu=00&div_id={div}&issue={issue}"


def parse_list(div, issue):
    r = S.get(list_url(div, issue), timeout=60)
    html = r.content.decode("cp1252", errors="replace")
    soup = BeautifulSoup(html, "html.parser")
    out, seen = [], set()
    for a in soup.find_all("a", href=re.compile(r"resources/bulletin/.*\.pdf", re.I)):
        tr = a.find_parent("tr")
        if tr is None:
            continue
        tds = [clean(td.get_text("\n", strip=True)) for td in tr.find_all("td", recursive=False)]
        pdf = urljoin(BASE, a["href"].strip())
        pdf = quote(unquote(pdf), safe=":/")
        if pdf in seen or len(tds) < 4:
            continue
        seen.add(pdf)
        rec = {"issue": issue, "div": div, "document_url": pdf, "source_url": list_url(div, issue)}
        if len(tds) >= 6:  # old layout: serial, issue, year, parties+citation, key words, key ratio
            rec["year"] = int(tds[2]) if tds[2].isdigit() else None
            head = tds[3]
            m = re.search(r"\d+\s*SCOB\s*\[\d{4}\]\s*(AD|HCD)\s*\d*", head)
            rec["citation"] = re.sub(r"\s+", " ", m.group(0)) if m else None
            rec["title"] = re.sub(r"\s+", " ", head[: m.start()] if m else head).strip(" ,")
            rec["judge"] = None
            rec["keywords"], rec["summary"], rec["key_ratio"] = tds[4], None, tds[5]
        else:  # new layout: serial, parties+judge+citation+key words, summary, key ratio
            head = tds[1]
            parts = re.split(r"Key\s*Words?\s*:?", head, maxsplit=1, flags=re.I)
            top = parts[0]
            rec["keywords"] = re.sub(r"\s*\n\s*", " ", parts[1]).strip() if len(parts) > 1 else None
            m = re.search(r"\d+\s*SCOB\s*\[(\d{4})\]\s*(AD|HCD)", top)
            rec["citation"] = re.sub(r"\s+", " ", m.group(0)) if m else None
            rec["year"] = int(m.group(1)) if m else None
            j = re.search(r"\(([^()]*?,\s*(?:CJ|J|JJ)\.?)\s*\)", top)
            rec["judge"] = re.sub(r"\s+", " ", j.group(1)) if j else None
            title = top[: j.start()] if j else (top[: m.start()] if m else top)
            rec["title"] = re.sub(r"\s+", " ", title).strip(" ,")
            rec["summary"] = re.sub(r"\s*\n\s*", " ", tds[2]) or None
            rec["key_ratio"] = re.sub(r"\s*\n\s*", " ", tds[3]) or None
        if not rec["citation"]:
            rec["citation"] = f"{issue} SCOB {DIV[div][0] if div == 1 else 'HCD'}"
        rec["court"] = DIV[div][1]
        rec["source_key"] = "scob:" + unquote(pdf.split("/resources/bulletin/")[1])
        out.append(rec)
    return out


def chunk_pages(pages):
    chunks, buf, start = [], "", None
    for no, text in pages:
        for para in re.split(r"\n\n+", text):
            para = para.strip()
            if not para:
                continue
            while len(para) > CHUNK:  # very long paragraph: hard split on sentence end
                cut = para.rfind(". ", 0, CHUNK)
                cut = cut + 1 if cut > CHUNK // 2 else CHUNK
                piece, para = para[:cut], para[cut:].strip()
                if buf:
                    chunks.append((start, buf)); buf = ""
                chunks.append((no, piece))
            if buf and len(buf) + len(para) + 2 > CHUNK:
                chunks.append((start, buf))
                buf = buf[-OVERLAP:].split(" ", 1)[-1]
                start = no
            if not buf:
                start = no
            buf = (buf + "\n\n" + para).strip()
    if buf:
        chunks.append((start, buf))
    return [{"page": p, "content": c} for p, c in chunks if len(c) > 80]


def fetch_text(rec):
    path = f"{OUT}/pdf/{re.sub(r'[^A-Za-z0-9._-]', '_', rec['source_key'])}"
    try:
        if not os.path.exists(path) or os.path.getsize(path) < 1000:
            r = S.get(rec["document_url"], timeout=180)
            r.raise_for_status()
            open(path, "wb").write(r.content)
        reader = PdfReader(path)
        pages = [(i + 1, clean(p.extract_text() or "")) for i, p in enumerate(reader.pages)]
        rec["chunks"] = chunk_pages(pages)
        rec["pages"] = len(pages)
    except Exception as e:  # keep the listing even when the document cannot be read
        rec["chunks"], rec["error"] = [], str(e)[:200]
    return rec


def main():
    recs = []
    for issue in range(1, 21):
        for div in (1, 2):
            try:
                got = parse_list(div, issue)
            except Exception as e:
                print("list failed", issue, div, e, flush=True); got = []
            print(f"issue {issue} div {div}: {len(got)}", flush=True)
            recs += got
    uniq = {r["source_key"]: r for r in recs}
    recs = list(uniq.values())
    print("total cases", len(recs), flush=True)
    with ThreadPoolExecutor(6) as ex, open(OUT + "/cases.jsonl", "w") as f:
        for n, rec in enumerate(ex.map(fetch_text, recs), 1):
            f.write(json.dumps(rec, ensure_ascii=False) + "\n"); f.flush()
            print(n, rec["citation"], len(rec["chunks"]), rec.get("error", ""), flush=True)
    print("SCRAPE DONE", flush=True)


if __name__ == "__main__":
    main()
