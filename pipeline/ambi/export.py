"""Write the web app's static data (web/public/data/) following docs/ARCHITECTURE.md."""
from __future__ import annotations

import json
import shutil
from collections.abc import Callable, Iterable
from pathlib import Path

import numpy as np
import pandas as pd
import xarray as xr
from pyproj import CRS, Transformer
from shapely.geometry import Polygon, mapping

from .classify import SeriesClass, to_monthly
from .config import PIPELINE_DIR
from .models import Project

WEB_DATA = PIPELINE_DIR.parent / "web" / "public" / "data"


def _r(x, nd=2):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), nd)


def series_json(pid: str, c: SeriesClass, contrasts: dict[str, pd.Series], vv_db: dict[str, pd.Series] | None,
                monthly_idx: list[dict]) -> dict:
    orbits = {}
    for orbit, s in contrasts.items():
        s = to_monthly(s)
        vv = to_monthly(vv_db[orbit]) if vv_db and orbit in vv_db else None
        orbits[orbit] = [
            {"month": str(m), "contrastDb": _r(v), **({"vvDb": _r(vv.get(m))} if vv is not None else {})}
            for m, v in s.items()
        ]
    return {
        "id": pid,
        "baseline": {"start": str(c.baseline[0]), "end": str(c.baseline[1])},
        "referenceDb": _r(c.ref_level),
        "orbits": orbits,
        "monthlyIndex": monthly_idx,
    }


def cell_polygons(xs: np.ndarray, ys: np.ndarray, crs: CRS, cell_m: float = 10.0) -> list[list[list[float]]]:
    """Lon/lat rings for every cell (row-major over y, x) of a projected grid given by pixel centres."""
    to_ll = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    h = cell_m / 2
    rings = []
    for y in ys:
        for x in xs:
            corners = [(x - h, y - h), (x + h, y - h), (x + h, y + h), (x - h, y + h), (x - h, y - h)]
            rings.append([[round(a, 7), round(b, 7)] for a, b in (to_ll.transform(cx, cy) for cx, cy in corners)])
    return rings


def grid_json(pid: str, orbit: str, z: xr.DataArray, crs: CRS, inside: np.ndarray, ring: np.ndarray,
              smooth_months: int = 3) -> dict:
    """Only cells in the footprint or the ring are exported, to keep the file small.

    Per-pixel radar values are noisy (speckle): each pixel's z-score is smoothed with a rolling median over
    `smooth_months`, so a single noisy month does not paint a pixel red or blue."""
    if smooth_months > 1:
        z = z.rolling(time=smooth_months, center=True, min_periods=1).median()
    keep = (inside | ring).ravel()
    rings = cell_polygons(z["x"].values, z["y"].values, crs)
    months = [str(pd.Timestamp(t).to_period("M")) for t in z["time"].values]
    flat = z.values.reshape(z.sizes["time"], -1)[:, keep]
    cells = [{"id": f"c{i}", "polygon": rings[i]} for i in np.flatnonzero(keep)]
    return {
        "id": pid,
        "orbit": orbit,
        "cellSizeM": 10,
        "cells": cells,
        "months": months,
        "z": [[_r(v, 2) for v in row] for row in flat],
        "inFootprint": inside.ravel()[keep].tolist(),
    }


def project_feature(project: Project, footprint: Polygon) -> dict:
    return {"type": "Feature", "geometry": mapping(footprint), "properties": project.to_dict()}


def remove_stale_composites(radar: Path, ids: set[str]) -> None:
    for f in radar.glob("*_composite.*"):  # glob of a missing dir yields nothing
        if f.name.split("_composite.")[0] not in ids:
            print(f"remove stale {f.name}")
            f.unlink()


def write_all(features: list[dict], series: list[dict], grids: list[dict], meta: dict, out: Path = WEB_DATA,
              images: dict[str, Path] | None = None,
              timelines: Callable[[Path], Iterable[dict]] | None = None, cells: list[dict] | None = None) -> Path:
    """`timelines(out)` runs after img/ and s2/ are cleared, so it can write its frames into out/img/."""
    for sub in ("series", "grid", "img", "s2", "cells"):
        d = out / sub
        if d.exists():
            shutil.rmtree(d)
        d.mkdir(parents=True)
    (out / "projects.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False))
    for s in series:
        (out / "series" / f"{s['id']}.json").write_text(json.dumps(s, ensure_ascii=False))
    for g in grids:
        (out / "grid" / f"{g['id']}.json").write_text(json.dumps(g))
    for c in cells or []:
        (out / "cells" / f"{c['id']}.json").write_text(json.dumps(c, separators=(",", ":")))
    for t in timelines(out) if timelines else []:
        (out / "s2" / f"{t['id']}.json").write_text(json.dumps(t))
    for name, src in (images or {}).items():
        shutil.copy(src, out / "img" / name)
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    remove_stale_composites(out / "radar", {f["properties"]["id"] for f in features})  # radar-composite fills the rest
    from .registry import build_index  # registry imports WEB_DATA from here

    idx = build_index(out)
    print(f"registry {idx['version']}: {idx['count']} projects")
    return out
