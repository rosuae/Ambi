from datetime import date

from pyproj import CRS

from ambi.district_export import confidence, district_geojson
from tests.test_area import district


def test_clusters_export_as_lonlat_polygons():
    fc, _ = district_geojson(district(0), CRS.from_epsg(32637), date(2022, 2, 24))
    rebuilt, stalled = (f["properties"] for f in fc["features"])
    assert rebuilt["recovery_month"] == "2024-06" and stalled["recovery_month"] is None
    assert rebuilt["fill"] == 1.0 and rebuilt["confidence"] == "high"
    lon, lat = fc["features"][0]["geometry"]["coordinates"][0][0]
    assert 30 < lon < 45 and 40 < lat < 60


def test_confidence_rule():
    ev = date(2022, 2, 24)
    assert confidence("2022-08", -4.5, 0.6, ev) == "high"
    assert confidence("2022-09", -4.5, 0.6, ev) == "low"   # too late
    assert confidence("2022-05", -3.0, 0.6, ev) == "low"   # too shallow
    assert confidence("2022-05", -4.5, 0.3, ev) == "low"   # scattered


def test_summary_bbox_contains_every_cluster(tmp_path):
    import json

    from ambi.district_export import export

    export(district(0), CRS.from_epsg(32637), date(2022, 2, 24), 12, tmp_path, "test", "asc")
    lon0, lat0, lon1, lat1 = json.loads((tmp_path / "summary.json").read_text())["bbox"]
    fc = json.loads((tmp_path / "clusters.geojson").read_text())
    pts = [p for f in fc["features"] for p in f["geometry"]["coordinates"][0]]
    assert all(lon0 <= x <= lon1 and lat0 <= y <= lat1 for x, y in pts)
