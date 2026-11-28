"""Address -> coordinates with OpenStreetMap Nominatim (1 request/second, cached, generic User-Agent)."""
from __future__ import annotations

import json
import re
import time

import requests

from ..config import PIPELINE_DIR

URL = "https://nominatim.openstreetmap.org/search"
HEADERS = {"User-Agent": "ambi-pipeline/0.1 (hackathon prototype)"}
CACHE = PIPELINE_DIR / "cache" / "geocode.json"
_last = [0.0]


def _cache() -> dict:
    return json.loads(CACHE.read_text()) if CACHE.exists() else {}


def geocode(query: str, offline: bool = False) -> dict | None:
    cache = _cache()
    if query in cache or offline:
        return cache.get(query)
    wait = 1.1 - (time.time() - _last[0])
    if wait > 0:
        time.sleep(wait)
    r = requests.get(URL, params={"q": query, "format": "jsonv2", "limit": 1, "countrycodes": "ua"},
                     headers=HEADERS, timeout=30)
    _last[0] = time.time()
    r.raise_for_status()
    hits = r.json()
    result = None
    if hits:
        h = hits[0]
        result = {"lat": float(h["lat"]), "lon": float(h["lon"]), "display": h.get("display_name"),
                  "osm_type": h.get("osm_type"), "osm_id": h.get("osm_id"), "class": h.get("category") or h.get("class"),
                  "type": h.get("type")}
    cache[query] = result
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1))
    return result


STREET_RE = re.compile(r"(вул(?:иця|\.)?|просп(?:ект|\.)?|пров(?:улок|\.)?|пл(?:оща|\.)?|бульв(?:ар|\.)?|шосе|майдан)"
                       r"\s*[^,;]+?,?\s*\d+[\w/-]*", re.IGNORECASE)


def address_candidates(summary: dict, city: str) -> list[str]:
    """Queries to try, most specific first: object address, address in the title."""
    out = []
    for l in summary.get("locations", []):
        d = (l.get("description") or "").strip()
        if d and re.search(r"\d", d):
            out.append(f"{d}, {city}")
    for text in (summary.get("title") or "", summary.get("object_title") or ""):
        for m in STREET_RE.finditer(text):
            out.append(f"{m.group(0)}, {city}")
    seen, uniq = set(), []
    for q in out:
        if q not in seen:
            seen.add(q)
            uniq.append(q)
    return uniq
