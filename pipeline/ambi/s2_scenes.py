"""Sentinel-2 photo timeline: one clear true-colour image per month, building outline drawn on top.

Input: the S2 cube from cdse.download_s2 (B02/B03/B04 + SCL). Clear = scene-classification pixels that are
vegetation / bare soil / water / unclassified (no cloud, shadow, snow, saturation, no-data).

Frame selection (`pick_frames`): a frame is a candidate if >= min_clear of the box is clear and it has no snow
(SCL 11 share <= max_snow). Haze = mean blue (B02) over the whole box, cloudy pixels included, so a small bright
cloud or a veil raises it. Candidates whose haze is above p90 of the series × (1 + haze_margin) are dropped as
hazy; per month the remaining frame with the lowest haze is kept.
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
    ds = xr.open_dataset(s2_path(pid))
    return ds.rename({"t": "time"}) if "t" in ds.dims else ds


def pick_frames(ds: xr.Dataset, min_clear: float = 0.9, max_snow: float = 0.005,
                haze_margin: float = 0.15) -> tuple[list[tuple[str, pd.Timestamp, float]], dict]:
    """[(month, time, clear share)] one per month, and how many candidate frames were dropped (snowy / hazy)."""
    def per_frame(da):
        s = da.mean(("y", "x")).to_series()
        s.index = pd.DatetimeIndex(s.index)
        return s

    clear = per_frame(ds["SCL"].isin(CLEAR_SCL))
    snow = per_frame(ds["SCL"] == SNOW_SCL)
    haze = per_frame(ds["B02"].where(ds["B02"] > 0))
    cand = clear >= min_clear
    snowy = cand & (snow > max_snow)
    cand &= ~snowy
    if not cand.any():
        return [], {"snowy": int(snowy.sum()), "hazy": 0}
    hazy = cand & (haze > np.percentile(haze[cand], 90) * (1 + haze_margin))
    cand &= ~hazy
    picks = []
    h = haze[cand]
    for month, grp in h.groupby(h.index.to_period("M")):
        t = grp.idxmin()
        picks.append((str(month), t, float(clear[t])))
    return picks, {"snowy": int(snowy.sum()), "hazy": int(hazy.sum())}


def build_timeline(pid: str, footprint_ll: Polygon, out_dir: Path, web_prefix: str, size_px: int = 384) -> dict:
    ds = load_s2(pid)
    crs = _chip_crs(ds)
    picks, dropped = pick_frames(ds)
    print(f"{pid}: dropped {dropped['hazy']} hazy and {dropped['snowy']} snowy candidate frames")
    if not picks:
        return {"id": pid, "boxM": 0, "frames": []}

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

