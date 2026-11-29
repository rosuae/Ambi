import numpy as np
import shapely
import pandas as pd
import xarray as xr
from pyproj import CRS
from shapely.geometry import Polygon
from shapely.ops import transform
from pyproj import Transformer

from ambi.cell_heights import cell_curves, cells_json, footprint_cells, smooth
from ambi.height import RUBBLE, height_curve

MONTHS = [str(p) for p in pd.period_range("2021-01", "2026-06", freq="M")]
T = len(MONTHS)
M = MONTHS.index
S = {"before": "2022-01", "destroyed": "2022-03", "construction": "2025-01"}
UTM = CRS.from_epsg(32636)


def noisy(Y=6, X=8, seed=1):
    return np.random.default_rng(seed).normal(0, 1, (T, Y, X))


def heights(z, stages=S, on=None, block=None):
    on = np.ones(z.shape[1:], bool) if on is None else on
    zs = smooth(z, on).reshape(T, -1)
    return cell_curves(zs, MONTHS, stages, block)[0].reshape(z.shape)


def test_column_without_own_loss_follows_the_block():
    # block destroyed 2022-03, rising from 2025-01; no column shows a loss of its own -> every column is the block
    index = [{"month": m, "index": 0.0 if m < "2025-01" else 0.8} for m in MONTHS]
    block = height_curve(S, index, MONTHS, 0.6)
    zs = smooth(noisy(), np.ones((6, 8), bool)).reshape(T, -1)
    h, own = cell_curves(zs, MONTHS, S, block)
    assert not own.any() and np.allclose(h, np.array(block)[:, None])
    assert h[M("2022-06")].max() < 1 and h[-1].min() > h[M("2022-06")].max()  # drops, then rises


def test_noisy_flat_cells_have_no_loss_of_their_own():
    on = np.ones((6, 8), bool)
    for seed in range(5):
        assert not cell_curves(smooth(noisy(seed=seed), on).reshape(T, -1), MONTHS, S)[1].any()
        assert (heights(noisy(seed=seed), {"before": "2022-01"}) == 1).all()  # intact building: all stand


def wing(z):
    """Right wing (last 3 of 8 columns) loses its signal from 2022-03; the rest only noise."""
    z = z.copy()
    z[M("2022-03"):, :, 5:] -= 6
    return z


def test_wing_loss_drops_only_wing_cells_at_the_event():
    st = {"destroyed": "2022-03"}
    h = heights(wing(noisy()), st, block=height_curve(st, [], MONTHS, 3 / 8))  # 3 of 8 columns lost
    after = h[M("2022-06")]
    assert (after[:, 6:] < 0.2).all() and np.allclose(after[:, :4], 5 / 8)  # the rest follows the block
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


def test_clipped_shares_sum_to_footprint_area_and_keep_holes():
    xs = np.arange(5, 200, 10.0) + 500000
    ys = np.arange(195, 0, -10.0) + 5600000
    to_ll = Transformer.from_crs(UTM, "EPSG:4326", always_xy=True).transform
    hole = [(500052, 5600052), (500058, 5600052), (500058, 5600058), (500052, 5600058)]  # inside one cell
    fp_m = Polygon([(500033, 5600041), (500127, 5600047), (500121, 5600133), (500078, 5600129), (500081, 5600090),
                    (500031, 5600088)], [hole])
    cells, size = footprint_cells(xs, ys, transform(to_ll, fp_m), UTM)
    assert size == 10
    assert abs(sum(s for _, _, s in cells) - fp_m.area / 100) < 0.01 * fp_m.area / 100
    assert all(0 < s <= 1 for _, _, s in cells)
    assert any(len(parts[0]) == 2 for _, parts, _ in cells)  # the courtyard hole survives clipping
    # same squares and ids as the heatmap grid: every cell whose centre is on the footprint is there
    X, Y = np.meshgrid(xs, ys)
    centre_in = set(np.flatnonzero(shapely.contains_xy(fp_m, X, Y)))
    assert centre_in <= {i for i, _, _ in cells}


def test_cells_file_whenever_destroyed():
    xs, ys = np.arange(5, 80, 10.0) + 500000, np.arange(75, 0, -10.0) + 5600000
    to_ll = Transformer.from_crs(UTM, "EPSG:4326", always_xy=True).transform
    fp = transform(to_ll, Polygon([(500010, 5600010), (500070, 5600010), (500070, 5600070), (500010, 5600070)]))
    z = xr.DataArray(noisy(len(ys), len(xs)), dims=("time", "y", "x"),
                     coords={"time": pd.date_range("2021-01-01", periods=T, freq="MS"), "y": ys, "x": xs})
    assert cells_json("p", z, fp, UTM, {"before": "2022-01"}) is None  # intact
    flat = cells_json("p", z, fp, UTM, S)  # destroyed, but no cell shows it: every column follows the building
    assert not any(c["own"] for c in flat["cells"]) and flat["stages"][M("2022-06")] == "destroyed"
    assert all(len(set(row)) == 1 and row[0] == RUBBLE for row in flat["h"][M("2022-03"):M("2025-01")])
    out = cells_json("p", z.copy(data=wing(z.values)), fp, UTM, S)
    assert len(out["h"]) == T and len(out["h"][0]) == len(out["cells"])
    assert all(len(c["parts"][0][0]) >= 4 and c["parts"][0][0][0] == c["parts"][0][0][-1] for c in out["cells"])


def test_rebuilt_without_construction_drops_then_ramps_to_full():
    h = heights(wing(noisy()), {"destroyed": "2022-03", "rebuilt": "2024-03"})
    assert (h[M("2022-04"), :, 6:] < 0.2).all()
    wing_mean = h[M("2022-03"):M("2024-03"), :, 6:].mean(axis=(1, 2))
    assert (np.diff(wing_mean) >= -1e-9).all()
    assert (h[M("2024-03"):] == 1).all()


def test_nan_months_do_not_poison_heights():
    z = wing(noisy())
    z[M("2025-01")] = np.nan  # missing month at the construction start (the rise base)
    z[: M("2021-04"), 0, 0] = np.nan  # a cell with no data at the start
    z[M("2025-03"):, :, 5:] += 6
    h = heights(z)
    assert np.isfinite(h).all()
    assert h[-1, :, 6:].min() > 0.5  # the wing still rises


def test_over_water_only_the_bright_span_drops_the_rest_stands():
    # bridge destroyed 2022-11: one span (x 0..1) turns +6σ brighter (wreckage in the water); the block says
    # destroyed, but with follow_block=False the other columns stay at full height
    stages = {"before": "2022-01", "destroyed": "2022-11"}
    z = noisy(seed=3) * 0.3
    z[M("2022-11"):, :, :2] += 6
    on = np.ones(z.shape[1:], bool)
    zs = smooth(z, on).reshape(T, -1)
    block = height_curve(stages, [], MONTHS)
    h, own = cell_curves(zs, MONTHS, stages, block, follow_block=False)
    span = np.zeros(z.shape[1:], bool)
    span[:, 0] = True  # x=0 stays bright through the 3x3 smoothing; x=1 mixes with x=2
    assert own.reshape(z.shape[1:])[span].all() and not own.reshape(z.shape[1:])[:, 3:].any()
    assert h[-1].reshape(z.shape[1:])[span].max() == RUBBLE
    assert (h.reshape(z.shape)[:, :, 3:] == 1).all()  # standing, not following the block
    assert cell_curves(zs, MONTHS, stages, block)[0][:, ~own].min() < 1  # buildings: the same columns follow the block


def test_over_water_bright_span_rises_when_it_returns_to_the_baseline():
    # the bright wreckage is cleared and a new span built from 2025-01: |z| back to ~0 -> the column rises
    stages = {"before": "2022-01", "destroyed": "2022-11", "construction": "2025-01"}
    z = noisy(seed=3) * 0.3
    z[M("2022-11"):M("2025-01"), :, :2] += 6
    zs = smooth(z, np.ones(z.shape[1:], bool)).reshape(T, -1)
    h = cell_curves(zs, MONTHS, stages, height_curve(stages, [], MONTHS), follow_block=False)[0].reshape(z.shape)
    assert h[M("2024-06"), :, 0].max() == RUBBLE and h[-1, :, 0].min() > 0.8
