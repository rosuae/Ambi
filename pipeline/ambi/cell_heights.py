"""Per-cell 0..1 building height for the 3D view (optional asset `data/cells/<id>.json`).

The building is drawn as one column per Sentinel-1 grid cell on the footprint, so a lost wing drops while the
rest stands. Per-pixel radar is noisy, so each column follows the same stage-like rule as the block
(height.py), on a smoothed signal:
- smoothing: 3x3 spatial mean over footprint cells, then a trailing (past-only) rolling median over WINDOW months;
- a column drops (to RUBBLE) only if its smoothed z stays below Z_LOSS for RUN consecutive months while the
  project is in its 'destroyed' stage; runs starting within SYNC months of the stage are dated at the stage
  month (the block's step detection back-dates the same way), later runs at their own start;
- columns without a clear loss never drop, even when the block does (no cells file is written if none drops);
- dropped columns rise monotonically from 'construction' (running max of the recovery towards the
  pre-event level z = 0, capped below full height until 'rebuilt'); columns that never dropped stay at 1.
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
import xarray as xr
from pyproj import CRS, Transformer
from shapely.geometry import Polygon, box
from shapely.ops import transform

from .height import CAP, RUBBLE, _n

WINDOW = 4  # months, trailing median
Z_LOSS = -2.0
RUN = 3  # consecutive months below Z_LOSS
SYNC = 6  # months after 'destroyed' in which a loss run counts as that event
MIN_SHARE = 0.02  # ignore slivers of a cell on the footprint edge


def footprint_cells(xs: np.ndarray, ys: np.ndarray, footprint_lonlat: Polygon, crs: CRS):
    """Cells (row-major over y, x) whose square touches the footprint: (flat index, lon/lat ring clipped to
    the footprint, share of the cell inside it)."""
    fp = transform(Transformer.from_crs("EPSG:4326", crs, always_xy=True).transform, footprint_lonlat)
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    cell = abs(float(xs[1] - xs[0])) if len(xs) > 1 else 10.0
    h, out = cell / 2, []
    for iy, y in enumerate(ys):
        for ix, x in enumerate(xs):
            part = box(x - h, y - h, x + h, y + h).intersection(fp)
            share = part.area / cell**2
            if share < MIN_SHARE:
                continue
            # shortcut: one ring per cell (largest part, no holes); fine for 10 m cells on building outlines
            part = max(getattr(part, "geoms", [part]), key=lambda g: g.area)
            ring = [[round(a, 7), round(b, 7)] for a, b in (to_ll.transform(*p) for p in part.exterior.coords)]
            out.append((iy * len(xs) + ix, ring, round(share, 3)))
    return out, cell


def smooth(z: np.ndarray, on: np.ndarray) -> np.ndarray:
    """z [T, Y, X] -> [T, Y, X]: 3x3 mean over the cells in `on` [Y, X], then a trailing median over WINDOW months."""
    v = np.where(on, z, np.nan)
    pad = np.pad(v, ((0, 0), (1, 1), (1, 1)), constant_values=np.nan)
    stack = np.stack([pad[:, dy:dy + z.shape[1], dx:dx + z.shape[2]] for dy in range(3) for dx in range(3)])
    with warnings.catch_warnings():  # all-NaN windows (outside the footprint, missing months)
        warnings.simplefilter("ignore", RuntimeWarning)
        s = np.nanmean(stack, axis=0)
        t = np.stack([np.nanmedian(s[max(0, i - WINDOW + 1):i + 1], axis=0) for i in range(len(s))])
    return np.where(on, t, np.nan)


def cell_curves(zs: np.ndarray, months: list[str], stages: dict) -> np.ndarray:
    """zs [T, C] smoothed z per month and cell -> h [T, C] in 0..1."""
    T, C = zs.shape
    h = np.ones((T, C))
    destroyed, construction, rebuilt = stages.get("destroyed"), stages.get("construction"), stages.get("rebuilt")
    if not destroyed:
        return h  # never collapses without a detected destruction (same as the block)
    n = np.array([_n(m) for m in months])
    d = _n(destroyed)
    start = construction if construction is not None else (destroyed if rebuilt else None)
    end = _n(start) if start else (_n(rebuilt) if rebuilt else 10**9)
    low = np.full(C, np.inf)  # month number each cell drops at (inf: never)
    level = RUBBLE
    for c in range(C):
        run = 0
        for t in range(T):
            run = run + 1 if n[t] >= d and zs[t, c] < Z_LOSS else 0
            first = n[t] - RUN + 1
            if run == RUN and first < end:
                low[c] = d if first <= d + SYNC else first
                break
    s0 = int(np.searchsorted(n, _n(start))) if start else T
    base = zs[min(s0, T - 1)] if start else np.zeros(C)
    span = np.maximum(-np.nan_to_num(base, nan=-Z_LOSS), -Z_LOSS)  # rubble depth, at least |Z_LOSS|
    env = np.zeros(C)
    for t in range(T):
        dropped = n[t] >= low
        if rebuilt and months[t] >= rebuilt:
            h[t] = 1
            continue
        if start and t >= s0:
            prog = np.clip((np.nan_to_num(zs[t], nan=-1e9) - base) / span, 0, 1)
            env = np.maximum(env, prog)
            rise = level + np.maximum(0, CAP - level) * env
            if rebuilt:
                rise = np.maximum(rise, level + (1 - level) * (n[t] - _n(start)) / max(1, _n(rebuilt) - _n(start)))
            h[t] = np.where(dropped, rise, 1)
        else:
            h[t] = np.where(dropped, level, 1)
    return h


def cells_json(pid: str, z: xr.DataArray, footprint_lonlat: Polygon, crs: CRS, stages: dict) -> dict | None:
    """z: per-pixel monthly z-scores (time, y, x) of the main orbit, the same as the heatmap grid.
    None when the block has a destroyed stage but no cell shows a clear loss: the 3D view then keeps the block,
    rather than a standing building labelled destroyed."""
    cells, size = footprint_cells(z["x"].values, z["y"].values, footprint_lonlat, crs)
    on = np.zeros(z.shape[1:], bool)
    idx = [i for i, _, _ in cells]
    on.ravel()[idx] = True
    months = [str(pd.Timestamp(t).to_period("M")) for t in z["time"].values]
    zs = smooth(z.values, on).reshape(len(months), -1)[:, idx]
    h = cell_curves(zs, months, stages)
    if stages.get("destroyed") and (h == 1).all():
        return None
    return {
        "id": pid, "cellSizeM": round(size),
        "months": months,
        "cells": [{"id": f"c{i}", "polygon": ring, "share": share} for i, ring, share in cells],
        "h": [[(v if v % 1 else int(v)) for v in np.round(row, 3).tolist()] for row in h],
    }
