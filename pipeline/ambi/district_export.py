"""Export a district scan (area.py) for the web: cluster polygons as GeoJSON + a summary JSON.

Confidence rule (kept simple so the UI can state it):
  high = loss within HIGH_MONTHS of the event date AND median depth <= HIGH_DEPTH_Z AND compact
         (pixels fill >= HIGH_FILL of their bounding box); everything else low.
"""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import shapely
import xarray as xr
from pyproj import CRS, Transformer
from shapely.geometry import box, mapping
from shapely.ops import transform

from .area import scan

HIGH_MONTHS = 6
HIGH_DEPTH_Z = -4.0
HIGH_FILL = 0.5


def confidence(loss_month: str, depth_z: float, fill: float, event: date) -> str:
    months_after = pd.Period(loss_month, "M").ordinal - pd.Period(event, "M").ordinal
    return "high" if months_after <= HIGH_MONTHS and depth_z <= HIGH_DEPTH_Z and fill >= HIGH_FILL else "low"


def district_geojson(chip: xr.DataArray, crs: CRS, event: date, baseline_months: int = 12):
    clusters, _, _, months, labels = scan(chip, crs, event, baseline_months)
    xs, ys = chip["x"].values, chip["y"].values
    half = abs(float(xs[1] - xs[0])) / 2
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform
    features = []
    for c in clusters:
        m = labels == c.id
        rr, cc = np.where(m)
        fill = m.sum() / ((np.ptp(rr) + 1) * (np.ptp(cc) + 1))
        poly = shapely.union_all([box(xs[x] - half, ys[y] - half, xs[x] + half, ys[y] + half) for y, x in zip(rr, cc)])
        geom = shapely.set_precision(transform(to_ll, poly), 1e-6)
        props = {**c.__dict__, "fill": round(float(fill), 2),
                 "confidence": confidence(c.loss_month, c.loss_depth_z, fill, event)}
        features.append({"type": "Feature", "geometry": mapping(geom), "properties": props})
    return {"type": "FeatureCollection", "features": features}, months


def export(chip: xr.DataArray, crs: CRS, event: date, baseline_months: int, out_dir: Path, name: str,
           orbit: str) -> Path:
    fc, months = district_geojson(chip, crs, event, baseline_months)
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    xs, ys = chip["x"].values, chip["y"].values
    half = abs(float(xs[1] - xs[0])) / 2
    # pixel-edge box: all four corners, since the UTM grid is rotated in lon/lat
    lons, lats = to_ll.transform([xs.min() - half, xs.max() + half] * 2,
                                 [ys.min() - half] * 2 + [ys.max() + half] * 2)
    lon0, lon1, lat0, lat1 = min(lons), max(lons), min(lats), max(lats)
    props = [f["properties"] for f in fc["features"]]
    summary = {
        "name": name,
        "orbit": orbit,
        "bbox": [np.floor(lon0 * 1e5) / 1e5, np.floor(lat0 * 1e5) / 1e5,  # rounded outwards
                 np.ceil(lon1 * 1e5) / 1e5, np.ceil(lat1 * 1e5) / 1e5],
        "months": [str(months[0]), str(months[-1])],
        "nMonths": len(months),
        "eventDate": event.isoformat(),
        "baselineMonths": baseline_months,
        "clusters": len(props),
        "highConfidence": sum(p["confidence"] == "high" for p in props),
        "recovered": sum(p["recovery_month"] is not None for p in props),
        "rule": {"months": HIGH_MONTHS, "depthZ": HIGH_DEPTH_Z, "fill": HIGH_FILL},
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "clusters.geojson").write_text(json.dumps(fc))
    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2))
    return out_dir
