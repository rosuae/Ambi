"""Building footprints: a hand-drawn GeoJSON wins; otherwise the OSM building at a point (Overpass).

Overture comes later (many buildings at once); for testing one building at a time this is enough.
"""
from __future__ import annotations

import json
from pathlib import Path

import requests
from shapely.geometry import Point, Polygon, mapping, shape

from .config import PIPELINE_DIR

FOOTPRINTS_DIR = PIPELINE_DIR / "data" / "footprints"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = "ambi-pipeline/0.1 (hackathon prototype)"


def footprint_path(project_id: str) -> Path:
    return FOOTPRINTS_DIR / f"{project_id}.geojson"


def load_footprint(project_id: str) -> tuple[Polygon, dict]:
    data = json.loads(footprint_path(project_id).read_text())
    feat = data["features"][0] if data.get("type") == "FeatureCollection" else data
    return shape(feat["geometry"]), feat.get("properties", {})


def save_footprint(project_id: str, poly: Polygon, props: dict) -> Path:
    path = footprint_path(project_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    feature = {"type": "Feature", "geometry": mapping(poly), "properties": {"id": project_id, **props}}
    path.write_text(json.dumps({"type": "FeatureCollection", "features": [feature]}, indent=2))
    return path


def osm_building_at(lat: float, lon: float, radius_m: int = 40) -> tuple[Polygon, dict]:
    """The OSM building containing the point, else the nearest one within radius_m."""
    query = f'[out:json][timeout:25];way(around:{radius_m},{lat},{lon})["building"];out geom tags;'
    resp = requests.post(OVERPASS_URL, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=60)
    resp.raise_for_status()
    point = Point(lon, lat)
    best = None
    for el in resp.json().get("elements", []):
        coords = [(g["lon"], g["lat"]) for g in el.get("geometry", [])]
        if len(coords) < 4:
            continue
        poly = Polygon(coords)
        dist = 0.0 if poly.contains(point) else poly.distance(point)
        if best is None or dist < best[0]:
            best = (dist, poly, el.get("tags", {}), el["id"])
    if best is None:
        raise LookupError(f"No OSM building within {radius_m} m of {lat},{lon}; draw it on geojson.io instead")
    _, poly, tags, osm_id = best
    props = {"osm_id": osm_id, "name": tags.get("name"), "levels": tags.get("building:levels"), "height": tags.get("height")}
    return poly, {k: v for k, v in props.items() if v is not None}
