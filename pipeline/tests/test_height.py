"""Port of web/lib/height.check.mjs + parity with web/lib/height.ts on the real projects."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from ambi.height import height_curve, height_profile, stage_at

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"
MONTHS = ["2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06"]
NOISY = [{"month": m, "index": v} for m, v in zip(MONTHS, [0.3, 0.5, 0.1, 0.6, 0.2, 0.7])]
S = {"destroyed": "2022-03", "construction": "2024-01"}


def at(stages, m, index=NOISY):
    return height_curve(stages, index, MONTHS)[MONTHS.index(m)]


def monotone_below_1(hs):
    assert all(h < 1 and h >= (hs[i - 1] if i else 0) for i, h in enumerate(hs)), hs


def test_never_collapses_without_detection():
    assert height_curve({"before": "2021-01", "construction": "2024-01"}, NOISY, MONTHS) == [1] * 6


def test_destroyed_without_construction_is_rubble():
    assert at({"destroyed": "2022-03"}, "2024-03") == 0.1


def test_construction_starts_at_destroyed_level_monotone_capped():
    hs = height_curve(S, NOISY, MONTHS)
    assert hs[0] == 0.1
    monotone_below_1(hs)
    assert max(hs) <= 0.95


def test_no_future_leak():
    spike = [{"month": m, "index": 0 if i < 4 else 1} for i, m in enumerate(MONTHS)]
    assert height_curve(S, spike, MONTHS)[:4] == [0.1] * 4


def test_rebuilt_linear_ramp():
    r = {**S, "rebuilt": "2024-05"}
    assert at(r, "2024-05") == 1
    assert at(r, "2024-03") == pytest.approx(0.55)


def test_rebuilt_without_construction():
    r = {"destroyed": "2024-01", "rebuilt": "2024-05"}
    assert at(r, "2024-03") == pytest.approx(0.55)
    assert at(r, "2024-06") == 1


def test_partial_collapse():
    assert height_curve({"destroyed": "2022-03"}, NOISY, MONTHS, 0.33)[2] == pytest.approx(0.67)
    part = height_curve(S, NOISY, MONTHS, 0.33)
    assert part[0] == pytest.approx(0.67)
    monotone_below_1(part)


def test_stage_at_and_profile():
    assert stage_at(S, "2023-01") == "destroyed" and stage_at(S, "2020-01") == "before"
    p = height_profile(S, NOISY)
    assert [x["month"] for x in p] == MONTHS and {x["stage"] for x in p} == {"construction"}
    assert height_profile(S, []) == []


NODE = """
import { heightCurve } from %s;
import { readFileSync } from "node:fs";
const out = {};
for (const [id, stages, ext, file] of JSON.parse(readFileSync(0, "utf8"))) {
  const index = JSON.parse(readFileSync(file, "utf8")).monthlyIndex;
  const months = [...new Set(index.map((p) => p.month))].sort();
  out[id] = heightCurve(stages, index, months, ext ?? undefined);
}
console.log(JSON.stringify(out));
"""


@pytest.mark.skipif(not shutil.which("node") or not (DATA / "projects.geojson").exists(), reason="node or data missing")
def test_parity_with_height_ts():
    jobs = []
    for f in json.loads((DATA / "projects.geojson").read_text())["features"]:
        p = f["properties"]
        series = DATA / "series" / f"{p['id']}.json"
        if series.exists():
            jobs.append([p["id"], p.get("keyStages") or {}, (p.get("damage") or {}).get("extentShare"), str(series)])
    assert jobs
    ts = json.dumps((ROOT / "web" / "lib" / "height.ts").as_uri())
    r = subprocess.run(["node", "--input-type=module", "-e", NODE % ts], input=json.dumps(jobs),
                       capture_output=True, text=True)
    if r.returncode:  # e.g. ERR_UNKNOWN_FILE_EXTENSION: this node cannot strip TS types (needs >= 23.6)
        pytest.skip(f"node cannot run height.ts: {r.stderr.strip().splitlines()[-1] if r.stderr.strip() else r.returncode}")
    expected = json.loads(r.stdout)
    for pid, stages, ext, series in jobs:
        py = height_profile(stages, json.loads(Path(series).read_text())["monthlyIndex"], ext)
        assert len(py) == len(expected[pid]), pid
        assert all(abs(a["h"] - b) <= 1e-3 for a, b in zip(py, expected[pid])), pid
