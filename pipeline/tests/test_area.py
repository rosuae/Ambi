from datetime import date

import numpy as np
import pandas as pd
import pytest
import xarray as xr
from pyproj import CRS

from ambi.area import scan


def district(seed):
    """40x40 px district: block A collapses 2022-05 and is rebuilt 2024-06, block B collapses 2022-08 and stays down."""
    rng = np.random.default_rng(seed)
    T, H, W = 83, 40, 40
    t = pd.date_range("2020-01-01", periods=T, freq="MS")
    d = rng.normal(-10, 1.0, (T, H, W))
    m = lambda s: pd.Period(s, "M").ordinal - pd.Period("2020-01", "M").ordinal  # noqa: E731
    d[m("2022-05"):, 5:12, 5:12] -= 6
    d[m("2024-06"):, 5:12, 5:12] += 6
    d[m("2022-08"):, 25:31, 20:26] -= 6
    coords = {"time": t, "x": 500000 + np.arange(W) * 10, "y": 5540000 - np.arange(H) * 10}
    return xr.DataArray(d, dims=("time", "y", "x"), coords=coords)


@pytest.mark.parametrize("seed", [0, 1, 2])
def test_district_scan_finds_loss_and_recovery(seed):
    clusters, *_ = scan(district(seed), CRS.from_epsg(32637), date(2022, 2, 24))
    assert len(clusters) == 2, "no false clusters from noise"
    rebuilt, stalled = clusters
    assert (rebuilt.loss_month, rebuilt.recovery_month) == ("2022-05", "2024-06")
    assert rebuilt.recovered_share > 0.9
    assert stalled.loss_month == "2022-08" and stalled.recovery_month is None
