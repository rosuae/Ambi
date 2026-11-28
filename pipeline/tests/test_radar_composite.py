from datetime import date

import numpy as np
import pandas as pd
import xarray as xr
from PIL import Image
from pyproj import CRS

from ambi.radar_composite import pick_windows, to_rgba, write_composite

MONTHS = [str(p) for p in pd.period_range("2021-01", "2024-12", freq="M")]
TODAY = date(2025, 6, 1)


def cube(months=MONTHS, value=-10.0):
    t = pd.PeriodIndex(months, freq="M").to_timestamp()
    return xr.DataArray(np.full((len(t), 3, 4), value), dims=("time", "y", "x"),
                        coords={"time": t, "y": [5532275.0, 5532265.0, 5532255.0],
                                "x": [304175.0, 304185.0, 304195.0, 304205.0]})


def test_unchanged_grey_loss_red_nan_transparent():
    base = np.random.default_rng(0).uniform(-20, 0, (6, 6))
    before, mid, now = base.copy(), base.copy(), base.copy()
    before[0, 0], mid[0, 0], now[0, 0] = 5.0, -25.0, -25.0  # strong return lost
    now[5, 5] = np.nan
    rgba = to_rgba(before, mid, now).astype(int)
    r, g, b, a = rgba[3, 3]
    assert max(r, g, b) - min(r, g, b) <= 1 and a == 255   # unchanged -> grey
    r, g, b, _ = rgba[0, 0]
    assert r > 200 and g < 50 and b < 50                    # loss -> red
    assert rgba[5, 5, 3] == 0                               # no data -> transparent


def test_windows_do_not_leak_across_events():
    w, m, g_stage, warn = pick_windows({"before": "2022-01", "destroyed": "2022-05"}, MONTHS, TODAY)
    assert g_stage == "destroyed" and not warn
    assert [str(p) for p in w["r"]] == ["2021-11", "2022-01"]   # ends at before
    assert [str(p) for p in w["g"]] == ["2022-05", "2022-07"]   # starts at the stage
    assert [str(p) for p in w["b"]] == ["2024-10", "2024-12"]
    # the current (partial) month is excluded from B
    w, m, *_ = pick_windows({"before": "2022-01"}, MONTHS, date(2024, 12, 10))
    assert m["b"] == "2024-11" and m["g"] == "2023-06"


def test_overlapping_windows_are_flagged():
    _, _, g_stage, warn = pick_windows({"before": "2022-01", "construction": "2024-11"}, MONTHS, TODAY)
    assert g_stage == "construction" and any("overlap" in x for x in warn)


def test_write_composite_files_and_empty_band(tmp_path):
    meta = write_composite("x", cube(), CRS.from_epsg(32637), {"before": "2022-01"}, tmp_path, TODAY, scale=2)
    assert meta["g_stage"] == "midpoint" and "magenta" not in meta["note"]
    (w, s), (e, n) = meta["boundsLonLat"]
    assert w < e and s < n and len(meta["cornersLonLat"]) == 4
    tl, tr, br, bl = meta["cornersLonLat"]
    assert tl[1] > bl[1] and tr[0] > tl[0]
    im = Image.open(tmp_path / "x_composite.png")
    assert im.size == (8, 6) and im.mode == "RGBA"
    # no data in the before window -> skipped, nothing written
    assert write_composite("y", cube(MONTHS[24:]), CRS.from_epsg(32637), {"before": "2022-01"}, tmp_path, TODAY) is None
    assert not (tmp_path / "y_composite.png").exists()
