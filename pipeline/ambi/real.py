"""Real export: DREAM project + OSM footprint + downloaded Sentinel-1 chips (+ Sentinel-2 timeline if cached)."""
from __future__ import annotations

import csv
import json
from datetime import date

import pandas as pd

from .cdse import chip_path, s2_path
from .chips import load_chip, masks
from .classify import build_project, combine_orbits, expected_progress, monthly_index
from .config import PIPELINE_DIR, Config
from .export import grid_json, project_feature, series_json, write_all
from .features import contrast_series, pixel_zscores
from .footprints import load_footprint
from .mock import _category
from .models import ProjectMeta
from .s2_scenes import build_timeline, write_timeline


def clean_id(pid: str) -> str:
    return pid.replace("dream-DREAM-UA-", "dream-")


def _dream_raw(row: dict) -> dict:
    p = PIPELINE_DIR / "cache" / "dream" / row["kind"] / f"{row['dream_id']}.json"
    return json.loads(p.read_text()) if p.exists() else {}


def _meta(pid: str, row: dict, props: dict, snapshot: date) -> ProjectMeta:
    c = _dream_raw(row).get("cdu_response", {})
    start = (c.get("date") or "2024-01-01")[:10]
    months = (c.get("period") or {}).get("durationInMonth") or 18
    end = str((pd.Timestamp(start) + pd.DateOffset(months=int(months))).date())
    budget = float(row["budget"]) if row.get("budget") else 0.0
    # DREAM publishes no payments: assume payments follow the plan, and say so in the UI.
    paid = round(budget * expected_progress(start, end, snapshot), 2)
    levels = str(props.get("levels", ""))
    return ProjectMeta(
        id=clean_id(pid), source="DREAM", name=row["title"][:160], country="UA", city="Kharkiv",
        category=_category(row["title"]), budget_eur=budget, paid_eur=paid, planned_start=start, planned_end=end,
        declared_status=row["status"], height_m=float(levels) * 3.0 if levels.isdigit() else None,
        paid_note="assumed on schedule (DREAM publishes no payments)", currency=row.get("currency") or "UAH",
    )


def build_real(cfg: Config, ids: list[str], snapshot: date) -> None:
    rows = {r["id"]: r for r in csv.DictReader(open(PIPELINE_DIR / "data" / "candidates.csv"))}
    features, series, grids, done = [], [], [], []
    for pid in ids:
        poly, props = load_footprint(pid)
        contrasts, chips = {}, {}
        for orbit in ("asc", "desc"):
            if chip_path(pid, orbit).exists():
                chip, crs = load_chip(chip_path(pid, orbit))
                inside, ring = masks(chip, poly, crs, cfg.ring_m)
                contrasts[orbit] = contrast_series(chip, inside, ring)
                chips[orbit] = (chip, crs, inside, ring)
        if not contrasts:
            print(f"{pid}: no radar chips, skipped")
            continue
        meta = _meta(pid, rows[pid], props, snapshot)
        main = "asc" if "asc" in chips else "desc"
        chip, crs, inside, ring = chips[main]
        project, c, overall = build_project(meta, contrasts, int(inside.sum()), cfg, snapshot)
        z = pixel_zscores(chip, c.baseline, cfg.thresholds.min_std_db)
        features.append(project_feature(project, poly))
        series.append(series_json(meta.id, c, contrasts, None, monthly_index(overall, c, cfg.thresholds)))
        grids.append(grid_json(meta.id, main, z, crs, inside, ring))
        done.append((pid, meta.id, poly))
        print(f"{meta.id:24} {project.state:12} stages {project.key_stages}")

    out = write_all(features, series, grids, {
        "mock": False,
        "note": "Real data: DREAM projects, OSM footprints, Copernicus Sentinel-1 (monthly) and Sentinel-2. "
                "Budgets in UAH; payments assumed on schedule (DREAM publishes none).",
        "snapshotDate": snapshot.isoformat(),
        "context": {"name": cfg.context, "eventDate": cfg.event_date.isoformat(), "baselineMonths": cfg.baseline_months},
        "city": "Kharkiv",
        "validation": {"finished": 0, "confirmed": 0},
    })
    for pid, cid, poly in done:
        if s2_path(pid).exists():
            tl = build_timeline(pid, poly, out / "img" / cid, f"/data/img/{cid}")
            tl["id"] = cid
            write_timeline(tl, out / "s2" / f"{cid}.json")
            print(f"{cid}: {len(tl['frames'])} clear Sentinel-2 frames")
    print(f"written to {out}")
