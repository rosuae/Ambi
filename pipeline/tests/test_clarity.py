import numpy as np
import pandas as pd
import xarray as xr
from pyproj import Transformer
from shapely.geometry import box

from ambi.clarity import clarity, optical_clarity, radar_clarity

IDX = pd.period_range("2020-01", "2026-10", freq="M")
STAGES = {"before": "2022-01", "destroyed": "2022-03"}


def series(shift, seed):
    v = np.random.default_rng(seed).normal(0, 0.5, len(IDX)) + np.where(IDX >= pd.Period("2022-03", "M"), shift, 0)
    return pd.Series(v, index=IDX)


def test_radar_clear_step_in_both_orbits_beats_disagreement_and_noise():
    agree, _ = radar_clarity({"asc": series(-6, 1), "desc": series(-6, 2)}, STAGES, 8)
    disagree, _ = radar_clarity({"asc": series(-6, 1), "desc": series(6, 2)}, STAGES, 8)
    one, _ = radar_clarity({"asc": series(-6, 1)}, STAGES, 8)
    noise, _ = radar_clarity({"asc": series(0, 1), "desc": series(0, 2)}, {"before": "2022-01"}, 8)
    assert agree > 0.9 and agree > one > disagree
    assert noise < 0.3


def test_optical_sees_a_footprint_that_changes_colour():
    # 20 x 20 px box (10 m) in UTM 36N, footprint = the 6 x 6 px centre
    xs, ys = 300_005 + 10 * np.arange(20), 5_600_195 - 10 * np.arange(20)
    t = pd.date_range("2021-01-01", periods=36, freq="MS") + pd.Timedelta(days=9)
    rng = np.random.default_rng(0)
    bands = rng.normal(800, 20, (36, 20, 20))
    after = np.asarray(t >= pd.Timestamp("2022-03-01"))
    to_ll = Transformer.from_crs("EPSG:32636", "EPSG:4326", always_xy=True)
    fp = box(*to_ll.transform(xs[7] - 5, ys[12] - 5), *to_ll.transform(xs[12] + 5, ys[7] + 5))

    def cube(change):
        b = bands.copy()
        b[np.ix_(after, range(7, 13), range(7, 13))] += change
        return xr.Dataset({k: (("time", "y", "x"), b) for k in ("B02", "B03", "B04")}
                          | {"SCL": (("time", "y", "x"), np.full((36, 20, 20), 4)),
                             "crs": ((), 0, {"epsg_code": "EPSG:32636"})},
                          coords={"time": t, "x": xs, "y": ys})

    m = pd.Period("2022-03", "M")
    assert optical_clarity(cube(-500), fp, m) > 0.9  # roof gone: footprint much darker
    assert optical_clarity(cube(0), fp, m) < 0.5
    assert clarity(1.0, 0.0)["overall"] == 0.6
