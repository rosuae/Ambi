import json

from shapely.geometry import Point, Polygon

from ambi.registry import build_index, short_name

# L-shape: the vertex mean (~(0.83, 0.83)) falls in the notch, outside the footprint
L_SHAPE = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3], [0, 0]]


def feature(pid, budget=100.0, paid=40.0, ring=L_SHAPE, **extra):
    props = {"id": pid, "source": "test", "name": f"Ремонт будинку по вул. Бучми, 36 в м. Харків", "country": "UA",
             "city": "Kharkiv", "category": "housing", "budgetEur": budget, "paidEur": paid, "currency": "UAH",
             "plannedStart": "2024-01-01", "plannedEnd": "2025-01-01", "declaredStatus": "x", "keyStages": {},
             "state": "none", "observedProgress": 0.0, "expectedProgress": 1.0, "daysNoActivity": 10,
             "riskScore": 0.5, "confidence": "low", "evidence": [], **extra}
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]}, "properties": props}


def write(data, features, snapshot="2026-11-28"):
    data.mkdir(exist_ok=True)
    (data / "projects.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features}))
    (data / "meta.json").write_text(json.dumps({"snapshotDate": snapshot}))


def test_registry_entries_assets_and_detail(tmp_path):
    write(tmp_path, [feature("a", heightM=27.0, damage={"extentShare": 0.7, "dropDb": 3, "bothOrbits": True}),
                     feature("b", budget=0.0, paid=5.0, plannedStart=None, confidenceReason="one orbit")])
    for sub, name in (("series", "a.json"), ("grid", "a.json"), ("radar", "a_composite.json")):
        (tmp_path / sub).mkdir()
        (tmp_path / sub / name).write_text("{}")
    idx = build_index(tmp_path)
    a, b = idx["projects"]
    assert idx["count"] == 2 and idx["version"].startswith("2026-11-28-")
    assert a["assets"] == {"series": True, "grid": True, "s2": False, "radar": True}
    assert b["assets"] == {"series": False, "grid": False, "s2": False, "radar": False}
    assert Polygon(L_SHAPE).contains(Point(a["lon"], a["lat"]))
    assert a["paidShare"] == 0.4 and b["paidShare"] is None
    assert a["extentShare"] == 0.7 and b["extentShare"] is None
    assert a["shortName"] == "БУЧМИ 36"
    assert (a["heightM"], a["paid"], a["expectedProgress"], a["confidenceReason"]) == (27.0, 40.0, 1.0, None)
    assert (b["heightM"], b["paid"], b["expectedProgress"], b["confidenceReason"]) == (None, 5.0, None, "one orbit")
    assert (a["observedProgress"], a["daysNoActivity"]) == (0.0, 10)
    detail = json.loads((tmp_path / "registry" / "projects" / "a.json").read_text())
    assert detail["entry"] == a and detail["project"]["id"] == "a" and detail["footprint"]["type"] == "Polygon"


def test_version_changes_with_content_and_stale_files_removed(tmp_path):
    write(tmp_path, [feature("a"), feature("b")])
    v1 = build_index(tmp_path)["version"]
    assert build_index(tmp_path)["version"] == v1  # idempotent
    write(tmp_path, [feature("a", paid=60.0)])
    assert build_index(tmp_path)["version"] != v1
    assert sorted(p.name for p in (tmp_path / "registry" / "projects").iterdir()) == ["a.json"]


def test_short_name_fits_and_overrides():
    assert short_name("known-kharkiv-oda", "whatever") == "KHARKIV ODA"
    assert short_name("x", "школа І-ІІІ ступенів № 124 Харківської") == "ШКОЛА №124"
    assert len(short_name("x", "Капітальний ремонт будівлі дуже довга назва без адреси")) <= 24
