"""Multi-temporal SAR colour composite: R = VV before, G = destroyed / construction / midpoint, B = now.

One common dB stretch over all three bands, so a pixel that did not change renders grey.
"""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from PIL import Image
from pyproj import CRS, Transformer

G_LABEL = {"destroyed": "the destruction month", "construction": "construction start", "midpoint": "the midpoint month"}


def note_for(g_stage: str) -> str:
    g = G_LABEL[g_stage]
    s = ("Sentinel-1 VV radar, 3-month medians, one brightness scale for all three dates. "
         f"Red = before, green = {g}, blue = now. Grey = similar signal at all three dates; "
         "dark = weak signal throughout. Red tint = signal present before, weaker later; "
         f"yellow tint = present before and at {g}, weaker now; "
         f"cyan tint = appeared by {g} and still there; blue tint = stronger now than at both earlier dates")
    if g_stage == "destroyed":
        s += "; magenta tint = present before and now, weaker at the destruction month (consistent with rebuilt)"
    return s + ". Tints are radar changes, not a verdict."


def pick_windows(stages: dict, months: list[str], today: date) -> tuple[dict, dict, str, list[str]]:
    """3-month windows {band: (start, end)}: R ends at 'before', G starts at the stage, B = last 3 complete months.

    Returns (windows, anchor months, g_stage, warnings)."""
    idx = pd.PeriodIndex(months, freq="M")
    last = min(idx.max(), pd.Period(today, "M") - 1)  # drop the current partial month
    r = pd.Period(stages.get("before") or str(idx.min() + 2), "M")
    g_stage = next((k for k in ("destroyed", "construction") if stages.get(k)), "midpoint")
    if g_stage == "midpoint":
        g = r + (last.ordinal - r.ordinal) // 2
        gw = (g - 1, g + 1)
    else:
        g = pd.Period(stages[g_stage], "M")
        gw = (g, g + 2)
    w = {"r": (r - 2, r), "g": gw, "b": (last - 2, last)}
    warnings = []
    for a, b in (("r", "g"), ("g", "b"), ("r", "b")):
        if w[a][1] >= w[b][0]:
            warnings.append(f"windows {a.upper()} {w[a][0]}..{w[a][1]} and {b.upper()} {w[b][0]}..{w[b][1]} overlap")
    for k, (s, e) in w.items():
        n = int(((idx >= s) & (idx <= e)).sum())
        if n < 3:
            warnings.append(f"window {k.upper()} {s}..{e} has {n} month(s) of data")
    return w, {"r": str(r), "g": str(g), "b": str(last)}, g_stage, warnings


def median_window(db: xr.DataArray, start: pd.Period, end: pd.Period) -> np.ndarray:
    sel = db.sel(time=slice(start.start_time, end.end_time))
    return sel.median("time", skipna=True).values if sel.sizes["time"] else np.full(db.shape[1:], np.nan)


def to_rgba(r: np.ndarray, g: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Common 2-98 % dB stretch over all three bands -> uint8 (y, x, 4); any NaN band -> transparent."""
    stack = np.stack([r, g, b], axis=-1)
    lo, hi = np.nanpercentile(stack, [2, 98])
    rgb = np.nan_to_num(np.clip((stack - lo) / max(hi - lo, 1e-6), 0, 1)) * 255
    alpha = np.where(np.isnan(stack).any(-1), 0, 255)[..., None]
    return np.concatenate([rgb, alpha], -1).astype(np.uint8)


def corners_lonlat(x: np.ndarray, y: np.ndarray, crs: CRS) -> list[list[float]]:
    """Pixel-edge corners [tl, tr, br, bl] (MapLibre image-source order)."""
    hx, hy = abs(x[1] - x[0]) / 2, abs(y[1] - y[0]) / 2
    w, e, s, n = x.min() - hx, x.max() + hx, y.min() - hy, y.max() + hy
    lon, lat = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform([w, e, e, w], [n, n, s, s])
    return [[round(a, 6), round(b, 6)] for a, b in zip(lon, lat)]


def write_composite(web_id: str, db: xr.DataArray, crs: CRS, stages: dict, out_dir: Path,
                    today: date | None = None, scale: int = 16) -> dict | None:
    """Writes <id>_composite.png/.json; returns the JSON, or None (with a printed warning) if a band is empty."""
    months = [str(p) for p in pd.DatetimeIndex(db["time"].values).to_period("M")]
    w, anchors, g_stage, warnings = pick_windows(stages, months, today or date.today())
    bands = [median_window(db, *w[k]) for k in "rgb"]
    for k, band in zip("RGB", bands):
        if np.isnan(band).all():
            print(f"  WARNING {web_id}: band {k} ({w[k.lower()][0]}..{w[k.lower()][1]}) has no data, skipped")
            return None
    rgba = to_rgba(*bands)
    if db["y"].values[0] < db["y"].values[-1]:  # image rows must run north -> south
        rgba = rgba[::-1]
    out_dir.mkdir(parents=True, exist_ok=True)
    h, wd = rgba.shape[:2]
    Image.fromarray(rgba, "RGBA").resize((wd * scale, h * scale), Image.NEAREST).save(out_dir / f"{web_id}_composite.png")
    corners = corners_lonlat(db["x"].values, db["y"].values, crs)
    lons, lats = [c[0] for c in corners], [c[1] for c in corners]
    meta = {"id": web_id, "months": anchors,
            "windows": {k: [str(s), str(e)] for k, (s, e) in w.items()},
            "g_stage": g_stage,
            "boundsLonLat": [[min(lons), min(lats)], [max(lons), max(lats)]],
            "cornersLonLat": corners,
            "warnings": warnings,
            "note": note_for(g_stage)}
    for msg in warnings:
        print(f"  WARNING {web_id}: {msg}")
    (out_dir / f"{web_id}_composite.json").write_text(json.dumps(meta, indent=1))
    return meta
