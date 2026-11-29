"""Copernicus Data Space Ecosystem (openEO) connection and Sentinel-1 chip download."""
from __future__ import annotations

import math
from datetime import date
from pathlib import Path

from shapely.geometry import Polygon

from .config import PIPELINE_DIR, Config, cdse_credentials

OPENEO_URL = "https://openeo.dataspace.copernicus.eu"
S1_COLLECTION = "SENTINEL1_GRD"
ORBITS = {"asc": "ascending", "desc": "descending"}
CACHE_S1 = PIPELINE_DIR / "cache" / "s1"


def connect():
    import openeo

    cid, secret = cdse_credentials()
    con = openeo.connect(OPENEO_URL)
    con.authenticate_oidc_client_credentials(client_id=cid, client_secret=secret)
    return con


def describe_s1(con) -> dict:
    """What the collection says about itself: the property names we can filter on (e.g. orbit state)."""
    meta = con.describe_collection(S1_COLLECTION)
    return {
        "summaries": sorted((meta.get("summaries") or {}).keys()),
        "orbit_state": (meta.get("summaries") or {}).get("sat:orbit_state"),
        "temporal": meta.get("extent", {}).get("temporal"),
    }


def chip_bbox(footprint: Polygon, cfg: Config, pad: float = 1.0) -> dict:
    """Square lon/lat box centred on the building, big enough for footprint + ring + margin (x pad)."""
    minx, miny, maxx, maxy = footprint.bounds
    lat = (miny + maxy) / 2
    m_per_deg_lat = 111_320.0
    m_per_deg_lon = 111_320.0 * math.cos(math.radians(lat))
    extent_m = max((maxx - minx) * m_per_deg_lon, (maxy - miny) * m_per_deg_lat)
    half = max(cfg.chip_size_m, (extent_m + 2 * cfg.ring_m + 40) * pad) / 2
    cx, cy = footprint.centroid.x, footprint.centroid.y
    return {
        "west": cx - half / m_per_deg_lon,
        "east": cx + half / m_per_deg_lon,
        "south": cy - half / m_per_deg_lat,
        "north": cy + half / m_per_deg_lat,
        "crs": "EPSG:4326",
    }


def s1_monthly_cube(con, bbox: dict, start: date, end: date, orbit: str):
    """Sentinel-1 sigma0 (linear), VV+VH, one orbit direction, monthly mean computed server side."""
    cube = con.load_collection(
        S1_COLLECTION,
        spatial_extent=bbox,
        temporal_extent=[start.isoformat(), end.isoformat()],
        bands=["VV", "VH"],
        properties={"sat:orbit_state": lambda v: v == ORBITS[orbit]},
    )
    cube = cube.sar_backscatter(coefficient="sigma0-ellipsoid")
    return cube.aggregate_temporal_period(period="month", reducer="mean")


CACHE_S2 = PIPELINE_DIR / "cache" / "s2"
S2_SIZE_M = 300  # wider than the radar chip: people need context to recognise a building
S2_PAD = 1.3  # long structures (bridges, dams): ~15 % context on each side; buildings < ~190 m keep 300 m


def s2_path(project_id: str) -> Path:
    return CACHE_S2 / f"{project_id}.nc"


def download_s2(con, project_id: str, footprint: Polygon, cfg: Config, force: bool = False,
                max_cloud: int = 60) -> Path:
    """All Sentinel-2 L2A scenes (B02/B03/B04 + scene classification) over a 300 m box (larger for long structures). Clear scenes are
    selected locally from SCL, so cloudy months cost nothing extra to re-filter."""
    path = s2_path(project_id)
    if path.exists() and not force:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    end = cfg.date_end or date.today()
    from dataclasses import replace

    bbox = chip_bbox(footprint, replace(cfg, chip_size_m=S2_SIZE_M, ring_m=0), S2_PAD)
    cube = con.load_collection(
        "SENTINEL2_L2A",
        spatial_extent=bbox,
        temporal_extent=[cfg.date_start.isoformat(), end.isoformat()],
        bands=["B02", "B03", "B04", "SCL"],
        max_cloud_cover=max_cloud,
    )
    cube.execute_batch(outputfile=str(path), out_format="netCDF", title=f"ambi {project_id} S2")
    return path


def chip_path(project_id: str, orbit: str) -> Path:
    return CACHE_S1 / f"{project_id}_{orbit}.nc"


def attach_and_download(con, job_id: str, project_id: str, orbit: str, poll_s: int = 20) -> Path:
    """Re-attach to a batch job that is already running on the server (e.g. after the local process was stopped)."""
    import time

    path = chip_path(project_id, orbit)
    job = con.job(job_id)
    while True:
        status = job.status()
        print(f"[{orbit}] {job_id}: {status}", flush=True)
        if status == "finished":
            break
        if status in ("error", "canceled"):
            raise RuntimeError(f"job {job_id} ended with status {status}")
        time.sleep(poll_s)
    path.parent.mkdir(parents=True, exist_ok=True)
    job.get_results().download_file(str(path))
    return path


def download_chip(con, project_id: str, footprint: Polygon, cfg: Config, orbit: str, force: bool = False) -> Path:
    """Batch job (robust for 6+ years of data). Cached: re-running costs no credits."""
    path = chip_path(project_id, orbit)
    if path.exists() and not force:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    end = cfg.date_end or date.today()
    cube = s1_monthly_cube(con, chip_bbox(footprint, cfg), cfg.date_start, end, orbit)
    cube.execute_batch(outputfile=str(path), out_format="netCDF", title=f"ambi {project_id} S1 {orbit}")
    return path


def download_area(con, name: str, bbox: dict, cfg: Config, orbit: str, force: bool = False) -> Path:
    """One batch job for a whole district: every building in it can then be analysed locally."""
    path = CACHE_S1 / f"area_{name}_{orbit}.nc"
    if path.exists() and not force:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    end = cfg.date_end or date.today()
    cube = s1_monthly_cube(con, bbox, cfg.date_start, end, orbit)
    cube.execute_batch(outputfile=str(path), out_format="netCDF", title=f"ambi area {name} S1 {orbit}")
    return path
