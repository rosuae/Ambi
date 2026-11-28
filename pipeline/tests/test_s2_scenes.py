import numpy as np
import pandas as pd
import xarray as xr

from ambi.s2_scenes import pick_frames


def cube(frames):
    """frames: [(date, blue level, snow share, cloud share)] on a 10x10 box."""
    n = len(frames)
    b02 = np.zeros((n, 10, 10))
    scl = np.full((n, 10, 10), 4)
    for i, (_, blue, snow, cloud) in enumerate(frames):
        b02[i] = blue
        flat = scl[i].reshape(-1)
        flat[: int(snow * 100)] = 11
        k = int(snow * 100)
        flat[k: k + int(cloud * 100)] = 9
        b02[i].reshape(-1)[k: k + int(cloud * 100)] = 8000  # bright cloud
    t = pd.to_datetime([f[0] for f in frames])
    return xr.Dataset({"B02": (("time", "y", "x"), b02), "SCL": (("time", "y", "x"), scl)}, coords={"time": t})


def test_hazy_and_snowy_frames_are_skipped():
    normal = [(f"2024-{m:02d}-{d:02d}", 600 + 10 * m + d, 0, 0) for m in range(1, 11) for d in (5, 12, 25)]
    ds = cube(normal + [
        ("2024-03-20", 1500, 0, 0),       # haze veil, would be the only one if it were clearest
        ("2024-04-20", 500, 0, 0),        # clearer than the other April frames: the lowest haze wins
        ("2024-11-10", 650, 0, 0.04),     # 96 % clear but a small bright cloud -> hazy
        ("2024-12-10", 400, 0.03, 0),     # snow
    ])
    picks, dropped = pick_frames(ds)
    by_month = {m: str(t.date()) for m, t, _ in picks}
    assert by_month["2024-03"] == "2024-03-05"
    assert by_month["2024-04"] == "2024-04-20"
    assert "2024-11" not in by_month and "2024-12" not in by_month
    assert dropped == {"snowy": 1, "hazy": 2}
