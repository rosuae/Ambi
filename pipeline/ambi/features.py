"""From a Sentinel-1 raster chip (time, y, x in dB) to the signals the rest of the pipeline uses.

No network here. The chip comes from s1_chips.py (or from tests/synthetic.py).

Main signal = building vs. surroundings: mean backscatter on the footprint minus mean on the ring
around it, per month. Averages are taken in linear power, then converted back to dB.
"""
from __future__ import annotations

from datetime import date

import numpy as np
import pandas as pd
import xarray as xr


def db_to_lin(db):
    return np.power(10.0, db / 10.0)


def lin_to_db(lin):
    return 10.0 * np.log10(lin)


def monthly_composite(cube: xr.DataArray) -> xr.DataArray:
    """Average all scenes of a month (in linear power) to tame speckle. Dims stay (time, y, x)."""
    monthly = db_to_lin(cube).resample(time="MS").mean(skipna=True)
    return lin_to_db(monthly)


def _mask(mask) -> xr.DataArray:
    return mask if isinstance(mask, xr.DataArray) else xr.DataArray(np.asarray(mask, bool), dims=("y", "x"))


def masked_mean_db(cube: xr.DataArray, mask) -> xr.DataArray:
    """Mean over the masked pixels, per time step, averaged in linear power."""
    lin = db_to_lin(cube).where(_mask(mask))
    return lin_to_db(lin.mean(dim=("y", "x"), skipna=True))


def contrast_series(cube: xr.DataArray, footprint, ring) -> pd.Series:
    """Monthly building-minus-surroundings contrast in dB, indexed by monthly Period."""
    monthly = monthly_composite(cube)
    diff = (masked_mean_db(monthly, footprint) - masked_mean_db(monthly, ring)).to_series().dropna()
    diff.index = pd.DatetimeIndex(diff.index).to_period("M")
    diff.name = "contrast_db"
    return diff


def baseline_window(index: pd.PeriodIndex, event_date: date, months: int) -> tuple[pd.Period, pd.Period]:
    """Reference months before the event. Falls back to the first `months` months if there is no pre-event data."""
    event = pd.Period(event_date, "M")
    first = index.min()
    end = event - 1
    start = max(event - months, first)
    if end.ordinal - first.ordinal < 2:
        start, end = first, first + (months - 1)
    return start, end


def pixel_zscores(
    monthly: xr.DataArray, baseline: tuple[pd.Period, pd.Period], min_std_db: float
) -> xr.DataArray:
    """Per pixel and month: (value - baseline mean) / baseline std. <0 = signal lost, >0 = new structure."""
    base = monthly.sel(time=slice(baseline[0].start_time, baseline[1].end_time))
    mu = base.mean("time")
    sd = base.std("time").clip(min=min_std_db)
    return (monthly - mu) / sd


def damage_extent(z: xr.DataArray, footprint, after: pd.Period, z_damage: float, months: int = 6,
                  any_sign: bool = False) -> float | None:
    """Share of footprint pixels whose median z-score over the `months` from `after` is below z_damage.
    A median, not the minimum: over years of speckle almost every pixel dips below -2 once.
    any_sign (bridges, dams): |z| counts, as in change_onset (wreckage in water turns brighter)."""
    fp = _mask(footprint)
    if any_sign:
        z = -abs(z)
    post = z.sel(time=slice(after.to_timestamp(), (after + months - 1).end_time)).where(fp)
    if post.sizes.get("time", 0) == 0:
        return None
    worst = post.median("time", skipna=True)
    n = int(fp.sum())
    return round(float((worst < z_damage).sum()) / n, 3) if n else None


def change_onset(z: xr.DataArray, footprint, after: pd.Period, z_thr: float = 2.0, share: float = 0.2,
                 persist: int = 4, smooth: int = 3) -> pd.Period | None:
    """Month from `after` on with the largest jump in the share of footprint pixels beyond ±z_thr (3-month median
    per pixel): mean share of the `persist` months from it minus the `persist` months before it, among months whose
    next `persist` months all have >= `share`. Missing months break that run. Sign-agnostic on purpose: a bridge
    or dam span that falls into the water often turns brighter, not darker (wreckage forms new corner
    reflectors), so the contrast drop that marks a destroyed building can be missing. The largest jump, not the
    first: Kakhovka's road damage (2022-11) precedes the breach (2023-06)."""
    fp = _mask(footprint)
    n = int(fp.sum())
    if not n:
        return None
    zs = z.rolling(time=smooth, center=True, min_periods=1).median()
    frac = (np.abs(zs) > z_thr).where(fp).sum(("y", "x")).to_series() / n
    frac.index = pd.DatetimeIndex(frac.index).to_period("M")
    frac = frac.groupby(level=0).mean()
    frac = frac.reindex(pd.period_range(frac.index.min(), frac.index.max(), freq="M"))  # gaps -> NaN
    v, best = frac.to_numpy(float), None
    for i in range(persist, len(v) - persist + 1):
        before = v[i - persist:i]
        if frac.index[i] < after or not (v[i:i + persist] >= share).all() or np.isnan(before).all():
            continue
        jump = v[i:i + persist].mean() - np.nanmean(before)
        if best is None or jump > best[0]:
            best = (jump, frac.index[i])
    return best[1] if best else None
