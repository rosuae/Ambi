"""DREAM (Ukraine) public API adapter: https://public-api.dream.gov.ua — spec: open-contracting.github.io/dream-api-docs

- Lists (`ideas`, `publicprojects`) return ids + last update, 1000 per page, paginated with ?from=<updated>.
- Details per id carry title, status, purpose, documents, related processes; the related "object" carries
  the address (street) and the CATOTTG territory code.
- Records can contain personal data (names, e-mails, phones of contact persons): we drop it before caching.

There is no server-side filter by city, so we scan details (cached, polite rate) and match on text.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import re
import time
from pathlib import Path

import requests

from ..config import PIPELINE_DIR

BASE = "https://public-api.dream.gov.ua/marketplace/public/dream"
CACHE = PIPELINE_DIR / "cache" / "dream"
HEADERS = {"User-Agent": "ambi-pipeline/0.1 (hackathon prototype)"}
KINDS = ("ideas", "publicprojects")
PERSONAL_KEYS = {"persons", "contactPoint", "telephone", "email", "faxNumber"}


# ---------- HTTP + cache ----------

def _get(url: str, params: dict | None = None, retries: int = 3):
    for attempt in range(retries):
        try:
            r = requests.get(url, params=params, headers=HEADERS, timeout=30)
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()
        except requests.RequestException:
            if attempt == retries - 1:
                raise
            time.sleep(2 * (attempt + 1))


def _strip_personal(o):
    if isinstance(o, dict):
        return {k: _strip_personal(v) for k, v in o.items() if k not in PERSONAL_KEYS}
    if isinstance(o, list):
        return [_strip_personal(v) for v in o]
    return o


def list_index(kind: str, refresh: bool = False) -> list[dict]:
    """All ids of a list endpoint, newest update last. Cached in cache/dream/<kind>_index.json."""
    path = CACHE / f"{kind}_index.json"
    if path.exists() and not refresh:
        return json.loads(path.read_text())
    rows, seen, cursor = [], set(), None
    while True:
        params = {"order": "asc"} | ({"from": cursor} if cursor else {})
        page = (_get(f"{BASE}/{kind}", params) or {}).get("data") or []
        new = [p for p in page if p["internal"]["id"] not in seen]
        if not new:
            break
        for p in new:
            seen.add(p["internal"]["id"])
            rows.append({"id": p["internal"]["id"], "code": p["internal"].get("code"), "updated": p["external"]["updated"]})
        cursor = page[-1]["external"]["updated"]
        if len(page) < 1000:
            break
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(rows))
    return rows


def detail(kind: str, rid: str) -> dict | None:
    """One record (ideas / publicprojects / objects), personal data removed, cached."""
    path = CACHE / kind / f"{rid}.json"
    if path.exists():
        return json.loads(path.read_text())
    data = _get(f"{BASE}/{kind}/{rid}")
    if data is None:
        return None
    data = _strip_personal(data)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False))
    return data


# ---------- parsing ----------

def _uk(items) -> str:
    if isinstance(items, list):
        for it in items:
            if it.get("lang") == "uk" and it.get("translation"):
                return it["translation"]
        return next((it.get("translation", "") for it in items if it.get("translation")), "")
    return items or ""


def _amounts(o, path=""):
    """Every (path, amount, currency) under a key named budget/value/amount — DREAM puts money in several places."""
    if isinstance(o, dict):
        if "amount" in o and isinstance(o["amount"], (int, float)):
            yield path, float(o["amount"]), o.get("currency")
        for k, v in o.items():
            yield from _amounts(v, f"{path}.{k}")
    elif isinstance(o, list):
        for v in o:
            yield from _amounts(v, path + "[]")


def summarize(kind: str, rec: dict) -> dict:
    c = rec.get("cdu_response", {})
    title = _uk(c.get("title"))
    budget = [a for a in _amounts(c) if "budget" in a[0].lower()]
    objects = [rp.get("identifier") for rp in c.get("relatedProcesses", []) if rp.get("relationship") == "object"]
    locs = [
        {"scheme": l.get("gazetteer", {}).get("scheme"), "ids": l.get("gazetteer", {}).get("identifiers", []),
         "description": l.get("description")}
        for l in c.get("locations", [])
    ]
    return {
        "kind": kind,
        "id": rec.get("internal", {}).get("id"),
        "code": c.get("code") or rec.get("internal", {}).get("code"),
        "status": rec.get("internal", {}).get("status"),
        "type": c.get("type"),
        "purpose": c.get("purpose"),
        "title": title,
        "date": c.get("date"),
        "updated": c.get("updated"),
        "duration_months": (c.get("period") or {}).get("durationInMonth"),
        "budget_amount": max((a[1] for a in budget), default=None),
        "budget_currency": next((a[2] for a in budget if a[2]), None),
        "object_ids": objects,
        "locations": locs,
        "author_address": next(
            ((p.get("address") or {}).get("streetAddress") for p in c.get("parties", []) if p.get("address")), None
        ),
    }


def enrich_with_object(s: dict) -> dict:
    """Pull address + territory code + COFOG class from the related object record."""
    for oid in s["object_ids"]:
        obj = detail("objects", oid)
        if not obj:
            continue
        oc = obj.get("cdu_response", {})
        for l in oc.get("locations", []):
            s["locations"].append(
                {"scheme": l.get("gazetteer", {}).get("scheme"), "ids": l.get("gazetteer", {}).get("identifiers", []),
                 "description": l.get("description")}
            )
        cls = oc.get("classification") or {}
        if cls.get("scheme") == "COFOG":
            s["cofog"] = cls.get("id")
        s["object_title"] = _uk(oc.get("title"))
    return s


def _text(s: dict) -> str:
    return " ".join([s["title"] or "", s.get("object_title") or "", s.get("author_address") or ""]
                    + [l.get("description") or "" for l in s["locations"]])


def _in_region(s: dict, title_re: str, catottg_prefixes: list[str]) -> bool:
    if re.search(title_re, s["title"] or "", re.IGNORECASE):
        return True
    return any(i.startswith(tuple(catottg_prefixes)) for l in s["locations"] for i in l["ids"])


# ---------- scan ----------

def scan(title_re: str, city_re: str, catottg_prefixes: list[str], kinds=KINDS, max_details: int = 4000,
         want: int = 80, workers: int = 4, log=print, city_catottg: list[str] = ()) -> list[dict]:
    """Newest-first scan of details until `want` region matches or `max_details` fetched. Everything is cached.

    Region match: title regex or CATOTTG prefix (oblast). `in_city` flags the ones in the city itself.
    """
    out, fetched = [], 0
    for kind in kinds:
        ids = [r["id"] for r in reversed(list_index(kind))]
        log(f"[{kind}] {len(ids)} records in index")
        kind_fetched = 0
        for start in range(0, len(ids), 200):
            if kind_fetched >= max_details or len(out) >= want:
                break
            batch = ids[start : start + 200]
            with cf.ThreadPoolExecutor(workers) as ex:
                recs = list(ex.map(lambda i: detail(kind, i), batch))
            fetched += len(batch)
            kind_fetched += len(batch)
            for rec in recs:
                if not rec:
                    continue
                s = summarize(kind, rec)
                if not _in_region(s, title_re, catottg_prefixes):
                    continue
                s = enrich_with_object(s)
                s["in_city"] = bool(re.search(city_re, _text(s), re.IGNORECASE)) or any(
                    i.startswith(tuple(city_catottg)) for l in s["locations"] for i in l["ids"]) if city_catottg else bool(
                    re.search(city_re, _text(s), re.IGNORECASE))
                out.append(s)
            log(f"[{kind}] fetched {fetched}, region matches {len(out)}")
    return out


def save_matches(rows: list[dict], path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(rows, ensure_ascii=False, indent=1))
    return path
