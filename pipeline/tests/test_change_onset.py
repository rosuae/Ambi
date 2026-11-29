import numpy as np
import pandas as pd
import xarray as xr

from ambi.features import change_onset, pixel_zscores


def test_change_onset_dates_a_brightening_collapse():
    """Half the deck turns 8 dB brighter from 2022-11 (wreckage in the water): found, though nothing got darker."""
    rng = np.random.default_rng(0)
    t = pd.date_range("2020-01-01", "2024-12-01", freq="MS")
    v = rng.normal(-8, 0.8, (len(t), 6, 6))
    fp = np.zeros((6, 6), bool)
    fp[:, 2:4] = True
    v[t >= "2022-11-01", :3, 2:4] += 8
    cube = xr.DataArray(v, dims=("time", "y", "x"), coords={"time": t})
    z = pixel_zscores(cube, (pd.Period("2021-02", "M"), pd.Period("2022-01", "M")), 1.0)
    assert change_onset(z, fp, pd.Period("2022-02", "M")) == pd.Period("2022-11", "M")
    assert change_onset(z, fp, pd.Period("2022-02", "M"), share=0.6) is None


def _bridge(t, starts):
    """6x6 chip, 2-column footprint; from each (month, rows) the rows of the footprint turn 8 dB brighter."""
    rng = np.random.default_rng(0)
    v = rng.normal(-8, 0.8, (len(t), 6, 6))
    for month, rows in starts:
        v[t >= month, rows, 2:4] += 8
    fp = np.zeros((6, 6), bool)
    fp[:, 2:4] = True
    return xr.DataArray(v, dims=("time", "y", "x"), coords={"time": t}), fp


def test_change_onset_takes_the_largest_change_not_the_first():
    t = pd.date_range("2020-01-01", "2024-12-01", freq="MS")
    cube, fp = _bridge(t, [("2022-11-01", slice(0, 2)), ("2023-06-01", slice(2, 6))])  # small, then the breach
    z = pixel_zscores(cube, (pd.Period("2021-02", "M"), pd.Period("2022-01", "M")), 1.0)
    assert change_onset(z, fp, pd.Period("2022-02", "M")) == pd.Period("2023-06", "M")


def test_change_onset_missing_month_breaks_the_run():
    t = pd.date_range("2020-01-01", "2024-12-01", freq="MS")
    cube, fp = _bridge(t, [("2022-11-01", slice(0, 6))])
    cube = cube.sel(time=cube.time != np.datetime64("2022-12-01"))  # no scenes that month
    z = pixel_zscores(cube, (pd.Period("2021-02", "M"), pd.Period("2022-01", "M")), 1.0)
    assert change_onset(z, fp, pd.Period("2022-02", "M")) == pd.Period("2023-01", "M")


def test_onset_drives_the_verdict_when_the_contrast_shows_no_drop():
    """Bridge: the contrast rises a little (wreckage) instead of dropping; the per-orbit onsets date the destruction,
    and stages, evidence, damage and orbit all follow from it (no stage patched in afterwards)."""
    from datetime import date

    from ambi.classify import build_project
    from ambi.config import load_config
    from ambi.models import ProjectMeta

    cfg, idx = load_config("ukraine"), pd.period_range("2020-01", "2026-10", freq="M")
    rng = np.random.default_rng(7)
    up = np.where(idx < pd.Period("2022-11", "M"), 2.0, 3.0)
    contrasts = {o: pd.Series(up + rng.normal(0, 0.3, len(idx)), index=idx) for o in ("asc", "desc")}
    meta = ProjectMeta("b", "manual", "B", "UA", "Kherson", "bridge", 0.0, 0.0, None, None, "-")
    onsets = {"asc": pd.Period("2022-11", "M"), "desc": pd.Period("2022-08", "M")}
    no_onset = build_project(meta, contrasts, 300, cfg, date(2026, 11, 1))[0]
    assert "destroyed" not in no_onset.key_stages

    p, c, _ = build_project(meta, contrasts, 300, cfg, date(2026, 11, 1), onsets=onsets)
    assert p.key_stages["destroyed"] == "2022-08" and p.orbit == "desc"  # the orbit that saw it first
    assert c.ref_from == pd.Period("2022-08", "M") and p.destroyed_window is not None
    assert p.state == "none"  # destroyed, no reconstruction activity: 'none' is the honest state here
    assert all(e.result == "confirms" for e in p.evidence), p.evidence
    assert p.damage is not None and p.damage.both_orbits is True


def test_damage_extent_any_sign_counts_bright_wreckage():
    from ambi.features import damage_extent

    t = pd.date_range("2020-01-01", "2024-12-01", freq="MS")
    cube, fp = _bridge(t, [("2022-11-01", slice(0, 3))])  # half the deck brighter
    z = pixel_zscores(cube, (pd.Period("2021-02", "M"), pd.Period("2022-01", "M")), 1.0)
    assert damage_extent(z, fp, pd.Period("2022-11", "M"), -2.0) == 0.0
    assert damage_extent(z, fp, pd.Period("2022-11", "M"), -2.0, any_sign=True) == 0.5
