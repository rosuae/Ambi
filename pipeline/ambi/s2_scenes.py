"""Sentinel-2 photo timeline: one clear true-colour image per month, building outline drawn on top.

Input: the S2 cube from cdse.download_s2 (B02/B03/B04 + SCL). Clear = scene-classification pixels that are
vegetation / bare soil / water / unclassified (no cloud, shadow, snow, saturation, no-data).

Frame selection (`pick_frames`): a frame is a candidate if >= min_clear of the box is clear and it has no snow
(SCL 11 share <= max_snow). Haze = mean blue (B02) over the whole box, cloudy pixels included, so a small bright
cloud or a veil raises it. A candidate is dropped as hazy if its haze is > (1 + haze_margin) × the median haze of the
candidates in the 6 months before it AND of those in the 6 months after it (local in time, so a lasting
brightness change is kept); per month the remaining frame with the lowest haze is kept.
"""
from __future__ import annotations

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
SNOW_SCL = 11


def load_s2(pid: str) -> xr.Dataset:
    """The whole cube in memory (a 300 m box: a few MB), file closed."""
    with xr.open_dataset(s2_path(pid)) as f:
        ds = f.load()
    return ds.rename({"t": "time"}) if "t" in ds.dims else ds


def pick_frames(ds: xr.Dataset, min_clear: float = 0.9, max_snow: float = 0.005, haze_margin: float = 0.3,
                window: pd.DateOffset = pd.DateOffset(months=6)) -> tuple[list[tuple[str, int, float]], dict]:
    """[(month, time position in ds, clear share)] one per month, and how many candidates were dropped.

    Positions, not timestamps: a cube can hold two scenes with the same timestamp."""
    t = pd.DatetimeIndex(ds["time"].values)
    clear = ds["SCL"].isin(CLEAR_SCL).mean(("y", "x")).values
    snow = (ds["SCL"] == SNOW_SCL).mean(("y", "x")).values
    with np.errstate(all="ignore"):
        haze = ds["B02"].where(ds["B02"] > 0).mean(("y", "x")).values
    cand = (clear >= min_clear) & ~np.isnan(haze)
    snowy = cand & (snow > max_snow)
    cand &= ~snowy
    # hazy = brighter than the typical frame both in the half-year before AND after it, so a lasting change
    # (new roof, cleared rubble) is not mistaken for haze
    hazy = np.zeros(len(t), bool)
    for i in np.flatnonzero(cand):
        refs = [np.median(haze[w]) for w in (cand & (t < t[i]) & (t >= t[i] - window),
                                             cand & (t > t[i]) & (t <= t[i] + window)) if w.any()]
        hazy[i] = bool(refs) and haze[i] > max(refs) * (1 + haze_margin)
    cand &= ~hazy
    picks = []
    idx = np.flatnonzero(cand)
    for month, grp in pd.Series(idx, index=t[idx].to_period("M")).groupby(level=0):
        i = int(grp.values[np.argmin(haze[grp.values])])
        picks.append((str(month), i, float(clear[i])))
    return picks, {"snowy": int(snowy.sum()), "hazy": int(hazy.sum())}


def build_timeline(pid: str, ds: xr.Dataset, picks: list, footprint_ll: Polygon, out_dir: Path, web_prefix: str,
                   size_px: int = 384) -> dict:
    if not picks:
        return {"id": pid, "boxM": 0, "frames": []}
    crs = _chip_crs(ds)
    sel = ds.isel(time=[i for _, i, _ in picks])
    rgb = np.stack([sel[b].values.astype(float) for b in ("B04", "B03", "B02")], -1)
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
    for i, ((month, _, cl), t) in enumerate(zip(picks, sel["time"].values)):
        img = np.clip((rgb[i] - lo) / (hi - lo), 0, 1) ** 0.85
        im = Image.fromarray(np.nan_to_num(img * 255).astype(np.uint8)).resize((size_px, size_px), Image.LANCZOS)
        ImageDraw.Draw(im).line(outline, fill=(255, 255, 255), width=2)
        name = f"{month}.png"
        im.save(out_dir / name, optimize=True)
        frames.append({"month": month, "date": str(pd.Timestamp(t).date()), "clear": round(cl, 3), "src": f"{web_prefix}/{name}"})
    return {"id": pid, "boxM": int(round(w * abs(dx))), "frames": frames}

