"""Sentinel-2 photo timeline: one clear true-colour image per month, building outline drawn on top.

Input: the S2 cube from cdse.download_s2 (B02/B03/B04 + SCL). Clear = scene-classification pixels that are
vegetation / bare soil / water / unclassified (no cloud, shadow, snow, saturation, no-data).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from PIL import Image, ImageDraw
from pyproj import Transformer
from shapely.geometry import Polygon
from shapely.ops import transform

from .cdse import s2_path
from .chips import _chip_crs

CLEAR_SCL = [4, 5, 6, 7]


def build_timeline(pid: str, footprint_ll: Polygon, out_dir: Path, web_prefix: str, min_clear: float = 0.9,
                   size_px: int = 384) -> dict:
    ds = xr.open_dataset(s2_path(pid))
    if "t" in ds.dims:
        ds = ds.rename({"t": "time"})
    crs = _chip_crs(ds)
    clear = ds["SCL"].isin(CLEAR_SCL).mean(("y", "x")).to_series()
    clear.index = pd.DatetimeIndex(clear.index)

    # best scene per month, only if (almost) cloud free
    picks = []
    for month, grp in clear.groupby(clear.index.to_period("M")):
        best_t = grp.idxmax()
        if grp[best_t] >= min_clear:
            picks.append((str(month), best_t, float(grp[best_t])))

    rgb = np.stack([ds[b].sel(time=[p[1] for p in picks]).values.astype(float) for b in ("B04", "B03", "B02")], -1)
    rgb[rgb <= 0] = np.nan
    lo, hi = np.nanpercentile(rgb, 2), np.nanpercentile(rgb, 98)  # one stretch for all dates: brightness stays comparable

    # footprint in pixel coordinates (x/y are pixel centres, y descending)
    xs, ys = ds["x"].values, ds["y"].values
    dx, dy = xs[1] - xs[0], ys[1] - ys[0]
    to_chip = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    fp = transform(to_chip.transform, footprint_ll)
    h, w = len(ys), len(xs)
    sx, sy = size_px / w, size_px / h
    outline = [(((x - xs[0]) / dx + 0.5) * sx, ((y - ys[0]) / dy + 0.5) * sy) for x, y in fp.exterior.coords]

    out_dir.mkdir(parents=True, exist_ok=True)
    frames = []
    for i, (month, t, cl) in enumerate(picks):
        img = np.clip((rgb[i] - lo) / (hi - lo), 0, 1) ** 0.85
        im = Image.fromarray(np.nan_to_num(img * 255).astype(np.uint8)).resize((size_px, size_px), Image.LANCZOS)
        ImageDraw.Draw(im).line(outline, fill=(255, 255, 255), width=2)
        name = f"{month}.png"
        im.save(out_dir / name, optimize=True)
        frames.append({"month": month, "date": str(pd.Timestamp(t).date()), "clear": round(cl, 3), "src": f"{web_prefix}/{name}"})
    return {"id": pid, "boxM": int(round(w * abs(dx))), "frames": frames}


def write_timeline(timeline: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(timeline))
