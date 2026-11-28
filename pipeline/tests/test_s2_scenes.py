import numpy as np
import pandas as pd
import xarray as xr

from ambi.s2_scenes import pick_frames


def cube(frames):
    """frames: [(date, blue level, snow share, cloud share)] on a 10x10 box; blue level None = no valid pixels."""
    n = len(frames)
    b02 = np.zeros((n, 10, 10))
    scl = np.full((n, 10, 10), 4)
    for i, (_, blue, snow, cloud) in enumerate(frames):
        b02[i] = blue or 0
        k, c = int(snow * 100), int(cloud * 100)
        scl[i].reshape(-1)[:k] = 11
        scl[i].reshape(-1)[k: k + c] = 9
        b02[i].reshape(-1)[k: k + c] = 8000  # bright cloud
    t = pd.to_datetime([f[0] for f in frames])
    return xr.Dataset({"B02": (("time", "y", "x"), b02), "SCL": (("time", "y", "x"), scl)}, coords={"time": t})


def by_month(ds):
    picks, dropped = pick_frames(ds)
    return {m: str(pd.Timestamp(ds["time"].values[i]).date()) for m, i, _ in picks}, dropped


NORMAL = [(f"2024-{m:02d}-{d:02d}", 600 + 10 * m + d, 0, 0) for m in range(1, 11) for d in (5, 12, 25)]


def test_hazy_snowy_and_empty_frames_are_skipped():
    months, dropped = by_month(cube(NORMAL + [
        ("2024-03-20", 1500, 0, 0),       # haze veil
        ("2024-04-20", 500, 0, 0),        # clearer than the other April frames: the lowest haze wins
        ("2024-11-10", 650, 0, 0.04),     # 96 % clear but a small bright cloud -> hazy
        ("2024-12-10", 400, 0.03, 0),     # snow
        ("2025-01-10", None, 0, 0),       # no valid blue pixels
    ]))
    assert months["2024-03"] == "2024-03-05"
    assert months["2024-04"] == "2024-04-20"
    assert not {"2024-11", "2024-12", "2025-01"} & set(months)
    assert dropped == {"snowy": 1, "hazy": 2}


def test_lasting_brightness_step_keeps_the_frames_after_it():
    after = [(f"2025-{m:02d}-{d:02d}", 1100 + d, 0, 0) for m in range(1, 11) for d in (5, 12, 25)]  # new bright roof
    months, dropped = by_month(cube(NORMAL + after))
    assert all(f"2025-{m:02d}" in months for m in range(1, 11))
    assert dropped["hazy"] == 0


def test_duplicate_timestamps_do_not_break_the_pick():
    months, _ = by_month(cube(NORMAL + [("2024-05-12", 400, 0, 0), ("2024-05-12", 900, 0, 0)]))
    assert months["2024-05"] == "2024-05-12"
