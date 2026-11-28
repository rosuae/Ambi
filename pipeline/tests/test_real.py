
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
    assert validation({"k": (back, "stabilised")}) == {
        "finished": 1, "confirmed": 1, "knownRebuilt": 1, "knownRebuiltConfirmed": 1}
