import pandas as pd

from ambi.features import baseline_window, contrast_series, damage_extent, monthly_composite, pixel_zscores
from tests.synthetic import N_MONTHS, destroyed_then_rebuilt, intact, make_cube


def test_monthly_composite_one_step_per_month():
    cube, _, _ = make_cube(intact)
    monthly = monthly_composite(cube)
    assert monthly.sizes["time"] == N_MONTHS


def test_contrast_recovers_building_vs_surroundings():
    cube, fp, ring = make_cube(intact)
    s = contrast_series(cube, fp, ring)
    assert isinstance(s.index, pd.PeriodIndex)
    assert abs(s.median() - 4.0) < 0.7


def test_baseline_is_the_year_before_the_event():
    idx = pd.period_range("2020-01", "2026-11", freq="M")
    start, end = baseline_window(idx, pd.Timestamp("2022-02-24").date(), 12)
    assert (str(start), str(end)) == ("2021-02", "2022-01")


def test_baseline_falls_back_without_pre_event_data():
    idx = pd.period_range("2023-01", "2026-11", freq="M")
    start, end = baseline_window(idx, pd.Timestamp("2022-02-24").date(), 12)
    assert (str(start), str(end)) == ("2023-01", "2023-12")


def test_pixel_zscores_flag_collapsed_footprint():
    cube, fp, ring = make_cube(destroyed_then_rebuilt)
    monthly = monthly_composite(cube)
    base = (pd.Period("2021-02", "M"), pd.Period("2022-01", "M"))
    z = pixel_zscores(monthly, base, min_std_db=1.0)
    extent = damage_extent(z, fp, pd.Period("2022-03", "M"), z_damage=-2.0)
    assert extent is not None and extent > 0.8
    ring_extent = damage_extent(z, ring, pd.Period("2022-03", "M"), z_damage=-2.0)
    assert ring_extent < 0.3
