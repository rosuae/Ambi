"""Read a downloaded Sentinel-1 chip (netCDF from openEO) and build footprint/ring masks on its grid."""
from __future__ import annotations

from pathlib import Path

import numpy as np
import shapely
import xarray as xr
from pyproj import CRS, Transformer
from shapely.geometry import Polygon
from shapely.ops import transform


def load_chip(path: Path, band: str = "VV") -> tuple[xr.DataArray, CRS]:
    """Returns (time, y, x) backscatter in dB and the chip's CRS."""
    ds = xr.open_dataset(path)
    if "t" in ds.dims:
        ds = ds.rename({"t": "time"})
    lin = ds[band].transpose("time", "y", "x")
    db = 10.0 * np.log10(lin.where(lin > 0))
    return db, _chip_crs(ds)


def _chip_crs(ds: xr.Dataset) -> CRS:
    for var in ("crs", "spatial_ref"):
        if var in ds.variables:
            attrs = ds[var].attrs
            for key in ("crs_wkt", "spatial_ref"):
                if key in attrs:
                    return CRS.from_wkt(attrs[key])
            if "epsg_code" in attrs:
                return CRS.from_user_input(attrs["epsg_code"])
    raise ValueError("No CRS found in chip; inspect the netCDF attributes")


def masks(chip: xr.DataArray, footprint_lonlat: Polygon, crs: CRS, ring_m: float) -> tuple[np.ndarray, np.ndarray]:
    """Pixel centres inside the footprint, and inside a ring of ring_m metres around it."""
    to_chip = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    fp = transform(to_chip.transform, footprint_lonlat)
    xs, ys = np.meshgrid(chip["x"].values, chip["y"].values)
    inside = shapely.contains_xy(fp, xs, ys)
    ring = shapely.contains_xy(fp.buffer(ring_m).difference(fp), xs, ys)
    return inside, ring
