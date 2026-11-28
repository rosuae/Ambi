"""Clarity score 0..1: how clearly the satellites show the building's key change (formula in README)."""
from __future__ import annotations

import numpy as np
import pandas as pd
import xarray as xr
from shapely.geometry import Polygon

from .chips import _chip_crs, masks
from .classify import combine_orbits, to_monthly

RADAR_WEIGHT = 0.6


def _score(snr: float) -> float:
    return float(1 - np.exp(-max(snr, 0.0) / 4))  # snr 4 -> 0.63, 8 -> 0.86


def _step(s: pd.Series, m: pd.Period, k: int) -> float | None:
    """Median of the k months from m minus the k months before m; None if either side has < k/2 months."""
    before, after = s[(s.index < m) & (s.index >= m - k)], s[(s.index >= m) & (s.index < m + k)]
    return float(after.median() - before.median()) if min(len(before), len(after)) >= k / 2 else None


def _noise(s: pd.Series, floor: float = 0.3) -> float:
    """Robust month-to-month noise (dB): MAD of first differences / sqrt(2)."""
    d = s.diff().dropna()
    return max(1.4826 * float(d.abs().median()) / np.sqrt(2), floor) if len(d) else floor


def radar_clarity(contrasts: dict[str, pd.Series], key_stages: dict[str, str],
                  k: int, since: pd.Period | None = None) -> tuple[float, pd.Period | None]:
    """Level change at a key-stage month (k months each side) vs the orbit's own noise; both orbits must agree.
    Returns the score and the month it refers to: the change stage with the clearest step. When the classifier
    found no change the score is 0 (a max over all months would be inflated by testing them all) and the month
    is the biggest step anywhere (from `since` on, if given), only so the optical check has somewhere to look."""
    series = {o: to_monthly(s) for o, s in contrasts.items() if s.notna().any()}
    if not series:
        return 0.0, None
    months = [pd.Period(v, "M") for st, v in key_stages.items() if st != "before"]
    if not months:
        overall = to_monthly(combine_orbits({o: contrasts[o] for o in series}))
        steps = {m: abs(v) for m in overall.index
                 if (since is None or m >= since) and (v := _step(overall, m, k)) is not None}
        return 0.0, (max(steps, key=steps.get) if steps else None)

    def at(m):
        steps = {o: v for o, s in series.items() if (v := _step(s, m, k)) is not None}
        if not steps:
            return 0.0
        snr = {o: abs(v) / _noise(series[o]) for o, v in steps.items()}
        if len(steps) == 1:
            agree = 0.75
        else:  # both orbits must step the same way above their noise; a weak or opposite one counts as disagreement
            agree = 1.0 if all(x > 1 for x in snr.values()) and len({np.sign(v) for v in steps.values()}) == 1 else 0.5
        return float(np.mean([_score(x) for x in snr.values()])) * agree

    best = max(months, key=at)
    return round(at(best), 3), best


def optical_clarity(ds: xr.Dataset, picks: list, footprint_ll: Polygon, m: pd.Period | None, window: int = 12,
                    n: int = 3) -> float:
    """Footprint-minus-box colour (B04/B03/B02 reflectance) in the n clean frames before month m vs the n after
    it (month m itself skipped), relative to the frame-to-frame noise of that colour."""
    if not picks or m is None:
        return 0.0
    rgb = ds[["B04", "B03", "B02"]].isel(time=[i for _, i, _ in picks]).to_array("band").astype(float) / 10_000
    rgb = rgb.where(rgb > 0)
    inside, _ = masks(rgb, footprint_ll, _chip_crs(ds), 0)
    if not inside.any():
        return 0.0
    vals = rgb.values  # band, time, y, x
    with np.errstate(all="ignore"):
        f = pd.DataFrame((np.nanmean(vals[:, :, inside], -1) - np.nanmean(vals, (-1, -2))).T,
                         index=pd.PeriodIndex([p for p, _, _ in picks], freq="M")).dropna()
    before = f[(f.index < m) & (f.index >= m - window)].tail(n)
    after = f[(f.index > m) & (f.index <= m + window)].head(n)
    if before.empty or after.empty:
        return 0.0
    d = float(np.linalg.norm(after.median() - before.median()))
    # frame-to-frame noise (like radar _noise): a real change happens once, so it barely moves this
    noise = max(1.4826 * float(np.linalg.norm(f.diff().dropna().abs().median())) / np.sqrt(2), 0.005)
    return round(_score(d / noise), 3)


def clarity(radar: float, optical: float, month: pd.Period | None) -> dict:
    return {"radar": radar, "optical": optical,
            "overall": round(RADAR_WEIGHT * radar + (1 - RADAR_WEIGHT) * optical, 3),
            "month": str(month) if month is not None else None}
