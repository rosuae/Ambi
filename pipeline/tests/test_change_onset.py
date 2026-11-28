import numpy as np
import pandas as pd
import xarray as xr

from ambi.features import change_onset, pixel_zscores


def test_change_onset_dates_a_brightening_collapse():
    """Half the deck turns 8 dB brighter from 2022-11 (wreckage in the water): found, though nothing got darker."""
    rng = np.random.default_rng(0)
    t = pd.date_range("2020-01-01", "2024-12-01", freq="MS")
    v = rng.normal(-8, 0.8, (len(t), 6, 6))
    fp = np.zeros((6, 6), bool)
    fp[:, 2:4] = True
    v[t >= "2022-11-01", :3, 2:4] += 8
    cube = xr.DataArray(v, dims=("time", "y", "x"), coords={"time": t})
    z = pixel_zscores(cube, (pd.Period("2021-02", "M"), pd.Period("2022-01", "M")), 1.0)
    assert change_onset(z, fp, pd.Period("2022-02", "M")) == pd.Period("2022-11", "M")
    assert change_onset(z, fp, pd.Period("2022-02", "M"), share=0.6) is None
