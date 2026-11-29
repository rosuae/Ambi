import numpy as np
import pandas as pd
import xarray as xr
from pyproj import Transformer
from shapely.geometry import box

from ambi.clarity import clarity, footprint_colour, optical_clarity, optical_rebuild, radar_clarity
from ambi.s2_scenes import pick_frames

IDX = pd.period_range("2020-01", "2026-10", freq="M")
STAGES = {"before": "2022-01", "destroyed": "2022-03"}


def series(shift, seed, sd=0.5):
    v = np.random.default_rng(seed).normal(0, sd, len(IDX)) + np.where(IDX >= pd.Period("2022-03", "M"), shift, 0)
    return pd.Series(v, index=IDX)


def test_radar_clear_step_in_both_orbits_beats_one_orbit_and_disagreement():
    agree, m = radar_clarity({"asc": series(-6, 1), "desc": series(-6, 2)}, STAGES, 8)
    disagree, _ = radar_clarity({"asc": series(-6, 1), "desc": series(6, 2)}, STAGES, 8)
    weak_other, _ = radar_clarity({"asc": series(-6, 1), "desc": series(0.3, 2)}, STAGES, 8)
    one, _ = radar_clarity({"asc": series(-6, 1)}, STAGES, 8)
    assert agree > 0.9 and agree > one > disagree
    assert one > weak_other  # a weak second orbit must not beat a missing one
    assert str(m) == "2022-03"


def test_radar_stable_noisy_building_scores_low_and_empty_series_do_not_crash():
    score, _ = radar_clarity({"asc": series(0, 1, sd=2), "desc": series(0, 2, sd=2)}, {"before": "2022-01"}, 8)
    assert score < 0.1
    empty = pd.Series([np.nan] * 3, index=IDX[:3])
    assert radar_clarity({"asc": empty}, STAGES, 8) == (0.0, None)
    assert radar_clarity({}, STAGES, 8) == (0.0, None)


# 20 x 20 px box (10 m) in UTM 36N, footprint = the 6 x 6 px centre; one frame a month, 2021-01..2023-12
XS, YS = 300_005 + 10 * np.arange(20), 5_600_195 - 10 * np.arange(20)
T = pd.date_range("2021-01-01", periods=36, freq="MS") + pd.Timedelta(days=9)
_ll = Transformer.from_crs("EPSG:32636", "EPSG:4326", always_xy=True)
FP = box(*_ll.transform(XS[7] - 5, YS[12] - 5), *_ll.transform(XS[12] + 5, YS[7] + 5))
M = pd.Period("2022-07", "M")  # half-way through the series


def roof_cube(change):
    b = np.random.default_rng(0).normal(800, 20, (36, 20, 20))
    b[np.ix_(np.asarray(T >= M.start_time), range(7, 13), range(7, 13))] += change
    return xr.Dataset({k: (("time", "y", "x"), b) for k in ("B02", "B03", "B04")}
                      | {"SCL": (("time", "y", "x"), np.full((36, 20, 20), 4)),
                         "crs": ((), 0, {"epsg_code": "EPSG:32636"})},
                      coords={"time": T, "x": XS, "y": YS})


def test_optical_half_way_roof_loss_scores_high():
    ds = roof_cube(-300)  # roof gone half-way through: the change must not count as noise
    picks, _ = pick_frames(ds)
    assert optical_clarity(footprint_colour(ds, picks, FP), M) > 0.8
    still = roof_cube(0)
    assert optical_clarity(footprint_colour(still, pick_frames(still)[0], FP), M) < 0.5
    assert optical_clarity(footprint_colour(ds, picks, FP), None) == 0.0
    assert clarity(1.0, 0.0, M) == {"radar": 1.0, "optical": 0.0, "overall": 0.6, "month": "2022-07"}



def test_post_war_photo_change_found_when_radar_month_is_pre_war():
    from ambi.real import showcase_reason

    # radar: a big pre-war wiggle (2021-05) and a smaller step at M (2022-07); photos: roof lost at M
    t = pd.PeriodIndex(T, freq="M")
    s = pd.Series(np.random.default_rng(3).normal(0, 0.3, 36) + np.where(t >= M, 2.0, 0)
                  + np.where((t >= pd.Period("2021-05", "M")) & (t < pd.Period("2021-09", "M")), -6.0, 0), index=t)
    ds = roof_cube(-300)
    picks, _ = pick_frames(ds)
    _, anywhere = radar_clarity({"asc": s}, {}, 8)
    assert anywhere < pd.Period("2022-02", "M")  # unrestricted pick lands before the event
    pre = clarity(0.0, optical_clarity(footprint_colour(ds, picks, FP), anywhere), anywhere)
    assert showcase_reason({}, pre, "2022-02", 0.5) is None
    score, month = radar_clarity({"asc": s}, {}, 8, since=pd.Period("2022-02", "M"))
    assert score == 0.0 and abs((month - M).n) <= 1
    post = clarity(0.0, optical_clarity(footprint_colour(ds, picks, FP), month), month)
    assert showcase_reason({"destroyed": "2021-05"}, post, "2022-02", 0.5) == f"photo change {month} (inspector case)"


def colours(new_from: str | None, seed=0, sd=0.004):
    """Footprint colour per frame: noise around the wreck, plus a lasting shift from new_from (a new structure)."""
    v = np.random.default_rng(seed).normal(0, sd, (len(IDX), 3))
    if new_from:
        v[IDX >= pd.Period(new_from, "M")] += 0.08
    return pd.DataFrame(v, index=IDX)


def test_optical_rebuild_fires_on_a_lasting_new_look_after_destruction():
    got = optical_rebuild(colours("2024-06"), "2022-03", "2022-02", 7.0, 6)
    assert got["rebuiltFrom"] == "2024-06" and got["score"] > 0.8


def test_optical_rebuild_ignores_noise_short_blips_and_the_destruction_itself():
    f = colours(None)
    f.loc[pd.Period("2024-06", "M"):pd.Period("2024-09", "M")] += 0.08  # 4 frames, shorter than the 6 required
    assert optical_rebuild(f, "2022-03", "2022-02", 7.0, 6) is None
    # a lasting change right at the destruction (collapse, then clearing) is the wreck, not a rebuild
    assert optical_rebuild(colours("2022-04"), "2022-03", "2022-02", 7.0, 6) is None
    assert optical_rebuild(colours("2024-06"), None, "2022-02", 7.0, 6) is None  # no radar destruction
    assert optical_rebuild(colours("2024-06"), "2021-05", "2022-02", 7.0, 6) is None  # pre-event stage
