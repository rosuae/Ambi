"""Rank candidate buildings by evidence of STRUCTURAL war damage (radar sees structure, not broken windows).

Signals (all public):
- DREAM: requirement ORPF0006001000000000000000-2 = "Руйнування обʼєкту внаслідок бойових дій (обстрілів)"
  (destruction of the object due to hostilities) answered True;
- DREAM title wording: emergency-restoration / destroyed / damaged / reconstruction;
- UNOSAT Rapid Damage Assessment, Kharkiv, 23 March 2022 (500 m grid, cells flagged as damaged);
- building size: bigger footprint and more floors = more radar pixels and a stronger signal.
"""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path

import geopandas as gpd
from pyproj import Geod
from shapely.geometry import Point

from ..config import PIPELINE_DIR
from ..footprints import footprint_path, load_footprint

WAR_DAMAGE_REQ = "ORPF0006001000000000000000-2"
UNOSAT_KHARKIV = PIPELINE_DIR / "data" / "unosat" / "Kharkiv_23March2022_RDA.shp"
UNOSAT_DAMAGED_CODE = 14  # Main_Dam_4 == 14 -> cell with damaged buildings (6 = no visible damage)
WORDS = {
    r"аварійно-відновлювальн": 2,   # emergency restoration (typical after shelling)
    r"зруйнован|руйнуван": 3,       # destroyed
    r"пошкоджен": 2,                # damaged
    r"реконструкц": 1,
    r"відновлен": 1,
}
NOT_VISIBLE = r"обладнанн|оснащенн|харчоблок|укритт|протирадіаційн|бомбосховищ|підвальн"  # equipment, kitchens, shelters (often underground)
_geod = Geod(ellps="WGS84")


def _war_damage_flag(raw: dict) -> bool:
    for rr in raw.get("cdu_response", {}).get("requirementResponses", []):
        if (rr.get("requirement") or {}).get("id") == WAR_DAMAGE_REQ and rr.get("value") is True:
            return True
    return False


def _raw_record(kind: str, rid: str) -> dict:
    p = PIPELINE_DIR / "cache" / "dream" / kind / f"{rid}.json"
    return json.loads(p.read_text()) if p.exists() else {}


def rank(candidates_csv: Path, out_csv: Path) -> list[dict]:
    cells = gpd.read_file(UNOSAT_KHARKIV).to_crs(4326) if UNOSAT_KHARKIV.exists() else None
    damaged = cells[cells["Main_Dam_4"] == UNOSAT_DAMAGED_CODE] if cells is not None else None
    rows = []
    for r in csv.DictReader(candidates_csv.open()):
        raw = _raw_record(r["kind"], r["dream_id"])
        title = r["title"].lower()
        score, why = 0, []
        if _war_damage_flag(raw):
            score += 3
            why.append("DREAM: destroyed by hostilities")
        for pat, w in WORDS.items():
            if re.search(pat, title):
                score += w
                why.append(f"title: {pat.split('|')[0]}")
        if re.search(NOT_VISIBLE, title):
            score -= 4
            why.append("likely not visible (equipment/kitchen/underground)")
        unosat = False
        if r["lat"] and damaged is not None:
            unosat = bool(damaged.contains(Point(float(r["lon"]), float(r["lat"]))).any())
            if unosat:
                score += 2
                why.append("UNOSAT Mar 2022: damaged cell")
        area, levels = None, None
        if footprint_path(r["id"]).exists():
            poly, props = load_footprint(r["id"])
            area = abs(_geod.geometry_area_perimeter(poly)[0])
            levels = props.get("levels")
            if area >= 1000:
                score += 1
                why.append(f"large footprint {area:.0f} m2")
        rows.append({**r, "score": score, "war_damage": _war_damage_flag(raw), "unosat_damaged_cell": unosat,
                     "area_m2": round(area) if area else "", "levels": levels or "", "why": "; ".join(why)})
    rows.sort(key=lambda x: -x["score"])
    with out_csv.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    return rows
