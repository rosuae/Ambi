"""District scan: find structure loss (and recovery) pixel by pixel in one Sentinel-1 area chip.

Per pixel: z-score vs the pre-event baseline, smoothed over 3 months.
- loss     = after the event, smoothed z stays below `loss_z` for >= `persist` months (first month = loss month)
- recovery = after a loss, smoothed z climbs back above `recover_z` and stays there until the end (>= `persist` months)
Neighbouring loss pixels are grouped into clusters ~ buildings; small clusters are dropped as noise.
"""
from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from pyproj import CRS, Transformer
from scipy import ndimage

from .features import baseline_window, pixel_zscores


@dataclass
class Cluster:
    id: int
    n_px: int
    lon: float
    lat: float
    loss_month: str
    loss_depth_z: float
    recovered_share: float
    recovery_month: str | None


def _first_run(mask: np.ndarray, persist: int) -> int:
    """Index of the first run of >= persist True values, or -1."""
    run = 0
    for i, v in enumerate(mask):
        run = run + 1 if v else 0
        if run >= persist:
            return i - persist + 1
    return -1


def scan(chip: xr.DataArray, crs: CRS, event: date, baseline_months: int = 12, loss_z: float = -2.5,
         recover_z: float = -1.0, persist: int = 4, min_px: int = 4, min_std_db: float = 1.0):
    months = pd.DatetimeIndex(chip["time"].values).to_period("M")
    base = baseline_window(months, event, baseline_months)
    z = pixel_zscores(chip, base, min_std_db).rolling(time=3, center=True, min_periods=1).median()
    zv = z.values  # (t, y, x)
    post0 = int(np.searchsorted(months.asi8, pd.Period(event, "M").ordinal))
    T, H, W = zv.shape
    loss_idx = np.full((H, W), -1)
    rec_idx = np.full((H, W), -1)
    depth = np.zeros((H, W))
    for yy in range(H):
        for xx in range(W):
            s = zv[post0:, yy, xx]
            if np.isnan(s).all():
                continue
            i = _first_run(np.nan_to_num(s, nan=0) < loss_z, persist)
            if i < 0:
                continue
            loss_idx[yy, xx] = post0 + i
            depth[yy, xx] = np.nanmin(s[i : i + persist])
            after = s[i + persist :]
            above = np.nan_to_num(after, nan=-9) > recover_z
            # recovery = first month from which >= 80% of the remaining months are back above the threshold
            # (single pixels are noisy: requiring every month would push the date late)
            for k in range(len(above) - persist + 1):
                if above[k] and above[k:].mean() >= 0.8:
                    rec_idx[yy, xx] = post0 + i + persist + k
                    break

    labels, n = ndimage.label(loss_idx >= 0, structure=np.ones((3, 3)))
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    xs, ys = chip["x"].values, chip["y"].values
    clusters = []
    for lab in range(1, n + 1):
        m = labels == lab
        if m.sum() < min_px:
            continue
        cy, cx = ndimage.center_of_mass(m)
        lon, lat = to_ll.transform(np.interp(cx, range(W), xs), np.interp(cy, range(H), ys))
        li = int(np.median(loss_idx[m]))
        rec = rec_idx[m]
        share = float((rec >= 0).mean())
        rmonth = str(months[int(np.median(rec[rec >= 0]))]) if share >= 0.5 else None
        clusters.append(Cluster(lab, int(m.sum()), round(lon, 6), round(lat, 6), str(months[li]),
                                round(float(np.median(depth[m])), 2), round(share, 2), rmonth))
    clusters.sort(key=lambda c: -c.n_px)
    return clusters, loss_idx, rec_idx, months, labels  # labels: pixel -> Cluster.id (0 = none)


def save(clusters: list[Cluster], path: Path) -> None:
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(Cluster.__dataclass_fields__))
        w.writeheader()
        for c in clusters:
            w.writerow(c.__dict__)


def plot(loss_idx, rec_idx, months, out: Path, title: str) -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    loss = np.where(loss_idx >= 0, loss_idx, np.nan).astype(float)
    fig, axes = plt.subplots(1, 2, figsize=(13, 6))
    im = axes[0].imshow(loss, cmap="autumn")
    axes[0].set_title("Month of structure loss")
    cb = fig.colorbar(im, ax=axes[0], fraction=0.046)
    ticks = cb.get_ticks()
    cb.set_ticks(ticks)
    cb.set_ticklabels([str(months[int(t)]) if 0 <= t < len(months) else "" for t in ticks])
    state = np.full(loss_idx.shape, np.nan)
    state[loss_idx >= 0] = 0
    state[rec_idx >= 0] = 1
    axes[1].imshow(state, cmap="RdYlGn", vmin=0, vmax=1)
    axes[1].set_title("Lost (red) vs. recovered (green)")
    for a in axes:
        a.set_xticks([])
        a.set_yticks([])
    fig.suptitle(title)
    fig.tight_layout()
    fig.savefig(out, dpi=110)
