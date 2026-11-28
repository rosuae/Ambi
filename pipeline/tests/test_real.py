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
