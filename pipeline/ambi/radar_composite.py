"""Multi-temporal SAR colour composite: R = VV before, G = destroyed (or middle stage), B = now.

One common dB stretch over all three bands, so a pixel that did not change renders grey.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from PIL import Image
from pyproj import CRS, Transformer

NOTE = ("Sentinel-1 VV radar, 3-month medians. Grey = unchanged; red = strong before, gone later (loss); "
        "yellow = strong before and at the middle date, gone now; blue = new since (rebuilt or new structure); "
        "cyan = appeared by the middle date and still there; magenta = there before and now but missing at the middle date "
        "(destroyed, then rebuilt); dark = weak return at all dates (open ground, flat roof).")


def pick_months(stages: dict, months: list[str]) -> dict[str, str]:
    """before / destroyed (else construction, else midpoint) / last month, snapped to months present."""
    idx = pd.PeriodIndex(months, freq="M")
    first, last = idx.min(), idx.max()
    r = pd.Period(stages.get("before") or str(first), "M")
    mid = stages.get("destroyed") or stages.get("construction")
    g = pd.Period(mid, "M") if mid else r + (last.ordinal - r.ordinal) // 2
    snap = lambda p: str(idx[np.abs(idx.asi8 - min(max(p, first), last).ordinal).argmin()])  # noqa: E731
    return {"r": snap(r), "g": snap(g), "b": str(last)}


def median_around(db: xr.DataArray, month: str) -> np.ndarray:
    """Median dB over the month and its two neighbours (speckle)."""
    p = pd.Period(month, "M")
    return db.sel(time=slice((p - 1).start_time, (p + 1).end_time)).median("time", skipna=True).values


def to_rgb(r: np.ndarray, g: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Common 2-98 % dB stretch over all three bands -> uint8 (y, x, 3); NaN -> black."""
    stack = np.stack([r, g, b], axis=-1)
    lo, hi = np.nanpercentile(stack, [2, 98])
    return (np.nan_to_num(np.clip((stack - lo) / max(hi - lo, 1e-6), 0, 1)) * 255).astype(np.uint8)


def bounds_lonlat(x: np.ndarray, y: np.ndarray, crs: CRS) -> list[list[float]]:
    """True pixel-edge extent: half a pixel beyond the centre coords, all four corners projected."""
    hx, hy = abs(x[1] - x[0]) / 2, abs(y[1] - y[0]) / 2
    xs = [x.min() - hx, x.max() + hx]
    ys = [y.min() - hy, y.max() + hy]
    lon, lat = Transformer.from_crs(crs, "EPSG:4326", always_xy=True).transform(
        [xs[0], xs[1], xs[0], xs[1]], [ys[0], ys[0], ys[1], ys[1]])
    return [[round(min(lon), 6), round(min(lat), 6)], [round(max(lon), 6), round(max(lat), 6)]]


def write_composite(web_id: str, db: xr.DataArray, crs: CRS, stages: dict, out_dir: Path, scale: int = 16) -> dict:
    months = [str(p) for p in pd.DatetimeIndex(db["time"].values).to_period("M")]
    m = pick_months(stages, months)
    rgb = to_rgb(*(median_around(db, m[k]) for k in "rgb"))
    if db["y"].values[0] < db["y"].values[-1]:  # image rows must run north -> south
        rgb = rgb[::-1]
    out_dir.mkdir(parents=True, exist_ok=True)
    h, w = rgb.shape[:2]
    Image.fromarray(rgb).resize((w * scale, h * scale), Image.NEAREST).save(out_dir / f"{web_id}_composite.png")
    meta = {"id": web_id, "months": m, "boundsLonLat": bounds_lonlat(db["x"].values, db["y"].values, crs), "note": NOTE}
    (out_dir / f"{web_id}_composite.json").write_text(json.dumps(meta, indent=1))
    return meta
