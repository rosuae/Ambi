from datetime import date

import pandas as pd
import pytest

from ambi.classify import build_project, classify_series, detect_steps, monthly_index
from ambi.config import load_config
from ambi.features import contrast_series
from ambi.models import ProjectMeta
from tests import synthetic as syn

CFG = load_config("ukraine")
TH = CFG.thresholds
SNAP = date.fromisoformat(syn.SNAPSHOT)


def series(fn, seed=0, **kw):
    cube, fp, ring = syn.make_cube(fn, seed=seed, **kw)
    return contrast_series(cube, fp, ring), int(fp.sum())


def classify(fn, **kw):
    s, _ = series(fn, **kw)
    return classify_series(s, CFG.event_date, CFG.baseline_months, TH)


def months_apart(a, b):
    return abs(pd.Period(a, "M").ordinal - pd.Period(b, "M").ordinal)


def meta(**kw):
    base = dict(
        id="p1", source="TEST", name="School No. 3", country="UA", city="X", category="school",
        budget_eur=1_000_000, paid_eur=800_000, planned_start="2023-01-01", planned_end="2024-12-31",
        declared_status="in progress",
    )
    base.update(kw)
    return ProjectMeta(**base)


def test_detect_steps_finds_jump_month():
    s, _ = series(syn.new_roof_step)
    steps = detect_steps(s, TH.step_window_months, TH.min_shift_db)
    assert any(st.shift_db > 10 and months_apart(st.month, "2023-09") <= 1 for st in steps)


def test_intact_building_has_no_events():
    c = classify(syn.intact)
    assert c.destroyed is None and c.rebuilt is None and c.construction is None
    assert c.state == "none"


def test_destroyed_then_rebuilt_has_all_stages():
    c = classify(syn.destroyed_then_rebuilt)
    assert c.destroyed is not None and months_apart(c.destroyed.month, "2022-03") <= 1
    assert c.construction is not None and c.construction.year == 2024
    assert c.rebuilt is not None and pd.Period("2024-06", "M") <= c.rebuilt <= pd.Period("2025-02", "M")
    assert c.state == "stabilised"


def test_new_roof_step_is_rebuilt_without_visible_destruction():
    c = classify(syn.new_roof_step)
    assert c.destroyed is None
    assert c.rebuilt is not None and months_apart(c.rebuilt, "2023-09") <= 1
    assert c.state == "stabilised"


def test_stalled_project_is_none_with_high_risk():
    s, px = series(syn.stalled)
    project, c, _ = build_project(meta(), {"asc": s, "desc": s}, px * 2, CFG, SNAP)
    assert c.destroyed is not None
    assert project.state == "none"
    assert project.risk_score > 0.7
    assert project.days_no_activity > TH.no_activity_cap_days


def test_active_construction_is_not_yet_rebuilt():
    c = classify(syn.active_construction)
    assert c.state == "construction"
    assert c.construction is not None and c.construction >= pd.Period("2025-08", "M")


def test_small_noisy_footprint_has_low_confidence():
    s, px = series(syn.intact, fp=2, noise_db=3.0)
    project, _, _ = build_project(meta(), {"asc": s}, px, CFG, SNAP)
    assert project.confidence == "low"
    assert "footprint" in project.confidence_reason


def test_orbits_agreeing_confirm():
    a, px = series(syn.destroyed_then_rebuilt, seed=1)
    d, _ = series(syn.destroyed_then_rebuilt, seed=2)
    project, _, _ = build_project(meta(), {"asc": a, "desc": d}, 30, CFG, SNAP)
    assert [e.result for e in project.evidence] == ["confirms", "confirms"]
    assert project.damage.both_orbits


def test_rebuilt_project_has_zero_risk_and_json_shape():
    s, _ = series(syn.destroyed_then_rebuilt)
    project, _, _ = build_project(meta(), {"asc": s, "desc": s}, 30, CFG, SNAP)
    d = project.to_dict()
    assert d["state"] == "stabilised" and d["riskScore"] == 0
    assert set(d["keyStages"]) == {"before", "destroyed", "construction", "rebuilt"}
    assert d["observedProgress"] == 1.0
    for key in ("budgetEur", "paidEur", "plannedStart", "evidence", "confidence", "damage"):
        assert key in d


@pytest.mark.parametrize("fn", [syn.destroyed_then_rebuilt, syn.new_roof_step])
def test_monthly_index_rises_to_one(fn):
    s, _ = series(fn)
    c = classify_series(s, CFG.event_date, CFG.baseline_months, TH)
    idx = monthly_index(s, c, TH)
    assert idx[-1]["index"] == pytest.approx(1.0, abs=0.15)
    post = [p["index"] for p in idx if pd.Period(p["month"], "M") >= c.ref_from]
    assert min(post) < 0.2
