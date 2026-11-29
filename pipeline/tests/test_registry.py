import json

from shapely.geometry import Point, Polygon

from ambi.export import write_all
from ambi.registry import build_index, short_name

# L-shape: the vertex mean (~(0.83, 0.83)) falls in the notch, outside the footprint
L_SHAPE = [[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3], [0, 0]]


def feature(pid, budget=100.0, paid=40.0, ring=L_SHAPE, **extra):
    props = {"id": pid, "source": "test", "name": "Ремонт будинку по вул. Бучми, 36 в м. Харків", "country": "UA",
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
    write(tmp_path, [feature("a", heightM=27.0, nameEn="Repair at 36 Buchmy St", shortNameEn="BUCHMY 36", damage={"extentShare": 0.7, "dropDb": 3, "bothOrbits": True}),
                     feature("b", budget=0.0, paid=5.0, plannedStart=None, confidenceReason="one orbit", registered=False)])
    for sub, name in (("series", "a.json"), ("grid", "a.json"), ("radar", "a_composite.json"), ("cells", "a.json")):
        (tmp_path / sub).mkdir()
        (tmp_path / sub / name).write_text("{}")
    idx = build_index(tmp_path)
    a, b = idx["projects"]
    assert idx["count"] == 2 and idx["version"].startswith("2026-11-28-")
    assert a["assets"] == {"series": True, "grid": True, "s2": False, "radar": True, "cells": True}
    assert b["assets"] == {"series": False, "grid": False, "s2": False, "radar": False, "cells": False}
    assert Polygon(L_SHAPE).contains(Point(a["lon"], a["lat"]))
    assert a["paidShare"] == 0.4 and b["paidShare"] is None
    assert a["extentShare"] == 0.7 and b["extentShare"] is None
    assert a["shortName"] == "БУЧМИ 36"
    assert (a["nameEn"], a["shortNameEn"]) == ("Repair at 36 Buchmy St", "BUCHMY 36")
    assert "nameEn" not in b and "shortNameEn" not in b  # no translation row: no fields
    assert (a["heightM"], a["paid"], a["expectedProgress"], a["confidenceReason"]) == (27.0, 40.0, 1.0, None)
    assert (b["heightM"], b["paid"], b["expectedProgress"], b["confidenceReason"]) == (None, 5.0, None, "one orbit")
    assert (a["observedProgress"], a["daysNoActivity"]) == (0.0, 10)
    assert a["registered"] is True and b["registered"] is False  # absent flag: a register row
    fp = json.loads((tmp_path / "registry" / "footprints.geojson").read_text())
    assert [f["properties"] for f in fp["features"]] == [{"id": e["id"]} for e in idx["projects"]]
    assert fp["features"][0]["geometry"]["coordinates"] == [L_SHAPE]
    detail = json.loads((tmp_path / "registry" / "projects" / "a.json").read_text())
    assert detail["entry"] == a and detail["project"]["id"] == "a" and detail["footprint"]["type"] == "Polygon"
    assert detail["heightProfile"] == []  # series file without monthlyIndex


def test_version_changes_with_content_and_stale_files_removed(tmp_path):
    write(tmp_path, [feature("a"), feature("b")])
    v1 = build_index(tmp_path)["version"]
    assert build_index(tmp_path)["version"] == v1  # idempotent
    write(tmp_path, [feature("a", paid=60.0)])
    assert build_index(tmp_path)["version"] != v1
    assert sorted(p.name for p in (tmp_path / "registry" / "projects").iterdir()) == ["a.json"]


def test_version_changes_when_asset_bytes_change(tmp_path):
    write(tmp_path, [feature("a")])
    (tmp_path / "grid").mkdir()
    (tmp_path / "grid" / "a.json").write_text('{"z": [1]}')
    v1 = build_index(tmp_path)["version"]
    (tmp_path / "grid" / "a.json").write_text('{"z": [2]}')
    assert build_index(tmp_path)["version"] != v1


def test_write_all_refreshes_registry(tmp_path):
    # export-real and mock-export both end in write_all
    write_all([feature("a")], [{"id": "a"}], [], {"snapshotDate": "2026-11-28"}, out=tmp_path)
    idx = json.loads((tmp_path / "registry" / "index.json").read_text())
    assert [e["id"] for e in idx["projects"]] == ["a"]
    assert idx["projects"][0]["assets"] == {"series": True, "grid": False, "s2": False, "radar": False, "cells": False}


def test_short_name_fits_and_overrides():
    assert short_name("known-kharkiv-oda", "whatever") == "KHARKIV ODA"
    assert short_name("x", "школа І-ІІІ ступенів № 124 Харківської") == "ШКОЛА №124"
    assert short_name("x", "будинку за адресою: м. Харків, вул. Сумська, буд. 40") == "СУМСЬКА 40"
    assert short_name("x", "вулиця Свободи, будинок 11/13") == "СВОБОДИ 11/13"
    assert short_name("x", "м. Харків, площа Конституції, 1") == "КОНСТИТУЦІЇ 1"
    assert short_name("x", "ремонт дитячої площадки 5, вул. Бучми, 36") == "БУЧМИ 36"  # "площа" only as a word
    long = short_name("x", "по просп. Героїв Харківської дивізії, 125/3 в м. Харків")
    assert long == "ГЕРОЇВ ХАРКІВСЬКО… 125/3" and len(long) == 24
    assert len(short_name("x", "Капітальний ремонт будівлі дуже довга назва без адреси")) <= 24
