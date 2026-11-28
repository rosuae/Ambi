"""Building footprints: a hand-drawn GeoJSON wins; otherwise the OSM building at a point (Overpass).

Overture comes later (many buildings at once); for testing one building at a time this is enough.
"""
from __future__ import annotations

import json
from pathlib import Path

import requests
from pyproj import CRS, Transformer
from shapely.geometry import LineString, Point, Polygon, mapping, shape
from shapely.ops import transform, unary_union

from .config import PIPELINE_DIR

FOOTPRINTS_DIR = PIPELINE_DIR / "data" / "footprints"
OSM_API = "https://api.openstreetmap.org/api/0.6"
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


def osm_ways_footprint(way_ids: list[int], width_m: float, gap_m: float = 0) -> tuple[Polygon, dict]:
    """One polygon from OSM ways (bridges, dams): closed ways are taken as outlines, open ways (carriageway
    centre lines) are buffered to width_m. Parts are merged; gaps up to gap_m are closed (a collapsed span
    is often deleted from OSM, but it belongs to the structure we watch)."""
    import time

    parts = []
    for wid in way_ids:
        resp = requests.get(f"{OSM_API}/way/{wid}/full.json", headers={"User-Agent": USER_AGENT}, timeout=60)
        resp.raise_for_status()
        els = resp.json()["elements"]
        nodes = {e["id"]: (e["lon"], e["lat"]) for e in els if e["type"] == "node"}
        way = next(e for e in els if e["type"] == "way")
        coords = [nodes[n] for n in way["nodes"]]
        parts.append(Polygon(coords) if coords[0] == coords[-1] else LineString(coords))
        time.sleep(1)  # OSM API usage policy
    props = {"source": "osm", "osm_ways": way_ids, "gap_closed_m": gap_m or None}
    if gap_m or any(isinstance(p, LineString) for p in parts):  # lines and gap spans use width_m
        props["width_m"] = width_m
    return merge_parts(parts, width_m, gap_m), {k: v for k, v in props.items() if v is not None}


def merge_parts(parts_ll: list, width_m: float, gap_m: float = 0) -> Polygon:
    c = unary_union(parts_ll).centroid
    local = CRS.from_proj4(f"+proj=aeqd +lat_0={c.y} +lon_0={c.x} +units=m")
    fwd = Transformer.from_crs("EPSG:4326", local, always_xy=True).transform
    back = Transformer.from_crs(local, "EPSG:4326", always_xy=True).transform
    shapes = [transform(fwd, g) for g in parts_ll]
    merged = unary_union([g if isinstance(g, Polygon) else g.buffer(width_m / 2, cap_style="flat") for g in shapes])
    while gap_m and not isinstance(merged, Polygon):  # span the gap between the two closest parts
        geoms = list(merged.geoms)
        d, a, b = min((geoms[i].distance(geoms[j]), i, j) for i in range(len(geoms)) for j in range(i + 1, len(geoms)))
        if d > gap_m:
            break
        reach = d + width_m  # the facing ends of both parts, about one deck width deep
        ends = geoms[a].intersection(geoms[b].buffer(reach)), geoms[b].intersection(geoms[a].buffer(reach))
        merged = unary_union([merged, unary_union(ends).convex_hull])
    if not isinstance(merged, Polygon):
        raise ValueError(f"parts do not touch ({merged.geom_type}); raise --gap")
    return transform(back, Polygon(merged.exterior))  # holes between carriageways are deck, not ground
