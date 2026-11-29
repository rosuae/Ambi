"""Per-cell 0..1 building height for the 3D view (optional asset `data/cells/<id>.json`).

The building is drawn as one column per Sentinel-1 grid cell on the footprint, so a lost wing drops while the
rest stands. Per-pixel radar is noisy, so each column follows the same stage-like rule as the block
(height.py), on a smoothed signal:
- smoothing: 3x3 spatial mean over footprint cells, then a trailing (past-only) rolling median over WINDOW months;
- a column drops (to RUBBLE) only if its smoothed z stays below Z_LOSS for RUN consecutive months while the
  project is in its 'destroyed' stage; runs starting within SYNC months of the stage are dated at the stage
  month (the block's step detection back-dates the same way), later runs at their own start;
- columns without their own clear loss follow the building (height.py: the block's h and stage per month), so
  they drop with a destroyed building and rise with its construction (cells file whenever there is a
  'destroyed' stage);
- columns with their own loss rise monotonically from 'construction' (running max of the recovery towards the
  pre-event level z = 0, capped below full height until 'rebuilt').
Each cell carries `own` (true: its own curve); the frontend labels the other columns with the building's stage.
Bridges and dams (follow_block=False, cells file `followBlock: false`): a loss is |z| beyond |Z_LOSS| starting within
SYNC months of 'destroyed' (wreckage in water turns brighter; later changes such as water level are ignored), and
columns without their own loss stay standing as 'before'.
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
import xarray as xr
from pyproj import CRS
from shapely.geometry import Polygon

from .export import cell_polygons
from .height import CAP, RUBBLE, _n, height_curve, stage_at

WINDOW = 4  # months, trailing median
Z_LOSS = -2.0
RUN = 3  # consecutive months below Z_LOSS
SYNC = 6  # months after 'destroyed' in which a loss run counts as that event
MIN_SHARE = 0.02  # ignore slivers of a cell on the footprint edge


def footprint_cells(xs: np.ndarray, ys: np.ndarray, footprint_lonlat: Polygon, crs: CRS):
    """Grid cells (same squares and row-major ids as the heatmap grid, export.cell_polygons) with at least
    MIN_SHARE of their area on the footprint: (flat index, parts clipped to the footprint as GeoJSON
    MultiPolygon coordinates with holes, share inside). Every cell whose centre is on the footprint qualifies,
    plus edge cells; all of them are in the grid file (footprint + ring), so ids match."""
    cell = abs(float(xs[1] - xs[0])) if len(xs) > 1 else 10.0
    out = []
    for i, ring in enumerate(cell_polygons(xs, ys, crs, cell)):
        sq = Polygon(ring)
        part = sq.intersection(footprint_lonlat)
        share = part.area / sq.area  # lon/lat area ratio == metric ratio at 10 m scale
        if share < MIN_SHARE:
            continue
        polys = [g for g in getattr(part, "geoms", [part]) if isinstance(g, Polygon) and g.area > 0]
        parts = [[[[round(a, 7), round(b, 7)] for a, b in r.coords] for r in (p.exterior, *p.interiors)] for p in polys]
        out.append((i, parts, round(share, 3)))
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


def cell_curves(zs: np.ndarray, months: list[str], stages: dict,
                block: list[float] | None = None, follow_block: bool = True) -> tuple[np.ndarray, np.ndarray]:
    """zs [T, C] smoothed z per month and cell -> (h [T, C] in 0..1, own [C]: the column has its own loss).
    block: the building's height at each of `months` (height.height_curve; default: without a radar index).
    follow_block=False (bridges, dams): a loss is |z| beyond |Z_LOSS| (wreckage in water turns brighter) and
    columns without their own loss stay standing instead of following the block."""
    T, C = zs.shape
    h = np.ones((T, C))
    zs = pd.DataFrame(zs).ffill().fillna(0).to_numpy()  # missing months: last value; none yet: baseline
    if not follow_block:
        zs = -np.abs(zs)  # over water: distance from the baseline either way is the loss, and recovery back to 0
    destroyed, construction, rebuilt = stages.get("destroyed"), stages.get("construction"), stages.get("rebuilt")
    if not destroyed:
        return h, np.zeros(C, bool)  # never collapses without a detected destruction (same as the block)
    blk = np.asarray(block if block is not None else height_curve(stages, [], months), float)[:, None]
    n = np.array([_n(m) for m in months])
    d = _n(destroyed)
    start = construction if construction is not None else (destroyed if rebuilt else None)
    # losses count until rebuilding starts (or until 'rebuilt' when no construction month is known)
    end = _n(construction) if construction else (_n(rebuilt) if rebuilt else 10**9)
    low = np.full(C, np.inf)  # month number each cell drops at (inf: never)
    level = RUBBLE
    for c in range(C):
        run = 0
        for t in range(T):
            run = run + 1 if n[t] >= d and zs[t, c] < Z_LOSS else 0
            first = n[t] - RUN + 1
            if run == RUN and first < end and (follow_block or first <= d + SYNC):  # over water: only the event
                low[c] = d if first <= d + SYNC else first
                break
    s0 = int(np.searchsorted(n, _n(start))) if start else T
    base = zs[min(s0, T - 1)] if start else np.zeros(C)
    span = np.maximum(-base, -Z_LOSS)  # rubble depth, at least |Z_LOSS|
    env = np.zeros(C)
    for t in range(T):
        dropped = n[t] >= low
        if rebuilt and months[t] >= rebuilt:
            h[t] = 1
            continue
        if start and t >= s0:
            prog = np.clip((zs[t] - base) / span, 0, 1)
            env = np.maximum(env, prog)
            rise = level + np.maximum(0, CAP - level) * env
            if rebuilt:
                rise = np.maximum(rise, level + (1 - level) * (n[t] - _n(start)) / max(1, _n(rebuilt) - _n(start)))
            h[t] = np.where(dropped, rise, 1)
        else:
            h[t] = np.where(dropped, level, 1)
    own = np.isfinite(low)
    if follow_block:
        h[:, ~own] = blk  # no loss of its own: the column is the building
    return h, own


def cells_json(pid: str, z: xr.DataArray, footprint_lonlat: Polygon, crs: CRS, stages: dict,
               index: list[dict] | None = None, extent_share: float | None = None,
               follow_block: bool = True) -> dict | None:
    """z: per-pixel monthly z-scores (time, y, x) of the main orbit, the same as the heatmap grid.
    index, extent_share: as for the building's heightProfile (registry), which columns without their own loss
    follow. None without a 'destroyed' stage: the 3D view then keeps the single block."""
    if not stages.get("destroyed"):
        return None
    cells, size = footprint_cells(z["x"].values, z["y"].values, footprint_lonlat, crs)
    on = np.zeros(z.shape[1:], bool)
    idx = [i for i, _, _ in cells]
    on.ravel()[idx] = True
    months = [str(pd.Timestamp(t).to_period("M")) for t in z["time"].values]
    zs = smooth(z.values, on).reshape(len(months), -1)[:, idx]
    h, own = cell_curves(zs, months, stages, height_curve(stages, index or [], months, extent_share), follow_block)
    assert np.isfinite(h).all(), pid
    return {
        "id": pid, "cellSizeM": round(size),
        **({} if follow_block else {"followBlock": False}),  # columns without own loss stand ('before')
        "months": months,
        "stages": [stage_at(stages, m) for m in months],  # the building's stage, for columns without own loss
        "cells": [{"id": f"c{i}", "parts": parts, "share": share, "own": bool(o)}
                  for (i, parts, share), o in zip(cells, own)],
        "h": [[(v if v % 1 else int(v)) for v in np.round(row, 3).tolist()] for row in h],
    }
