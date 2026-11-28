import numpy as np
import pandas as pd
import xarray as xr
from PIL import Image
from pyproj import CRS

from ambi.radar_composite import pick_months, to_rgb, write_composite


def test_unchanged_grey_loss_red():
    rng = np.random.default_rng(0)
    base = rng.uniform(-20, 0, (6, 6))
    before, mid, now = base.copy(), base.copy(), base.copy()
    before[0, 0], mid[0, 0], now[0, 0] = 5.0, -25.0, -25.0  # strong return lost
    rgb = to_rgb(before, mid, now).astype(int)
    r, g, b = rgb[3, 3]
    assert max(r, g, b) - min(r, g, b) <= 1           # unchanged -> grey
    r, g, b = rgb[0, 0]
    assert r > 200 and g < 50 and b < 50                # loss -> red


def test_pick_months_and_files(tmp_path):
    months = pd.date_range("2021-01-01", "2024-12-01", freq="MS")
    db = xr.DataArray(np.full((len(months), 3, 4), -10.0), dims=("time", "y", "x"),
                      coords={"time": months, "y": [5532275.0, 5532265.0, 5532255.0], "x": [304175.0, 304185.0, 304195.0, 304205.0]})
    assert pick_months({"before": "2022-01", "destroyed": "2022-05"}, [str(m)[:7] for m in months]) == \
        {"r": "2022-01", "g": "2022-05", "b": "2024-12"}
    meta = write_composite("x", db, CRS.from_epsg(32637), {"before": "2022-01"}, tmp_path, scale=2)
    assert meta["months"]["g"] == "2023-06"            # midpoint when no destroyed/construction stage
    (w, s), (e, n) = meta["boundsLonLat"]
    assert w < e and s < n
    assert Image.open(tmp_path / "x_composite.png").size == (8, 6)
