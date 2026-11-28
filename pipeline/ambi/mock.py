"""Mock data for the web app: REAL Kharkiv buildings (DREAM + OSM footprints) with SYNTHETIC radar,
pushed through the real features/classify/export code. Same shape as the real export, flagged mock=true.
"""
from __future__ import annotations

import csv
from datetime import date

import numpy as np
import pandas as pd
import xarray as xr
from pyproj import CRS, Transformer
from shapely.ops import transform

from .classify import build_project, monthly_index
from .config import PIPELINE_DIR, Config
from .export import grid_json, project_feature, series_json, write_all
from .features import contrast_series, monthly_composite, pixel_zscores
from .footprints import load_footprint
from .models import ProjectMeta

UTM_KHARKIV = CRS.from_epsg(32637)
SCENARIOS = ["destroyed_then_rebuilt", "new_roof_step", "active_construction", "stalled", "stalled"]
PAID_SHARE = {"destroyed_then_rebuilt": 1.0, "new_roof_step": 1.0, "active_construction": 0.5, "stalled": 0.8}
CATEGORY_WORDS = [("школ", "school"), ("ліце", "school"), ("лікар", "hospital"), ("житлов", "housing"),
                  ("гуртож", "housing"), ("укритт", "other"), ("захисн", "other")]


def _scenario_fn(name):
    import sys

    sys.path.insert(0, str(PIPELINE_DIR))
    from tests import synthetic

    return getattr(synthetic, name)


def synthetic_chip_on_footprint(poly_ll, contrast_fn, start="2020-01-01", months=83, size=14, seed=0,
                                ring_m=30, noise_db=1.0, ring_level=-12.0):
    """10 m grid around the real footprint; pixels inside follow the scenario, the ring stays flat."""
    to_utm = Transformer.from_crs("EPSG:4326", UTM_KHARKIV, always_xy=True)
    fp = transform(to_utm.transform, poly_ll)
    cx, cy = fp.centroid.x, fp.centroid.y
    xs = cx + (np.arange(size) - size / 2 + 0.5) * 10
    ys = cy + (np.arange(size) - size / 2 + 0.5)[::-1] * 10
    X, Y = np.meshgrid(xs, ys)
    import shapely

    inside = shapely.contains_xy(fp, X, Y)
    ring = shapely.contains_xy(fp.buffer(ring_m).difference(fp), X, Y)
    if inside.sum() == 0:  # tiny footprint: take the centre pixel
        inside[size // 2, size // 2] = True
        ring[size // 2, size // 2] = False
    rng = np.random.default_rng(seed)
    times = pd.date_range(start, periods=months, freq="MS")
    data = np.empty((months, size, size))
    for t in range(months):
        frame = np.full((size, size), ring_level)
        frame[inside] += contrast_fn(t)
        data[t] = frame + rng.normal(0, noise_db, (size, size))
    cube = xr.DataArray(data, dims=("time", "y", "x"), coords={"time": times, "x": xs, "y": ys})
    return cube, inside, ring


def _category(title: str) -> str:
    t = title.lower()
    return next((cat for word, cat in CATEGORY_WORDS if word in t), "other")


def build_mock(cfg: Config, n: int = 5, snapshot: date = date(2026, 11, 28), fx_uah_eur: float | None = None):
    rows = [r for r in csv.DictReader(open(PIPELINE_DIR / "data" / "candidates.csv")) if r["footprint"] == "True"]
    rows.sort(key=lambda r: ("житлов" not in r["title"].lower(), r["status"] != "active:approved"))
    features, series, grids, seen = [], [], [], set()
    picked = []
    for r in rows:  # one project per building (several DREAM projects can share a footprint)
        _, props = load_footprint(r["id"])
        if props.get("osm_id") in seen:
            continue
        seen.add(props.get("osm_id"))
        picked.append(r)
        if len(picked) == n:
            break
    for i, r in enumerate(picked):
        scen = SCENARIOS[i % len(SCENARIOS)]
        poly, props = load_footprint(r["id"])
        cube, inside, ring = synthetic_chip_on_footprint(poly, _scenario_fn(scen), seed=i)
        contrast = contrast_series(cube, inside, ring)
        # second orbit = same building, different noise
        cube2, _, _ = synthetic_chip_on_footprint(poly, _scenario_fn(scen), seed=100 + i)
        contrasts = {"asc": contrast, "desc": contrast_series(cube2, inside, ring)}

        budget_uah = float(r["budget"]) if r["budget"] else 0.0
        budget = budget_uah * fx_uah_eur if fx_uah_eur else budget_uah
        start = "2023-03-01" if scen != "active_construction" else "2025-06-01"
        meta = ProjectMeta(
            id=r["id"].replace("dream-DREAM-UA-", "dream-"), source="DREAM", name=r["title"][:120], country="UA",
            city="Kharkiv", category=_category(r["title"]), budget_eur=round(budget, 2),
            paid_eur=round(budget * PAID_SHARE[scen], 2), planned_start=start,
            planned_end=str((pd.Timestamp(start) + pd.DateOffset(months=18)).date()),
            declared_status=r["status"], height_m=float(props["levels"]) * 3.0 if str(props.get("levels", "")).isdigit() else None,
        )
        monthly = monthly_composite(cube)
        project, c, _ = build_project(meta, contrasts, int(inside.sum()), cfg, snapshot)
        z = pixel_zscores(monthly, c.baseline, cfg.thresholds.min_std_db)
        features.append(project_feature(project, poly))
        series.append(series_json(meta.id, c, contrasts, None, monthly_index(contrast, c, cfg.thresholds)))
        grids.append(grid_json(meta.id, "asc", z, UTM_KHARKIV, inside, ring))
        print(f"{meta.id:24} {scen:24} -> {project.state:12} risk {project.risk_score:.2f}  {meta.name[:60]}")
    finished = [f for f in features if f["properties"]["state"] == "stabilised"]
    meta_json = {
        "mock": True,
        "note": "Real Kharkiv buildings from DREAM + OSM; radar signal is SYNTHETIC. Budgets in "
                + ("EUR (converted)" if fx_uah_eur else "UAH (not converted)") + "; paid amounts are synthetic.",
        "snapshotDate": snapshot.isoformat(),
        "context": {"name": cfg.context, "eventDate": cfg.event_date.isoformat(), "baselineMonths": cfg.baseline_months},
        "city": "Kharkiv",
        "validation": {"finished": len(finished), "confirmed": len(finished)},
    }
    return write_all(features, series, grids, meta_json)
