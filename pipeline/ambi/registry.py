"""Registry read contract (docs/ARCHITECTURE.md "Registry"): data/registry/index.json + projects/<id>.json.

Built from what is on disk (projects.geojson, meta.json, optional per-project files), so it is safe to run any
time and meant to run last."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from shapely.geometry import shape

from .export import WEB_DATA
from .height import height_profile

# names with no usable street address in the register title, and the reference buildings
SHORT_NAMES = {
    "known-kharkiv-oda": "KHARKIV ODA",
    "known-borodianka-359": "BORODIANKA 359",
    "known-mykolaiv-oda": "MYKOLAIV ODA",
    "known-antonivskyi-bridge": "ANTONIVSKYI BRIDGE",
    "known-desna-bridge-chernihiv": "DESNA BRIDGE CHERNIHIV",
    "known-kakhovka-dam": "KAKHOVKA DAM",
    "known-dnipro-peremohy-118": "DNIPRO PEREMOHY 118",
    "known-chernihiv-hotel-ukraine": "HOTEL UKRAINE CHERNIHIV",
    "known-uman-zakhysnykiv-25": "UMAN ZAKHYSNYKIV 25",
    "known-ternopil-stusa-8": "TERNOPIL STUSA 8",
    "dream-080424-4E6DC47A": "FLORA-13",
    "dream-151026-6893FCE5": "ПАЛАЦ ДИТ. ТВОРЧОСТІ",
    "dream-231026-6C34CD88": "ПАМ'ЯТКА АРХІТЕКТУРИ",
    "dream-301026-3E3227C2": "ЛІЦЕЙ «РЯТУВАЛЬНИК»",
    "dream-240425-466B7044": "ХНУМГ К-4-5-6",
}
STREET = re.compile(r"(?<!\w)(?:вул\.|пров\.|просп\.|пл\.|(?:вулиця|провулок|проспект|площа)\b)\s*([^,]+?),?\s+"
                    r"(?:(?:будинок|буд\.)\s*)?(\d+[\w/-]*)")
NUMBERED = re.compile(r"(школа|лікарня|ліцей|гімназія)\b[^№]{0,40}№\s*(\d+)", re.I)


def short_name(pid: str, name: str) -> str:
    """<= 24 chars: override, else street + house number, else '<institution> №N', else the name cut at a word."""
    if pid in SHORT_NAMES:
        return SHORT_NAMES[pid]
    if m := STREET.search(name):
        street, num = m[1].strip().upper(), m[2].upper()
        s = f"{street} {num}"
        return s if len(s) <= 24 else f"{street[:22 - len(num)].rstrip()}… {num}"  # keep the house number
    if m := NUMBERED.search(name):
        s = f"{m[1]} №{m[2]}".upper()
    else:
        s = name.strip()
    return s if len(s) <= 24 else s[:24].rsplit(" ", 1)[0][:24]


def _entry(f: dict, data: Path) -> dict:
    p, pid = f["properties"], f["properties"]["id"]
    pt = shape(f["geometry"]).representative_point()
    budget, paid = p.get("budgetEur") or 0, p.get("paidEur") or 0  # *Eur fields hold amounts in `currency`
    return {
        "id": pid, "name": p["name"], "shortName": short_name(pid, p["name"]), "source": p["source"], "registered": p.get("registered", True),
        "country": p["country"], "city": p["city"], "lon": round(pt.x, 6), "lat": round(pt.y, 6),
        "state": p["state"], "riskScore": p["riskScore"], "confidence": p["confidence"],
        "keyStages": p.get("keyStages") or {}, "budget": budget, "currency": p.get("currency") or "EUR",
        "paidShare": round(min(max(paid / budget, 0.0), 1.0), 3) if budget else None,
        "extentShare": (p.get("damage") or {}).get("extentShare"),
        "heightM": p.get("heightM"), "paid": paid,
        "expectedProgress": p.get("expectedProgress") if p.get("plannedStart") and p.get("plannedEnd") else None,
        "observedProgress": p["observedProgress"], "daysNoActivity": p["daysNoActivity"],
        "confidenceReason": p.get("confidenceReason"),
        **{k: p[k] for k in ("nameEn", "shortNameEn") if p.get(k)},
        **({"clarity": p["clarity"]} if p.get("clarity") else {}),
        **({"showcaseReason": p["showcaseReason"]} if p.get("showcaseReason") else {}),
        "optical": p.get("optical"),
        "assets": {
            "series": (data / "series" / f"{pid}.json").exists(),
            "grid": (data / "grid" / f"{pid}.json").exists(),
            "s2": (data / "s2" / f"{pid}.json").exists(),
            "radar": (data / "radar" / f"{pid}_composite.json").exists(),
            "cells": (data / "cells" / f"{pid}.json").exists(),
        },
    }


def _profile(e: dict, series: bytes | None) -> list[dict]:
    if series is None:
        return []
    index = json.loads(series).get("monthlyIndex") or []
    return height_profile(e["keyStages"], index, e["extentShare"])


def build_index(data: Path = WEB_DATA) -> dict:
    features = json.loads((data / "projects.geojson").read_text())["features"]
    snapshot = json.loads((data / "meta.json").read_text())["snapshotDate"]
    entries = [_entry(f, data) for f in features]
    # each series file is read once: for the height profile and for the version hash
    series = {e["id"]: (data / "series" / f"{e['id']}.json").read_bytes() for e in entries if e["assets"]["series"]}
    details = [{"entry": e, "project": f["properties"], "footprint": f["geometry"],
                "heightProfile": _profile(e, series.get(e["id"]))} for e, f in zip(entries, features)]
    # details (a superset of the entries) and asset bytes, so any change a reader could cache bumps the version
    h = hashlib.sha256(json.dumps([snapshot, details], sort_keys=True).encode())
    for e in entries:
        pid = e["id"]
        if pid in series:
            h.update(f"series/{pid}.json".encode() + hashlib.sha1(series[pid]).digest())
        for f in (f"grid/{pid}.json", f"s2/{pid}.json", f"radar/{pid}_composite.json",
                  f"radar/{pid}_composite.png", f"cells/{pid}.json"):
            if (data / f).exists():
                h.update(f.encode() + hashlib.sha1((data / f).read_bytes()).digest())
    digest = h.hexdigest()[:8]
    index = {"version": f"{snapshot}-{digest}", "snapshotDate": snapshot, "count": len(entries), "projects": entries}

    out = data / "registry" / "projects"
    out.mkdir(parents=True, exist_ok=True)
    keep = {f"{e['id']}.json" for e in entries}
    for stale in out.glob("*.json"):
        if stale.name not in keep:
            stale.unlink()
    for d in details:
        (out / f"{d['entry']['id']}.json").write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")))
    # footprint geometry is already in the digest via `details`
    footprints = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": f["geometry"], "properties": {"id": e["id"]}} for e, f in zip(entries, features)]}
    (data / "registry" / "footprints.geojson").write_text(json.dumps(footprints))
    (data / "registry" / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))
    return index
