"""Synthetic Sentinel-1 chips: a footprint block in a 10x10 grid of 10 m pixels, the rest is the ring.

Each scenario is a function month_index -> contrast (dB above surroundings), modelled on the
team's first real curves (e.g. +15 dB step for a new metal roof in Sep 2023).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import xarray as xr

START = "2020-01-01"
N_MONTHS = 83  # Jan 2020 .. Nov 2026
SNAPSHOT = "2026-11-28"


def month_of(label: str) -> int:
    """Month index of 'YYYY-MM' counted from START."""
    return pd.Period(label, "M").ordinal - pd.Period(START, "M").ordinal


def make_cube(contrast_fn, *, size=10, fp=4, scenes_per_month=3, noise_db=1.0, ring_level=-12.0, seed=0):
    rng = np.random.default_rng(seed)
    month_starts = pd.date_range(START, periods=N_MONTHS, freq="MS").repeat(scenes_per_month)
    offsets_days = np.tile([2 + 10 * i for i in range(scenes_per_month)], N_MONTHS)
    times = month_starts + pd.to_timedelta(offsets_days, unit="D")

    footprint = np.zeros((size, size), bool)
    a = (size - fp) // 2
    footprint[a : a + fp, a : a + fp] = True
    ring = ~footprint

    data = np.empty((len(times), size, size))
    for t, ts in enumerate(times):
        m = (ts.year - 2020) * 12 + ts.month - 1
        frame = np.full((size, size), ring_level)
        frame[footprint] += contrast_fn(m)
        data[t] = frame + rng.normal(0, noise_db, (size, size))
    cube = xr.DataArray(data, dims=("time", "y", "x"), coords={"time": times})
    return cube, footprint, ring


# ---------- scenarios (contrast in dB per month index) ----------

def intact(m):
    return 4.0


def destroyed_then_rebuilt(m):
    """+6 dB building, collapses Mar 2022, slow rebuild through 2024, stable new level from 2025."""
    if m < month_of("2022-03"):
        return 6.0
    if m < month_of("2024-01"):
        return -1.0
    if m < month_of("2025-01"):
        return -1.0 + 8.0 * (m - month_of("2024-01")) / 12
    return 7.0


def new_roof_step(m):
    """Like the team's building 1: no visible drop, +15 dB jump in Sep 2023, stays."""
    return -2.0 if m < month_of("2023-09") else 13.0


def stalled(m):
    """Collapses Mar 2022 and nothing happens afterwards."""
    return 6.0 if m < month_of("2022-03") else -1.0


def active_construction(m):
    """Like the team's building 2: flat after the event, rising noisily from Sep 2025, not yet stable."""
    if m < month_of("2025-09"):
        return -2.0
    return -2.0 + 6.0 * min(1.0, (m - month_of("2025-09")) / 6) + 3.0 * np.sin(m)
