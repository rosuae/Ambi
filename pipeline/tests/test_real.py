import json
from datetime import date

from ambi.models import ProjectMeta
from ambi.real import dream_payments, read_projects, validation


def test_dream_payments_dedupes_entries_and_takes_last_month():
    entry = lambda i, paid, m: {"id": i, "period": {"endDate": m}, "measures": {"paid": paid, "signed": paid}}
    contract = {"implementation": {"financialProgress": {"breakdown": [entry("a", 10, "2025-05"), entry("b", 5, "2025-12")]}}}
    raw = {"cdu_response": {"contractingProcesses": [{"summary": {"contracts": [contract, contract]}}]}}
    assert dream_payments(raw) == (15.0, "2025-12")
    assert dream_payments({}) == (0.0, None)


def test_projects_csv_roundtrip_and_validation(tmp_path):
    import csv
    from dataclasses import asdict

    from ambi.real import CSV_FIELDS

    m = ProjectMeta("x", "manual", "X", "UA", "Kyiv", "housing", 1.0, 0.0, "2023-01-01", "2024-01-01",
                    "complete", ground_truth="rebuilt")
    path = tmp_path / "p.csv"
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
        w.writeheader()
        w.writerow({"key": "k", **asdict(m)})
    [(key, back)] = read_projects(path)
    assert key == "k" and back == m
    assert validation({"k": (back, "stabilised", False)}) == {
        "finished": 1, "confirmed": 1, "knownRebuilt": 1, "knownRebuiltConfirmed": 1}


def test_gradual_loss_then_construction_on_cleared_lot():
    import numpy as np
    import pandas as pd

    from ambi.classify import classify_series
    from ambi.config import load_config

    cfg = load_config("ukraine")
    idx = pd.period_range("2020-01", "2026-10", freq="M")
    v = np.where(idx < pd.Period("2022-03", "M"), 5.0, 0.0)
    decay = (idx >= pd.Period("2022-03", "M")) & (idx < pd.Period("2024-01", "M"))
    v[decay] = np.linspace(3.0, 0.0, decay.sum())        # collapse, then demolition over ~2 years
    v[idx >= pd.Period("2025-10", "M")] = 4.0           # new building rises from the cleared lot
    c = classify_series(pd.Series(v, index=idx), cfg.event_date, cfg.baseline_months, cfg.thresholds)
    assert str(c.destroyed.month) == "2022-03"
    assert str(c.construction) == "2025-10"
    from ambi.classify import monthly_index

    idx_by_month = {r["month"]: r["index"] for r in monthly_index(pd.Series(v, index=idx), c, cfg.thresholds)}
    assert idx_by_month["2023-01"] == 0.0  # ruin before the cleared-lot low is not progress


def test_orbits_moving_in_opposite_directions_keep_the_destruction():
    import numpy as np
    import pandas as pd

    from ambi.classify import build_project, combine_orbits
    from ambi.config import load_config

    cfg = load_config("ukraine")
    idx = pd.period_range("2020-01", "2026-10", freq="M")
    after = idx >= pd.Period("2022-03", "M")
    rng = np.random.default_rng(0)
    asc = pd.Series(np.where(after, 0.0, 5.0) + rng.normal(0, 0.2, len(idx)), index=idx)   # structure lost
    desc = pd.Series(np.where(after, 5.0, 0.0) + rng.normal(0, 0.2, len(idx)), index=idx)  # other side brightens
    assert combine_orbits({"asc": asc, "desc": desc}).std() < 0.5                         # the average is flat
    meta = ProjectMeta("x", "manual", "X", "UA", "Kyiv", "housing", 0.0, 0.0, None, None, "-")
    project, c, _ = build_project(meta, {"asc": asc, "desc": desc}, 30, cfg, date(2026, 11, 1))
    assert project.key_stages.get("destroyed") == "2022-03"


def _cfg_idx():
    import pandas as pd

    from ambi.config import load_config

    return load_config("ukraine"), pd.period_range("2020-01", "2026-10", freq="M")


def test_undamaged_building_with_a_dip_is_not_construction():
    import numpy as np
    import pandas as pd

    from ambi.classify import classify_series

    cfg, idx = _cfg_idx()
    v = np.random.default_rng(1).normal(0, 0.3, len(idx))
    slow = (idx >= pd.Period("2023-01", "M")) & (idx < pd.Period("2026-01", "M"))
    v[slow] -= 3.6 * np.sin(np.linspace(0, np.pi, slow.sum()))  # slow drift down and back up, no step
    c = classify_series(pd.Series(v, index=idx), cfg.event_date, cfg.baseline_months, cfg.thresholds)
    assert c.destroyed is None and c.state == "none"


def test_split_orbits_destruction_on_one_construction_on_other():
    import numpy as np
    import pandas as pd

    from ambi.classify import build_project, classify_orbits

    cfg, idx = _cfg_idx()
    rng = np.random.default_rng(2)
    asc = np.where(idx < pd.Period("2022-03", "M"), 5.0, 0.0) + rng.normal(0, 0.2, len(idx))
    desc = np.where(idx < pd.Period("2025-10", "M"), 0.0, 4.0) + rng.normal(0, 0.2, len(idx))
    desc[idx >= pd.Period("2026-04", "M")] += np.linspace(0, 3, (idx >= pd.Period("2026-04", "M")).sum())  # still rising
    contrasts = {"asc": pd.Series(asc, index=idx), "desc": pd.Series(desc, index=idx)}
    c, _, per_orbit, main, helpers = classify_orbits(contrasts, cfg)
    assert main == "asc" and helpers == ["desc"]
    assert str(c.destroyed.month) == "2022-03" and str(c.construction) == "2025-10"
    assert c.last_activity == per_orbit["desc"].last_activity
    meta = ProjectMeta("x", "manual", "X", "UA", "Kyiv", "housing", 0.0, 0.0, None, None, "-")
    project, _, _ = build_project(meta, contrasts, 30, cfg, date(2026, 11, 1))
    assert [e.result for e in project.evidence] == ["confirms", "confirms"]


def test_payments_without_id_are_not_collapsed():
    entry = {"period": {"endDate": "2025-05"}, "measures": {"paid": 10}}
    contract = {"implementation": {"financialProgress": {"breakdown": [entry, dict(entry)]}}}
    raw = {"cdu_response": {"contractingProcesses": [{"summary": {"contracts": [contract]}}]}}
    assert dream_payments(raw) == (20.0, "2025-05")


def test_both_orbits_destroyed_verdict_follows_the_earlier_one():
    # Dnipro, Peremohy 118: asc drops at the strike (2023-01); desc only at the later dismantling (2024-11),
    # by a slightly larger step. The verdict must date the strike, not the follow-up.
    import numpy as np
    import pandas as pd

    from ambi.classify import classify_orbits

    cfg, idx = _cfg_idx()
    rng = np.random.default_rng(3)
    asc = np.where(idx < pd.Period("2023-01", "M"), 4.0, 2.0) + rng.normal(0, 0.2, len(idx))
    desc = np.where(idx < pd.Period("2024-11", "M"), 1.5, -1.5) + rng.normal(0, 0.2, len(idx))
    c, _, per_orbit, main, _ = classify_orbits({"asc": pd.Series(asc, index=idx), "desc": pd.Series(desc, index=idx)}, cfg)
    assert per_orbit["desc"].destroyed.shift_db < per_orbit["asc"].destroyed.shift_db  # desc drop is larger
    assert main == "asc" and str(c.destroyed.month) == "2023-01"

def test_showcase_rule_each_branch():
    from ambi.real import showcase_reason

    def r(stages, optical=0.0, month=None):
        return showcase_reason({"before": "2022-01", **stages}, {"optical": optical, "month": month}, "2022-02", 0.5)

    assert r({"destroyed": "2022-03", "construction": "2025-10"}) == "destroyed 2022-03, construction 2025-10 (radar)"
    assert r({"rebuilt": "2024-06"}) == "rebuilt 2024-06 (radar)"
    assert r({"destroyed": "2022-02"}) == "destroyed 2022-02 (radar)"  # event month itself counts
    assert r({"destroyed": "2021-05"}) is None  # pre-war radar artefact
    assert r({}, 1.0, "2025-10") == "photo change 2025-10 (inspector case)"
    assert r({}, 0.9, "2021-12") is None  # clear photo change, but before the event
    assert r({}, 0.9, "2022-02") is None  # photo branch: the event month itself does not count
    assert r({}, 0.9, "2022-03") == "photo change 2022-03 (inspector case)"
    assert r({}, 0.49, "2025-10") is None
    assert r({}) is None


def test_dropped_ids_leave_no_files_behind(tmp_path):
    from ambi.export import write_all
    from tests.test_registry import feature

    for sub, name in (("series", "gone.json"), ("grid", "gone.json"), ("s2", "gone.json"), ("img/gone", "f.png"),
                      ("radar", "gone_composite.png"), ("radar", "gone_composite.json"), ("radar", "a_composite.png"),
                      ("registry/projects", "gone.json")):
        (tmp_path / sub).mkdir(parents=True, exist_ok=True)
        (tmp_path / sub / name).write_text("{}")
    write_all([feature("a", showcaseReason="destroyed 2022-03 (radar)")], [{"id": "a"}], [],
              {"snapshotDate": "2026-11-28"}, out=tmp_path)
    [entry] = json.loads((tmp_path / "registry" / "index.json").read_text())["projects"]
    assert entry["showcaseReason"] == "destroyed 2022-03 (radar)"
    left = {str(p.relative_to(tmp_path)) for p in tmp_path.rglob("*") if p.is_file()}
    assert not [p for p in left if "gone" in p]
    assert "radar/a_composite.png" in left and "registry/projects/a.json" in left


def test_showcase_report_upserts_and_drops_removed_projects(tmp_path):
    import csv

    from ambi.real import write_showcase_report

    path = tmp_path / "showcase.csv"
    row = lambda k, shown: {"key": k, "id": k, "name": k, "shown": shown, "reason": "r"}
    write_showcase_report([row("a", True), row("b", True)], {"a", "b"}, path)
    write_showcase_report([row("b", False)], {"a", "b"}, path)  # subset run keeps a
    assert [(r["key"], r["shown"]) for r in csv.DictReader(open(path))] == [("a", "True"), ("b", "False")]
    write_showcase_report([], {"b"}, path)  # a left projects.csv
    assert [r["key"] for r in csv.DictReader(open(path))] == ["b"]


def test_real_step_outranks_earlier_gradual_fallback():
    import numpy as np
    import pandas as pd

    from ambi.classify import classify_orbits

    cfg, idx = _cfg_idx()
    rng = np.random.default_rng(4)
    # A: no single step, a slow slide from 2022-03 (gradual-loss fallback); B: clean -6 dB step at 2022-05
    a = np.zeros(len(idx))
    post = idx >= pd.Period("2022-03", "M")
    a[post] = -np.minimum(1.1 + np.arange(post.sum()) * 0.2, 3.0)
    b = np.where(idx < pd.Period("2022-05", "M"), 0.0, -6.0) + rng.normal(0, 0.2, len(idx))
    c, _, per_orbit, main, _ = classify_orbits({"asc": pd.Series(a, index=idx), "desc": pd.Series(b, index=idx)}, cfg)
    assert per_orbit["asc"].destroyed.gradual and per_orbit["asc"].destroyed.month < per_orbit["desc"].destroyed.month
    assert main == "desc" and str(c.destroyed.month) == "2022-05"


def test_both_orbits_only_when_drops_fall_in_the_same_window():
    import numpy as np
    import pandas as pd

    from ambi.classify import build_project

    cfg, idx = _cfg_idx()
    rng = np.random.default_rng(5)
    meta = ProjectMeta("x", "manual", "X", "UA", "Dnipro", "housing", 0.0, 0.0, None, None, "-")

    def project(desc_month):
        asc = np.where(idx < pd.Period("2023-01", "M"), 4.0, 1.0) + rng.normal(0, 0.2, len(idx))
        desc = np.where(idx < pd.Period(desc_month, "M"), 1.5, -2.0) + rng.normal(0, 0.2, len(idx))
        contrasts = {"asc": pd.Series(asc, index=idx), "desc": pd.Series(desc, index=idx)}
        return build_project(meta, contrasts, 30, cfg, date(2026, 11, 1))[0]

    late = project("2024-11")  # Dnipro: desc only drops at the later dismantling
    assert late.orbit == "asc" and late.damage.both_orbits is False
    assert "this orbit dates a drop to 2024-11" in late.evidence[1].detail
    same = project("2023-02")
    assert same.damage.both_orbits is True and "dates a drop" not in same.evidence[1].detail


def test_showcase_exclude_is_read_from_the_config():
    from ambi.config import load_config
    excl = load_config("ukraine").showcase_exclude
    assert {"dream-300925-82FA84FA", "known-ternopil-stusa-8"} <= excl


def test_translations_join(tmp_path):
    from ambi.real import read_translations

    path = tmp_path / "t.csv"
    path.write_text("id,short_name_en,name_en\na,A 1,Works at 1 A St\nb,,Works at 2 B St\n", encoding="utf-8")
    t = read_translations(path)
    assert t["a"] == {"shortNameEn": "A 1", "nameEn": "Works at 1 A St"}
    assert t["b"] == {"nameEn": "Works at 2 B St"}  # empty cell: no field
    assert t.get("missing", {}) == {}  # no row: no fields
    assert read_translations(tmp_path / "none.csv") == {}
