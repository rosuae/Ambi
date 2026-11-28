import numpy as np
import pandas as pd
import xarray as xr
from pyproj import CRS
from shapely.geometry import Polygon
from shapely.ops import transform
from pyproj import Transformer

from ambi.cell_heights import cell_curves, cells_json, footprint_cells, smooth

MONTHS = [str(p) for p in pd.period_range("2021-01", "2026-06", freq="M")]
T = len(MONTHS)
M = MONTHS.index
S = {"before": "2022-01", "destroyed": "2022-03", "construction": "2025-01"}
UTM = CRS.from_epsg(32636)


def noisy(Y=6, X=8, seed=1):
    return np.random.default_rng(seed).normal(0, 1, (T, Y, X))


def heights(z, stages=S, on=None):
    on = np.ones(z.shape[1:], bool) if on is None else on
    zs = smooth(z, on).reshape(T, -1)
    return cell_curves(zs, MONTHS, stages).reshape(z.shape)


def test_noisy_flat_cells_never_drop():
    for seed in range(5):
        assert (heights(noisy(seed=seed)) == 1).all()


def wing(z):
    """Right wing (last 3 of 8 columns) loses its signal from 2022-03; the rest only noise."""
    z = z.copy()
    z[M("2022-03"):, :, 5:] -= 6
    return z


def test_wing_loss_drops_only_wing_cells_at_the_event():
    h = heights(wing(noisy()), {"destroyed": "2022-03"})
    after = h[M("2022-06")]
    assert (after[:, 6:] < 0.2).all() and (after[:, :4] == 1).all()  # the 3x3 blur may touch the seam column
    assert (h[: M("2022-03")] == 1).all()
    assert (h[M("2022-03"), :, 6:] < 0.2).all()  # dated at the block's destroyed month


def test_no_future_leak():
    z = noisy()
    z2 = z.copy()
    z2[M("2024-01"):] += 9  # change only the future
    on = np.ones(z.shape[1:], bool)
    a, b = smooth(z, on), smooth(z2, on)
    assert np.allclose(a[: M("2024-01")], b[: M("2024-01")], equal_nan=True)
    # nothing before the destroyed stage depends on later data
    assert (heights(wing(z))[: M("2022-03")] == 1).all()


def test_construction_rises_monotonically_cell_by_cell():
    z = noisy() - 0
    z[M("2022-03"):] -= 6
    z[M("2025-03"):, :, :4] += 6  # left half rebuilt first, then the right half
    z[M("2025-09"):, :, 4:] += 6
    h = heights(z).reshape(T, -1)
    post = h[M("2025-01"):]
    assert (np.diff(post, axis=0) >= -1e-9).all()
    assert post.max() <= 0.95
    hh = h.reshape(z.shape)
    assert hh[M("2025-06"), :, :3].mean() > 0.7 and hh[M("2025-06"), :, 5:].mean() < 0.3


def test_clipped_shares_sum_to_footprint_area():
    xs = np.arange(5, 200, 10.0) + 500000
    ys = np.arange(195, 0, -10.0) + 5600000
    to_ll = Transformer.from_crs(UTM, "EPSG:4326", always_xy=True).transform
    fp_m = Polygon([(500033, 5600041), (500127, 5600047), (500121, 5600133), (500078, 5600129), (500081, 5600090),
                    (500031, 5600088)])
    cells, size = footprint_cells(xs, ys, transform(to_ll, fp_m), UTM)
    assert size == 10
    assert abs(sum(s for _, _, s in cells) - fp_m.area / 100) < 0.01 * fp_m.area / 100
    assert all(0 < s <= 1 for _, _, s in cells)
    z = xr.DataArray(np.zeros((3, len(ys), len(xs))), dims=("time", "y", "x"),
                     coords={"time": pd.date_range("2021-01-01", periods=3, freq="MS"), "y": ys, "x": xs})
    out = cells_json("p", z, transform(to_ll, fp_m), UTM, {})
    assert len(out["h"]) == 3 and len(out["h"][0]) == len(out["cells"]) == len(cells)
    assert out["h"][0][0] == 1


def test_no_cells_file_when_the_cells_do_not_show_the_block_destruction():
    xs, ys = np.arange(5, 80, 10.0) + 500000, np.arange(75, 0, -10.0) + 5600000
    to_ll = Transformer.from_crs(UTM, "EPSG:4326", always_xy=True).transform
    fp = transform(to_ll, Polygon([(500010, 5600010), (500070, 5600010), (500070, 5600070), (500010, 5600070)]))
    z = xr.DataArray(noisy(len(ys), len(xs)), dims=("time", "y", "x"),
                     coords={"time": pd.date_range("2021-01-01", periods=T, freq="MS"), "y": ys, "x": xs})
    assert cells_json("p", z, fp, UTM, S) is None
    assert cells_json("p", z.copy(data=wing(z.values)), fp, UTM, S) is not None
